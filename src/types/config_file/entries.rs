use super::costs::{ModelField, ModelSection};
use super::gateway::WantedTarget;
use super::guardrails::{WantedGuardrail, WantedTargets};
use super::knowledge::{StorageEmbeddingSection, WantedKnowledgeBase};
use super::presets::WantedPreset;
use super::settings::setting_path;
use crate::types::{ImagesPageAccess, SaveGatewayModelTarget};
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
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum EntityKind {
	Provider,
	SignIn,
	Role,
	Team,
	Budget,
	Model,
	GatewayModel,
	/// An alias of a provider model.
	GatewayAlias,
	Tool,
	McpServer,
	Preset,
	Arena,
	Guardrail,
	Notice,
	KnowledgeConnection,
	KnowledgeBase,
	/// The SCIM token of a sign-in provider, by the key of that one.
	ScimToken,
	/// A text by its language and key, such as `en.chat.welcome.title`.
	Translation,
}

impl EntityKind {
	pub(super) const ALL: [Self; 18] = [
		Self::Provider,
		Self::SignIn,
		Self::ScimToken,
		Self::Role,
		Self::Team,
		Self::Budget,
		Self::Model,
		Self::GatewayModel,
		Self::GatewayAlias,
		Self::Tool,
		Self::McpServer,
		Self::KnowledgeConnection,
		Self::KnowledgeBase,
		Self::Preset,
		Self::Arena,
		Self::Guardrail,
		Self::Notice,
		Self::Translation,
	];

	/// Whether its entries are stored with the ID of what they manage.
	#[must_use]
	pub const fn has_id(self) -> bool {
		!matches!(self, Self::Model | Self::GatewayAlias)
	}

	pub(super) const fn as_str(self) -> &'static str {
		match self {
			Self::Provider => "provider",
			Self::SignIn => "sign_in",
			Self::Role => "role",
			Self::Team => "team",
			Self::Budget => "budget",
			Self::Model => "model",
			Self::GatewayModel => "gateway_model",
			Self::GatewayAlias => "gateway_alias",
			Self::Tool => "tool",
			Self::McpServer => "mcp_server",
			Self::Preset => "preset",
			Self::Arena => "arena",
			Self::Guardrail => "guardrail",
			Self::Notice => "notice",
			Self::KnowledgeConnection => "knowledge_connection",
			Self::KnowledgeBase => "knowledge_base",
			Self::ScimToken => "scim_token",
			Self::Translation => "translation",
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
			Self::Budget => "budgets",
			Self::Model => "models",
			Self::GatewayModel => "gateway models",
			Self::GatewayAlias => "gateway aliases",
			Self::Tool => "tools",
			Self::McpServer => "MCP servers",
			Self::Preset => "presets",
			Self::Arena => "arenas",
			Self::Guardrail => "guardrails",
			Self::Notice => "notices",
			Self::KnowledgeConnection => "knowledge connections",
			Self::KnowledgeBase => "knowledge bases",
			Self::ScimToken => "SCIM tokens",
			Self::Translation => "translations",
		}
	}

	/// Whether an entry that leaves the file is turned off.
	#[must_use]
	pub const fn is_disabled_when_removed(self) -> bool {
		!matches!(self, Self::Role | Self::Team | Self::Model | Self::GatewayAlias | Self::KnowledgeConnection | Self::KnowledgeBase | Self::Translation)
	}

	/// The section of the file that lists them.
	#[must_use]
	pub const fn section(self) -> &'static str {
		match self {
			Self::Provider => "providers",
			Self::SignIn => "sign_in",
			Self::Role => "roles",
			Self::Team => "teams",
			Self::Budget => "budgets",
			Self::Model => "models",
			Self::GatewayModel => "gateway.models",
			Self::GatewayAlias => "gateway.aliases",
			Self::Tool => "tools",
			Self::McpServer => "mcp_servers",
			Self::Preset => "presets",
			Self::Arena => "arenas",
			Self::Guardrail => "guardrails",
			Self::Notice => "notices",
			Self::KnowledgeConnection => "knowledge.connections",
			Self::KnowledgeBase => "knowledge.bases",
			Self::ScimToken => "sign_in.scim",
			Self::Translation => "translations",
		}
	}
}

/// What a team may use, by the names the file gives them.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TeamAccess {
	pub providers: Vec<String>,
	pub models: Vec<String>,
	pub default_model: Option<String>,
	/// Whether the file also sets what the API keys of the team may do.
	#[serde(default)]
	pub gateway: bool,
}

/// What an entry names by its name in the file, because it may only exist later.
#[derive(Debug, Serialize)]
#[serde(untagged)]
pub enum Wanted {
	Targets(Vec<WantedTarget>),
	Preset(WantedPreset),
	Guardrail(WantedGuardrail),
	Notice(WantedTargets),
	StorageEmbedding(StorageEmbeddingSection),
	KnowledgeBase(WantedKnowledgeBase),
}

