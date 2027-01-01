use serde::Serialize;
use sqlx::{PgConnection, PgExecutor};
use std::collections::{BTreeMap, HashSet};
use uuid::Uuid;

/// Settings whose value is a list of IDs; the other settings with references hold one ID.
const LISTS: [&str; 2] = ["interactive_ui_providers", "interactive_ui_models"];

/// The settings of the installation that the configuration file sets, by their key in `app_config`.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ConfigFileResponse {
	pub settings: Vec<String>,
}

/// What the configuration file manages, as stored in `config_file_entries`. The settings pages may not change it.
pub struct ConfigFileEntries;

/// A setting that names providers or models, and what they stand for now.
#[derive(Debug, PartialEq, Eq)]
pub struct ResolvedSetting {
	pub key: String,
	/// The value for `app_config`; `None` when nothing it names is known.
	pub value: Option<String>,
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

	/// The providers the file manages, by their key in the file.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn providers(executor: impl PgExecutor<'_>) -> Result<BTreeMap<String, Uuid>, sqlx::Error> {
		let rows: Vec<(String, Uuid)> = sqlx::query_as("SELECT key, entity_id FROM config_file_entries WHERE kind = 'provider'").fetch_all(executor).await?;
		Ok(rows.into_iter().collect())
	}

	/// The IDs of the providers the file manages.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn provider_ids(executor: impl PgExecutor<'_>) -> Result<HashSet<Uuid>, sqlx::Error> {
		Ok(Self::providers(executor).await?.into_values().collect())
	}

	/// Whether the file manages this provider.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn manages_provider(executor: impl PgExecutor<'_>, id: &Uuid) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM config_file_entries WHERE kind = 'provider' AND entity_id = $1)")
			.bind(id)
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

	/// Records what the file manages from now on: its settings, each with the providers or models it names, and its
	/// providers.
	///
	/// # Errors
	/// Returns a database error when a write fails.
	pub async fn replace(connection: &mut PgConnection, settings: &BTreeMap<&str, Option<Vec<String>>>, providers: &BTreeMap<String, Uuid>) -> Result<(), sqlx::Error> {
		Self::release_all(&mut *connection).await?;
		for (key, refs) in settings {
			sqlx::query("INSERT INTO config_file_entries (kind, key, refs) VALUES ('setting', $1, $2)")
				.bind(key)
				.bind(refs)
				.execute(&mut *connection)
				.await?;
		}
		let (keys, ids): (Vec<&str>, Vec<Uuid>) = providers.iter().map(|(key, id)| (key.as_str(), *id)).unzip();
		sqlx::query("INSERT INTO config_file_entries (kind, key, entity_id) SELECT 'provider', * FROM UNNEST($1::text[], $2::uuid[])")
			.bind(keys)
			.bind(ids)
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

	/// Looks up the providers and models that settings of the file name. A provider is meant by its key in the file, or
	/// by its name when the file does not have it.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve(connection: &mut PgConnection) -> Result<Vec<ResolvedSetting>, sqlx::Error> {
		let rows: Vec<(String, String, Option<Uuid>)> = sqlx::query_as(
			r#"
			SELECT setting.key, named.ref, CASE WHEN setting.key = 'interactive_ui_providers' THEN provider.id ELSE model.id END
			FROM config_file_entries setting
			CROSS JOIN LATERAL UNNEST(setting.refs) AS named(ref)
			CROSS JOIN LATERAL (SELECT CASE WHEN setting.key = 'interactive_ui_providers' THEN named.ref ELSE split_part(named.ref, '/', 1) END) AS owner(name)
			LEFT JOIN LATERAL (
				SELECT p.id, p.name
				FROM providers p
				LEFT JOIN config_file_entries entry ON entry.kind = 'provider' AND entry.entity_id = p.id
				WHERE p.owner_id IS NULL AND (entry.key = owner.name OR lower(p.name) = lower(owner.name))
				ORDER BY entry.key = owner.name DESC NULLS LAST, p.created_at
				LIMIT 1
			) provider ON true
			LEFT JOIN LATERAL (
				SELECT m.id
				FROM models m
				WHERE m.provider_id = provider.id
				  AND m.model_id IN (lower(provider.name) || substr(named.ref, strpos(named.ref, '/')), substr(named.ref, strpos(named.ref, '/') + 1))
				ORDER BY m.model_id LIKE lower(provider.name) || '/%' DESC
				LIMIT 1
			) model ON strpos(named.ref, '/') > 0
			WHERE setting.kind = 'setting' AND setting.refs IS NOT NULL
			"#,
		)
		.fetch_all(connection)
		.await?;
		let mut settings: BTreeMap<String, (Vec<Uuid>, Vec<String>)> = BTreeMap::new();
		for (key, name, id) in rows {
			let (ids, unknown) = settings.entry(key).or_default();
			match id {
				Some(id) => ids.push(id),
				None => unknown.push(name),
			}
		}
		Ok(settings.into_iter().map(|(key, (ids, unknown))| ResolvedSetting { value: Self::stored_ids(&key, ids), key, unknown }).collect())
	}

	/// `ids` as `app_config` stores them for this setting: sorted, so equal lists are equal texts.
	fn stored_ids(key: &str, mut ids: Vec<Uuid>) -> Option<String> {
		if LISTS.contains(&key) {
			ids.sort_unstable();
			ids.dedup();
			return Some(serde_json::json!(ids).to_string());
		}
		ids.first().map(Uuid::to_string)
	}
}
