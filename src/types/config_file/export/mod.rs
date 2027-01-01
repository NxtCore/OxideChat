mod access;
mod costs;
mod gateway;
mod guardrails;
mod knowledge;
mod names;
mod presets;
mod providers;
mod settings;
mod tools;
mod yaml;

use super::check;
use super::costs::ModelField;
use super::entries::{ConfigFileEntries, EntityKind};
use super::problem::Severity;
use super::reference::References;
use super::responses::ConfigFileProblem;
use super::status::unknown_names;
use names::Names;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::{BTreeMap, HashMap, HashSet};
use uuid::Uuid;
use yaml::{Fields, Node};

/// Version of the file format.
const FORMAT_VERSION: i32 = 1;

#[derive(Debug, Default, Deserialize)]
pub struct ConfigFileExportQuery {
	/// Leaves out what the file in use already sets.
	#[serde(default)]
	pub only_new: bool,
}

/// The settings of the installation as a configuration file.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ConfigFileExport {
	/// The file as YAML, without any secret.
	pub content: String,
	/// The environment variables that the file takes secrets from.
	pub variables: Vec<String>,
	pub left_out: Vec<LeftOut>,
	/// What must be corrected before the server accepts the file, such as two providers with the same name.
	pub problems: Vec<ConfigFileProblem>,
}

/// Entries that are not in the exported file, or not completely.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct LeftOut {
	pub reason: LeftOutReason,
	/// Empty for a setting.
	pub names: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum LeftOutReason {
	/// The file names an image on the disk of the server.
	AppIcon,
	/// Single users may use the Images page, and users are not part of the file.
	ImagePageUsers,
	/// The SCIM tokens of sign-in providers, of which only a hash is stored.
	ScimToken,
	/// Presets that are shared with users or in another way the file cannot.
	PresetShares,
	/// HTTP tools with settings of their own.
	ToolSettings,
	/// Tools and MCP servers of a kind the file does not have.
	UnsupportedTool,
	/// Guardrails for single users or API keys.
	GuardrailTargets,
	/// Guardrails whose flow the file cannot describe.
	GuardrailFlow,
	/// Notices for single users.
	NoticeTargets,
	/// Who can use knowledge bases that are shared with users.
	KnowledgeShares,
	/// Knowledge bases that only models which no longer exist may read, or any model of certain upstream providers.
	KnowledgeModels,
	/// Connections for documents without an embedding model.
	ConnectionModel,
	/// Names in the file in use that nothing is known for, which are only stored as text.
	UnknownNames,
}

/// Collects the sections of an exported file.
struct Exporter<'t> {
	tx: Transaction<'t, Postgres>,
	names: Names,
	variables: Vec<String>,
	left_out: BTreeMap<LeftOutReason, Vec<String>>,
	/// What the export leaves out, because the file in use sets it.
	skipped: Skipped,
}

#[derive(Default)]
struct Skipped {
	settings: HashSet<String>,
	entries: HashMap<EntityKind, HashSet<Uuid>>,
	aliases: HashSet<String>,
	models: HashMap<Uuid, Vec<ModelField>>,
}

impl ConfigFileExport {
	/// Describes the settings of the installation as a configuration file. Secrets become environment variables.
	///
	/// # Errors
	/// Returns a database error when a query fails.
	pub async fn create(pool: &PgPool, query: &ConfigFileExportQuery) -> Result<Self, sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY").execute(&mut *tx).await?;
		let skipped = if query.only_new { Skipped::load(&mut tx).await? } else { Skipped::default() };
		let mut exporter = Exporter {
			names: Names::load(&mut tx).await?,
			tx,
			variables: Vec::new(),
			left_out: BTreeMap::new(),
			skipped,
		};
		let content = exporter.sections().await?.into_document();
		if !query.only_new {
			for unknown in unknown_names(&mut exporter.tx).await? {
				exporter.leave_out(LeftOutReason::UnknownNames, &format!("{} ({})", unknown.name, unknown.places.join(", ")));
			}
		}
		Ok(Self {
			problems: errors_of(&content),
			content,
			variables: exporter.variables,
			left_out: exporter.left_out.into_iter().map(|(reason, names)| LeftOut::new(reason, names)).collect(),
		})
	}
}

impl LeftOut {
	fn new(reason: LeftOutReason, mut names: Vec<String>) -> Self {
		names.sort_unstable();
		Self { reason, names }
	}
}

/// What keeps the server from using the file, apart from its variables, which have no values yet.
fn errors_of(content: &str) -> Vec<ConfigFileProblem> {
	let problems = check(content, &References::optional(&|_| None));
	problems.into_iter().filter(|problem| problem.severity == Severity::Error).map(Into::into).collect()
}

impl Skipped {
	async fn load(tx: &mut Transaction<'_, Postgres>) -> Result<Self, sqlx::Error> {
		let mut entries = HashMap::new();
		for kind in EntityKind::ALL.into_iter().filter(|kind| kind.has_id()) {
			entries.insert(kind, ConfigFileEntries::ids(&mut **tx, kind).await?);
		}
		let mut models: HashMap<Uuid, Vec<ModelField>> = HashMap::new();
		for model in ConfigFileEntries::resolve_models(tx).await? {
			if let Some(id) = model.model_id {
				models.entry(id).or_default().extend(model.section.fields());
			}
		}
		Ok(Self {
			settings: ConfigFileEntries::settings(&mut **tx).await?.into_iter().collect(),
			entries,
			aliases: ConfigFileEntries::keys(&mut **tx, EntityKind::GatewayAlias).await?.into_iter().collect(),
			models,
		})
	}