/// An entry of the file and what it manages. Models and their aliases are apart, since the models may not exist yet.
#[derive(Debug)]
pub struct ManagedEntity {
	pub kind: EntityKind,
	pub key: String,
	pub id: Uuid,
	/// Only for teams.
	pub access: Option<TeamAccess>,
	/// Names of the teams of a budget, or the model of the image tool.
	pub refs: Option<Vec<String>>,
	/// Only for gateway models, presets, arenas, guardrails, notices, and knowledge bases and their connections.
	pub wanted: Option<Wanted>,
}

impl ManagedEntity {
	#[must_use]
	pub fn new(kind: EntityKind, key: &str, id: Uuid) -> Self {
		Self {
			kind,
			key: key.to_owned(),
			id,
			access: None,
			refs: None,
			wanted: None,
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

/// The teams of a budget that are known now.
#[derive(Debug, PartialEq, Eq)]
pub struct ResolvedBudget {
	pub key: String,
	pub budget_id: Uuid,
	pub team_ids: Vec<Uuid>,
	/// The names nothing is known for.
	pub unknown: Vec<String>,
}

/// The targets of a gateway model that are known now.
#[derive(Debug)]
pub struct ResolvedTargets {
	pub key: String,
	pub id: Uuid,
	/// Each with the name the file gives its model.
	pub targets: Vec<(String, SaveGatewayModelTarget)>,
	/// The names nothing is known for.
	pub unknown: Vec<String>,
}

/// An alias of the file and the model it stands for.
#[derive(Debug)]
pub struct ResolvedAlias {
	pub alias: String,
	pub model: String,
	/// `None` while no sync added the model.
	pub model_id: Option<Uuid>,
}

/// The image tool of the file and the model it uses.
#[derive(Debug)]
pub struct ResolvedToolModel {
	pub key: String,
	pub tool_id: Uuid,
	pub tool_name: String,
	pub model: String,
	/// `None` while no sync added the model.
	pub model_id: Option<Uuid>,
}

/// A model of the file and what it sets.
#[derive(Debug)]
pub struct ResolvedModel {
	pub key: String,
	/// `None` while no sync added the model.
	pub model_id: Option<Uuid>,
	pub section: ModelSection,
}

impl ConfigFileEntries {
	/// The keys of the settings the file manages.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn settings(executor: impl PgExecutor<'_>) -> Result<Vec<String>, sqlx::Error> {
		sqlx::query_scalar("SELECT key FROM config_file_entries WHERE kind = 'setting' ORDER BY key").fetch_all(executor).await
	}

	/// The keys of everything the file manages, by the section of the file.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn by_section(executor: impl PgExecutor<'_>) -> Result<Vec<(&'static str, Vec<String>)>, sqlx::Error> {
		let rows: Vec<(String, Vec<String>)> = sqlx::query_as("SELECT kind, array_agg(key ORDER BY key) FROM config_file_entries GROUP BY kind")
			.fetch_all(executor)
			.await?;
		let mut keys: HashMap<String, Vec<String>> = rows.into_iter().collect();
		let paths: Vec<&str> = keys.get("setting").into_iter().flatten().map(|key| setting_path(key)).collect();
		let of_section = |section: &'static str| {
			let mut keys: Vec<String> = paths.iter().filter_map(|path| path.strip_prefix(section)?.strip_prefix('.')).map(str::to_owned).collect();
			keys.sort_unstable();
			(!keys.is_empty()).then_some((section, keys))
		};
		let mut sections: Vec<(&'static str, Vec<String>)> = ["settings", "knowledge"].into_iter().filter_map(of_section).collect();
		sections.extend(EntityKind::ALL.iter().filter_map(|kind| Some((kind.section(), keys.remove(kind.as_str())?))));
		Ok(sections)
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

	/// Records what the file manages from now on: its settings, each with the providers or models it names, its other entries,
	/// its models and the aliases of models.
	///
	/// # Errors
	/// Returns a database error when a write fails.
	pub async fn replace(
		connection: &mut PgConnection,
		settings: &BTreeMap<&str, Option<Vec<String>>>,
		entities: &[ManagedEntity],
		models: &BTreeMap<String, ModelSection>,
		aliases: &BTreeMap<String, String>,
	) -> Result<(), sqlx::Error> {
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
		let wanted: Vec<Option<Json<&Wanted>>> = entities.iter().map(|entity| entity.wanted.as_ref().map(Json)).collect();
		sqlx::query(
			"INSERT INTO config_file_entries (kind, key, entity_id, access, wanted) SELECT * FROM UNNEST($1::text[], $2::text[], $3::uuid[], $4::jsonb[], $5::jsonb[])",
		)
		.bind(kinds)
		.bind(keys)
		.bind(ids)
		.bind(access)
		.bind(wanted)
		.execute(&mut *connection)
		.await?;
		for entity in entities.iter().filter(|entity| entity.refs.is_some()) {
			sqlx::query("UPDATE config_file_entries SET refs = $3 WHERE kind = $1 AND key = $2")
				.bind(entity.kind.as_str())
				.bind(&entity.key)
				.bind(&entity.refs)
				.execute(&mut *connection)
				.await?;
		}
		let keys: Vec<&String> = models.keys().collect();
		let sections: Vec<Json<&ModelSection>> = models.values().map(Json).collect();
		sqlx::query("INSERT INTO config_file_entries (kind, key, model) SELECT 'model', * FROM UNNEST($1::text[], $2::jsonb[])")
			.bind(keys)
			.bind(sections)
			.execute(&mut *connection)
			.await?;
		let (names, models): (Vec<&String>, Vec<&String>) = aliases.iter().unzip();
		sqlx::query("INSERT INTO config_file_entries (kind, key, refs) SELECT 'gateway_alias', alias, ARRAY[model] FROM UNNEST($1::text[], $2::text[]) AS named(alias, model)")
			.bind(names)
			.bind(models)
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

	/// Looks up the teams that budgets of the file apply to. A budget that was deleted meanwhile is left out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_budgets(connection: &mut PgConnection) -> Result<Vec<ResolvedBudget>, sqlx::Error> {
		let rows: Vec<(String, Uuid, Vec<String>)> = sqlx::query_as(
			"SELECT entry.key, entry.entity_id, COALESCE(entry.refs, '{}') FROM config_file_entries entry JOIN budgets b ON b.id = entry.entity_id WHERE entry.kind = 'budget' ORDER BY entry.key",
		)
		.fetch_all(&mut *connection)
		.await?;
		let names: Vec<&String> = rows.iter().flat_map(|(_, _, names)| names).collect();
		let teams = Self::find_teams(connection, &names).await?;
		let budgets = rows.into_iter().map(|(key, budget_id, names)| {
			let (team_ids, unknown) = known(&names, &teams);
			ResolvedBudget {
				key,
				budget_id,
				team_ids,
				unknown,
			}
		});
		Ok(budgets.collect())
	}

	/// The keys of the entries of this kind.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn keys(executor: impl PgExecutor<'_>, kind: EntityKind) -> Result<Vec<String>, sqlx::Error> {
		sqlx::query_scalar("SELECT key FROM config_file_entries WHERE kind = $1 ORDER BY key")
			.bind(kind.as_str())
			.fetch_all(executor)
			.await
	}

	/// The teams whose use of the gateway the file sets.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn team_gateways(executor: impl PgExecutor<'_>) -> Result<HashSet<Uuid>, sqlx::Error> {
		let ids: Vec<Uuid> = sqlx::query_scalar("SELECT entity_id FROM config_file_entries WHERE kind = 'team' AND (access->>'gateway')::boolean")
			.fetch_all(executor)
			.await?;
		Ok(ids.into_iter().collect())
	}

