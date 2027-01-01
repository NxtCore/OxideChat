use crate::types::ImagesPageAccess;
use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use sqlx::{PgConnection, PgExecutor};
use std::collections::{BTreeMap, HashMap, HashSet};
use uuid::Uuid;

/// The setting that names providers; the settings with references that are not named here name models.
const PROVIDER_SETTING: &str = "interactive_ui_providers";
/// The setting that names teams.
const TEAM_SETTING: &str = "image_access";
/// Settings whose value is a list of IDs; the other settings with references hold one ID.
const LISTS: [&str; 2] = [PROVIDER_SETTING, "interactive_ui_models"];

/// The settings of the installation that the configuration file sets, by their key in `app_config`.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ConfigFileResponse {
	pub settings: Vec<String>,
}

/// What the configuration file manages, as stored in `config_file_entries`. The settings pages may not change it.
pub struct ConfigFileEntries;

/// What the file manages besides settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum EntityKind {
	Provider,
	SignIn,
	Role,
	Team,
}

impl EntityKind {
	const fn as_str(self) -> &'static str {
		match self {
			Self::Provider => "provider",
			Self::SignIn => "sign_in",
			Self::Role => "role",
			Self::Team => "team",
		}
	}

	/// What the server calls them in its log.
	#[must_use]
	pub const fn label(self) -> &'static str {
		match self {
			Self::Provider => "providers",
			Self::SignIn => "sign-in providers",
			Self::Role => "roles",
			Self::Team => "teams",
		}
	}

	/// Whether an entry that leaves the file is turned off.
	#[must_use]
	pub const fn is_disabled_when_removed(self) -> bool {
		matches!(self, Self::Provider | Self::SignIn)
	}

	/// The section of the file that lists them.
	#[must_use]
	pub const fn section(self) -> &'static str {
		match self {
			Self::Provider => "providers",
			Self::SignIn => "sign_in",
			Self::Role => "roles",
			Self::Team => "teams",
		}
	}
}

/// The providers and models a team may use, by the names the file gives them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TeamAccess {
	pub providers: Vec<String>,
	pub models: Vec<String>,
	pub default_model: Option<String>,
}

/// An entry of the file and what it manages.
#[derive(Debug)]
pub struct ManagedEntity {
	pub kind: EntityKind,
	pub key: String,
	pub id: Uuid,
	/// Only for teams.
	pub access: Option<TeamAccess>,
}

impl ManagedEntity {
	#[must_use]
	pub fn new(kind: EntityKind, key: &str, id: Uuid) -> Self {
		Self {
			kind,
			key: key.to_owned(),
			id,
			access: None,
		}
	}
}

/// A setting that names teams, providers or models, and what they stand for now.
#[derive(Debug, PartialEq, Eq)]
pub struct ResolvedSetting {
	pub key: String,
	/// The value for `app_config`; `None` when nothing it names is known.
	pub value: Option<String>,
	/// The names nothing is known for.
	pub unknown: Vec<String>,
}

/// The providers and models of a team that are known now.
#[derive(Debug, PartialEq, Eq)]
pub struct ResolvedAccess {
	pub key: String,
	pub team_id: Uuid,
	pub provider_ids: Vec<Uuid>,
	pub model_ids: Vec<Uuid>,
	pub default_model_id: Option<Uuid>,
	/// The names nothing is known for.
	pub unknown: Vec<String>,
}