	fn has(&self, kind: EntityKind, id: &Uuid) -> bool {
		self.entries.get(&kind).is_some_and(|ids| ids.contains(id))
	}
}

impl Exporter<'_> {
	async fn sections(&mut self) -> Result<Fields, sqlx::Error> {
		let fields = Fields::default()
			.set("version", FORMAT_VERSION)
			.filled("settings", self.settings().await?)
			.filled("providers", self.providers().await?.sorted())
			.filled("sign_in", self.sign_in().await?.sorted())
			.filled("roles", self.roles().await?.sorted())
			.filled("teams", self.teams().await?.sorted())
			.filled("budgets", self.budgets().await?.sorted())
			.filled("models", self.models().await?);
		self.content_sections(fields).await
	}

	async fn content_sections(&mut self, fields: Fields) -> Result<Fields, sqlx::Error> {
		Ok(fields
			.filled("gateway", self.gateway().await?)
			.filled("tools", self.tools().await?)
			.filled("mcp_servers", self.mcp_servers().await?.sorted())
			.filled("knowledge", self.knowledge().await?)
			.filled("presets", self.presets().await?.sorted())
			.filled("arenas", self.arenas().await?.sorted())
			.filled("guardrails", self.guardrails().await?.sorted())
			.filled("notices", self.notices().await?.sorted())
			.filled("translations", self.translations().await?))
	}

	/// The key of an entry, unless it is left out.
	fn key(&self, kind: EntityKind, id: &Uuid) -> Option<String> {
		self.names.key(kind, id).filter(|_| !self.skipped.has(kind, id)).map(str::to_owned)
	}

	/// Notes that a setting is not in the file.
	fn leave_out_setting(&mut self, reason: LeftOutReason) {
		self.left_out.entry(reason).or_default();
	}

	fn leave_out(&mut self, reason: LeftOutReason, name: &str) {
		self.left_out.entry(reason).or_default().push(name.to_owned());
	}

	/// Leaves out a whole entry, which others then name by `name` instead of its key.
	fn leave_out_entry(&mut self, reason: LeftOutReason, kind: EntityKind, id: &Uuid, name: &str) {
		self.names.leave_out(kind, id, name);
		self.leave_out(reason, name);
	}

	/// An environment variable for a secret, named after the entry and the field that it belongs to.
	fn secret(&mut self, key: &str, field: &str) -> Node {
		let plain: String = format!("{key}_{field}").to_uppercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '_' }).collect();
		let plain = if plain.starts_with(|c: char| c.is_ascii_digit()) { format!("_{plain}") } else { plain };
		let numbered = (2..).map(|number| format!("{plain}_{number}"));
		let name = std::iter::once(plain.clone()).chain(numbered).find(|name| !self.variables.contains(name)).unwrap_or_default();
		self.variables.push(name.clone());
		Node::Variable(name)
	}

	/// Headers with their values as environment variables, since any of them may be a secret.
	fn headers(&mut self, key: &str, headers: &serde_json::Value) -> Fields {
		let names = headers.as_object().into_iter().flat_map(serde_json::Map::keys);
		names.fold(Fields::default(), |fields, name| fields.set(name, self.secret(key, name)))
	}

	/// An address, or an environment variable when it may contain a secret.
	fn address(&mut self, key: &str, field: &str, address: &str) -> Node {
		if may_hold_secret(address) { self.secret(key, field) } else { address.into() }
	}

	/// The names of what `ids` stand for, sorted; something without a name is left out.
	fn named(&self, ids: &[Uuid], name: impl for<'n> Fn(&'n Names, &Uuid) -> Option<&'n str>) -> Vec<String> {
		let mut names: Vec<String> = ids.iter().filter_map(|id| name(&self.names, id)).map(str::to_owned).collect();
		names.sort_unstable();
		names
	}

	fn model(&self, id: Option<Uuid>) -> Option<&str> {
		self.names.model(&id?)
	}
}

/// Whether the address has a password, or a parameter that is not filled in by the model.
fn may_hold_secret(address: &str) -> bool {
	let after_scheme = address.split_once("://").map_or(address, |(_, rest)| rest);
	let host = after_scheme.split(['/', '?', '#']).next().unwrap_or_default();
	let parameters = address.split_once('?').map_or("", |(_, query)| query);
	host.contains('@') || parameters.split('&').filter_map(|parameter| parameter.split_once('=')).any(|(_, value)| !value.is_empty() && !value.contains("{{"))
}

/// The name of an entry, unless its key already says it.
fn own_name(name: &str, key: &str) -> Option<String> {
	(name != key).then(|| name.to_owned())
}

/// A value as the file writes it, without what is `null` or empty.
fn word(value: impl Serialize) -> Node {
	Node::from(serde_json::to_value(value).unwrap_or_default()).compact()
}