	/// Looks up the targets of the gateway models of the file. A gateway model that was deleted meanwhile is left out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_gateway_models(connection: &mut PgConnection) -> Result<Vec<ResolvedTargets>, sqlx::Error> {
		let rows: Vec<(String, Uuid, Json<Vec<WantedTarget>>)> = sqlx::query_as(
			"SELECT entry.key, entry.entity_id, entry.wanted FROM config_file_entries entry JOIN gateway_models g ON g.id = entry.entity_id WHERE entry.kind = 'gateway_model' ORDER BY entry.key",
		)
		.fetch_all(&mut *connection)
		.await?;
		if rows.is_empty() {
			return Ok(Vec::new());
		}
		let names: Vec<&String> = rows.iter().flat_map(|(_, _, wanted)| wanted.iter().map(|target| &target.model)).collect();
		let ids = Self::find_models(connection, &names).await?;
		let models = rows.into_iter().map(|(key, id, Json(wanted))| {
			let (known, unknown): (Vec<WantedTarget>, Vec<WantedTarget>) = wanted.into_iter().partition(|target| ids.contains_key(&target.model));
			let targets = known.into_iter().filter_map(|WantedTarget { model, priority, weight }| {
				let model_id = *ids.get(&model)?;
				Some((model, SaveGatewayModelTarget { model_id, priority, weight }))
			});
			ResolvedTargets {
				key,
				id,
				targets: targets.collect(),
				unknown: unknown.into_iter().map(|target| target.model).collect(),
			}
		});
		Ok(models.collect())
	}

	/// Looks up the models that aliases of the file stand for.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_gateway_aliases(connection: &mut PgConnection) -> Result<Vec<ResolvedAlias>, sqlx::Error> {
		let rows: Vec<(String, String)> = sqlx::query_as("SELECT key, refs[1] FROM config_file_entries WHERE kind = 'gateway_alias' ORDER BY key")
			.fetch_all(&mut *connection)
			.await?;
		if rows.is_empty() {
			return Ok(Vec::new());
		}
		let ids = Self::find_models(connection, &rows.iter().map(|(_, model)| model).collect::<Vec<_>>()).await?;
		let aliases = rows.into_iter().map(|(alias, model)| ResolvedAlias {
			alias,
			model_id: ids.get(&model).copied(),
			model,
		});
		Ok(aliases.collect())
	}

	/// Looks up the models that tools of the file use. A tool that was deleted meanwhile is left out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_tool_models(connection: &mut PgConnection) -> Result<Vec<ResolvedToolModel>, sqlx::Error> {
		let rows: Vec<(String, Uuid, String, String)> = sqlx::query_as(
			"SELECT entry.key, entry.entity_id, t.name, entry.refs[1] FROM config_file_entries entry JOIN tools t ON t.id = entry.entity_id WHERE entry.kind = 'tool' AND entry.refs IS NOT NULL ORDER BY entry.key",
		)
		.fetch_all(&mut *connection)
		.await?;
		if rows.is_empty() {
			return Ok(Vec::new());
		}
		let ids = Self::find_models(connection, &rows.iter().map(|(_, _, _, model)| model).collect::<Vec<_>>()).await?;
		let models = rows.into_iter().map(|(key, tool_id, tool_name, model)| ResolvedToolModel {
			key,
			tool_id,
			tool_name,
			model_id: ids.get(&model).copied(),
			model,
		});
		Ok(models.collect())
	}

	/// Looks up the models the file sets something of.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_models(connection: &mut PgConnection) -> Result<Vec<ResolvedModel>, sqlx::Error> {
		let rows: Vec<(String, Json<ModelSection>)> = sqlx::query_as("SELECT key, model FROM config_file_entries WHERE kind = 'model' ORDER BY key")
			.fetch_all(&mut *connection)
			.await?;
		if rows.is_empty() {
			return Ok(Vec::new());
		}
		let ids = Self::find_models(connection, &rows.iter().map(|(key, _)| key).collect::<Vec<_>>()).await?;
		let models = rows.into_iter().map(|(key, Json(section))| ResolvedModel {
			model_id: ids.get(&key).copied(),
			key,
			section,
		});
		Ok(models.collect())
	}

	/// What the file sets of this model.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn model_fields(connection: &mut PgConnection, id: &Uuid) -> Result<Vec<ModelField>, sqlx::Error> {
		let models = Self::resolve_models(connection).await?;
		let mut fields: Vec<ModelField> = models.iter().filter(|model| model.model_id == Some(*id)).flat_map(|model| model.section.fields()).collect();
		fields.sort_unstable();
		fields.dedup();
		Ok(fields)
	}

	/// The providers with these names. A provider is meant by its key in the file, or by its name when the file does not
	/// have it.
	pub(super) async fn find_providers(connection: &mut PgConnection, names: &[&String]) -> Result<HashMap<String, Uuid>, sqlx::Error> {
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
	pub(super) async fn find_teams(connection: &mut PgConnection, names: &[&String]) -> Result<HashMap<String, Uuid>, sqlx::Error> {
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

	/// The roles with these names, meant by their key in the file or by their name like providers.
	pub(super) async fn find_roles(connection: &mut PgConnection, names: &[&String]) -> Result<HashMap<String, Uuid>, sqlx::Error> {
		let rows: Vec<(String, Uuid)> = sqlx::query_as(
			r#"
			SELECT DISTINCT named.ref, role.id
			FROM UNNEST($1::text[]) AS named(ref)
			JOIN LATERAL (
				SELECT r.id
				FROM roles r
				LEFT JOIN config_file_entries entry ON entry.kind = 'role' AND entry.entity_id = r.id
				WHERE entry.key = named.ref OR lower(r.name) = lower(named.ref)
				ORDER BY entry.key = named.ref DESC NULLS LAST, r.created_at
				LIMIT 1
			) role ON true
			"#,
		)
		.bind(names)
		.fetch_all(connection)
		.await?;
		Ok(rows.into_iter().collect())
	}

	/// The models written as `<provider>/<model>`.
	pub(super) async fn find_models(connection: &mut PgConnection, names: &[&String]) -> Result<HashMap<String, Uuid>, sqlx::Error> {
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