impl ConfigFileEntries {
	/// The keys of the settings the file manages.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn settings(executor: impl PgExecutor<'_>) -> Result<Vec<String>, sqlx::Error> {
		sqlx::query_scalar("SELECT key FROM config_file_entries WHERE kind = 'setting' ORDER BY key").fetch_all(executor).await
	}

	/// What the file manages of this kind, by its key in the file.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn entities(executor: impl PgExecutor<'_>, kind: EntityKind) -> Result<BTreeMap<String, Uuid>, sqlx::Error> {
		let rows: Vec<(String, Uuid)> = sqlx::query_as("SELECT key, entity_id FROM config_file_entries WHERE kind = $1")
			.bind(kind.as_str())
			.fetch_all(executor)
			.await?;
		Ok(rows.into_iter().collect())
	}

	/// The IDs of what the file manages of this kind.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn ids(executor: impl PgExecutor<'_>, kind: EntityKind) -> Result<HashSet<Uuid>, sqlx::Error> {
		Ok(Self::entities(executor, kind).await?.into_values().collect())
	}

	/// Whether the file manages one of these.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn manages(executor: impl PgExecutor<'_>, kind: EntityKind, ids: &[Uuid]) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM config_file_entries WHERE kind = $1 AND entity_id = ANY($2))")
			.bind(kind.as_str())
			.bind(ids)
			.fetch_one(executor)
			.await
	}

	/// Whether the file manages one of these settings.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn manages_settings(executor: impl PgExecutor<'_>, keys: &[&str]) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM config_file_entries WHERE kind = 'setting' AND key = ANY($1))")
			.bind(keys)
			.fetch_one(executor)
			.await
	}

	/// Records what the file manages from now on: its settings, each with the providers or models it names, and its other
	/// entries.
	///
	/// # Errors
	/// Returns a database error when a write fails.
	pub async fn replace(connection: &mut PgConnection, settings: &BTreeMap<&str, Option<Vec<String>>>, entities: &[ManagedEntity]) -> Result<(), sqlx::Error> {
		Self::release_all(&mut *connection).await?;
		for (key, refs) in settings {
			sqlx::query("INSERT INTO config_file_entries (kind, key, refs) VALUES ('setting', $1, $2)")
				.bind(key)
				.bind(refs)
				.execute(&mut *connection)
				.await?;
		}
		let kinds: Vec<&str> = entities.iter().map(|entity| entity.kind.as_str()).collect();
		let keys: Vec<&str> = entities.iter().map(|entity| entity.key.as_str()).collect();
		let ids: Vec<Uuid> = entities.iter().map(|entity| entity.id).collect();
		let access: Vec<Option<Json<&TeamAccess>>> = entities.iter().map(|entity| entity.access.as_ref().map(Json)).collect();
		sqlx::query("INSERT INTO config_file_entries (kind, key, entity_id, access) SELECT * FROM UNNEST($1::text[], $2::text[], $3::uuid[], $4::jsonb[])")
			.bind(kinds)
			.bind(keys)
			.bind(ids)
			.bind(access)
			.execute(connection)
			.await?;
		Ok(())
	}

	/// Leaves everything to the settings pages again and returns how much the file managed.
	///
	/// # Errors
	/// Returns a database error when the delete fails.
	pub async fn release_all(executor: impl PgExecutor<'_>) -> Result<u64, sqlx::Error> {
		Ok(sqlx::query("DELETE FROM config_file_entries").execute(executor).await?.rows_affected())
	}

	/// Looks up the teams, providers and models that settings of the file name.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_settings(connection: &mut PgConnection) -> Result<Vec<ResolvedSetting>, sqlx::Error> {
		let rows: Vec<(String, Vec<String>)> = sqlx::query_as("SELECT key, refs FROM config_file_entries WHERE kind = 'setting' AND refs IS NOT NULL ORDER BY key")
			.fetch_all(&mut *connection)
			.await?;
		let mut settings = Vec::with_capacity(rows.len());
		for (key, names) in rows {
			let wanted: Vec<&String> = names.iter().collect();
			let found = match key.as_str() {
				PROVIDER_SETTING => Self::find_providers(&mut *connection, &wanted).await?,
				TEAM_SETTING => Self::find_teams(&mut *connection, &wanted).await?,
				_ => Self::find_models(&mut *connection, &wanted).await?,
			};
			let (ids, unknown) = known(&names, &found);
			settings.push(ResolvedSetting {
				value: Self::stored_ids(&key, ids)?,
				key,
				unknown,
			});
		}
		Ok(settings)
	}

	/// Looks up the providers and models that teams of the file may use. A team that was deleted meanwhile is left out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_teams(connection: &mut PgConnection) -> Result<Vec<ResolvedAccess>, sqlx::Error> {
		let rows: Vec<(String, Uuid, Json<TeamAccess>)> = sqlx::query_as(
			"SELECT entry.key, entry.entity_id, entry.access FROM config_file_entries entry JOIN teams t ON t.id = entry.entity_id WHERE entry.kind = 'team' ORDER BY entry.key",
		)
		.fetch_all(&mut *connection)
		.await?;
		let provider_names: Vec<&String> = rows.iter().flat_map(|(_, _, access)| &access.providers).collect();
		let model_names: Vec<&String> = rows.iter().flat_map(|(_, _, access)| access.models.iter().chain(&access.default_model)).collect();
		let providers = Self::find_providers(&mut *connection, &provider_names).await?;
		let models = Self::find_models(connection, &model_names).await?;
		let teams = rows.into_iter().map(|(key, team_id, Json(access))| {
			let (provider_ids, mut unknown) = known(&access.providers, &providers);
			let (model_ids, unknown_models) = known(&access.models, &models);
			let (default_model, unknown_default) = known(access.default_model.as_slice(), &models);
			unknown.extend(unknown_models);
			unknown.extend(unknown_default);
			ResolvedAccess {
				key,
				team_id,
				provider_ids,
				model_ids,
				default_model_id: default_model.first().copied(),
				unknown,
			}
		});
		Ok(teams.collect())
	}

	/// The providers with these names. A provider is meant by its key in the file, or by its name when the file does not
	/// have it.
	async fn find_providers(connection: &mut PgConnection, names: &[&String]) -> Result<HashMap<String, Uuid>, sqlx::Error> {
		let rows: Vec<(String, Uuid)> = sqlx::query_as(
			r#"
			SELECT DISTINCT named.ref, provider.id
			FROM UNNEST($1::text[]) AS named(ref)
			JOIN LATERAL (
				SELECT p.id
				FROM providers p
				LEFT JOIN config_file_entries entry ON entry.kind = 'provider' AND entry.entity_id = p.id
				WHERE p.owner_id IS NULL AND (entry.key = named.ref OR lower(p.name) = lower(named.ref))
				ORDER BY entry.key = named.ref DESC NULLS LAST, p.created_at
				LIMIT 1
			) provider ON true
			"#,
		)
		.bind(names)
		.fetch_all(connection)
		.await?;
		Ok(rows.into_iter().collect())
	}

	/// The teams with these names, meant by their key in the file or by their name like providers.
	async fn find_teams(connection: &mut PgConnection, names: &[&String]) -> Result<HashMap<String, Uuid>, sqlx::Error> {
		let rows: Vec<(String, Uuid)> = sqlx::query_as(
			r#"
			SELECT DISTINCT named.ref, team.id
			FROM UNNEST($1::text[]) AS named(ref)
			JOIN LATERAL (
				SELECT t.id
				FROM teams t
				LEFT JOIN config_file_entries entry ON entry.kind = 'team' AND entry.entity_id = t.id
				WHERE entry.key = named.ref OR lower(t.name) = lower(named.ref)
				ORDER BY entry.key = named.ref DESC NULLS LAST, t.created_at
				LIMIT 1
			) team ON true
			"#,
		)
		.bind(names)
		.fetch_all(connection)
		.await?;
		Ok(rows.into_iter().collect())
	}

	/// The models written as `<provider>/<model>`.
	async fn find_models(connection: &mut PgConnection, names: &[&String]) -> Result<HashMap<String, Uuid>, sqlx::Error> {
		let owners: Vec<String> = names.iter().filter_map(|name| name.split_once('/')).map(|(provider, _)| provider.to_owned()).collect();
		let owners: HashMap<String, Uuid> = Self::find_providers(&mut *connection, &owners.iter().collect::<Vec<_>>()).await?;
		let (mut full, mut models, mut provider_ids) = (Vec::new(), Vec::new(), Vec::new());
		for name in names {
			if let Some((provider, model)) = name.split_once('/')
				&& let Some(id) = owners.get(provider)
			{
				full.push(name.as_str());
				models.push(model);
				provider_ids.push(*id);
			}
		}
		let rows: Vec<(String, Uuid)> = sqlx::query_as(
			r#"
			SELECT DISTINCT named.ref, model.id
			FROM UNNEST($1::text[], $2::text[], $3::uuid[]) AS named(ref, model, provider_id)
			JOIN providers p ON p.id = named.provider_id
			JOIN LATERAL (
				SELECT m.id
				FROM models m
				WHERE m.provider_id = p.id AND m.model_id IN (lower(p.name) || '/' || named.model, named.model)
				ORDER BY m.model_id LIKE lower(p.name) || '/%' DESC
				LIMIT 1
			) model ON true
			"#,
		)
		.bind(full)
		.bind(models)
		.bind(provider_ids)
		.fetch_all(connection)
		.await?;
		Ok(rows.into_iter().collect())
	}

	/// `ids` as `app_config` stores them for this setting.
	fn stored_ids(key: &str, ids: Vec<Uuid>) -> Result<Option<String>, sqlx::Error> {
		if key == TEAM_SETTING {
			let access = ImagesPageAccess {
				everyone: false,
				team_ids: ids,
				user_ids: Vec::new(),
			};
			return serde_json::to_string(&access).map(Some).map_err(|error| sqlx::Error::Protocol(error.to_string()));
		}
		if LISTS.contains(&key) {
			return Ok(Some(serde_json::json!(ids).to_string()));
		}
		Ok(ids.first().map(Uuid::to_string))
	}
}

/// The IDs of the names that are known, sorted, so equal lists are equal, and the names that are not.
fn known(names: &[String], ids: &HashMap<String, Uuid>) -> (Vec<Uuid>, Vec<String>) {
	let mut found: Vec<Uuid> = names.iter().filter_map(|name| ids.get(name)).copied().collect();
	found.sort_unstable();
	found.dedup();
	(found, names.iter().filter(|name| !ids.contains_key(*name)).cloned().collect())
}
