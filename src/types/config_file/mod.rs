//! The configuration file: its shape, a check that reports every problem with its place and a fix, and the start of the
//! server, which applies the file and records what it manages.

mod access;
mod apply;
mod check;
mod command;
mod costs;
mod document;
mod entries;
mod export;
mod gateway;
mod guardrails;
mod knowledge;
mod knowledge_entries;
mod matcher;
mod notices;
mod preset_entries;
mod presets;
mod problem;
mod provider;
mod reference;
mod responses;
mod schema;
mod settings;
mod startup;
mod status;
mod target_entries;
mod tools;
mod translations;

pub use apply::{refresh_presets, refresh_references};
pub use check::check;
pub use command::{SUBCOMMAND, command};
pub use costs::{ModelField, ModelParameters, ModelSection};
pub use entries::{ConfigFileEntries, ConfigFileResponse, EntityKind};
pub use export::{ConfigFileExport, ConfigFileExportQuery};
pub use knowledge_entries::KnowledgePart;
pub use reference::ConfigText;
pub use responses::CheckConfigFileRequest;
pub use startup::{LoadedConfigFile, PATH_VARIABLE, load};
pub use status::ConfigFileStatus;

#[cfg(test)]
pub use export::{LeftOut, LeftOutReason};
#[cfg(test)]
pub use problem::{Problem, Severity};
#[cfg(test)]
pub use reference::References;
#[cfg(test)]
pub use responses::ConfigFileCheckResponse;
#[cfg(test)]
pub use schema::json_schema;
#[cfg(test)]
pub use status::{ConfigFileState, UnknownName};

use access::{RoleSection, SignInSection, TeamSection};
use costs::BudgetSection;
use gateway::GatewaySection;
use guardrails::GuardrailSection;
use knowledge::KnowledgeSection;
use notices::NoticeSection;
use presets::{ArenaSection, PresetSection};
use provider::ProviderSection;
use schemars::JsonSchema;
use serde::Deserialize;
use settings::SettingsSection;
use std::collections::BTreeMap;
use tools::{McpServerSection, ToolsSection};
use translations::TranslationsSection;

/// Settings of an `OxideChat` installation. What this file sets is read-only in the settings pages.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
#[schemars(title = "OxideChat configuration")]
pub struct ConfigFile {
	/// Version of the file format.
	#[serde(rename = "version")]
	#[schemars(required, with = "u32", range(min = 1, max = 1))]
	pub _version: Option<u32>,
	/// The administrator to create when the installation has no users yet; ignored afterwards.
	#[serde(default)]
	#[schemars(with = "FirstAdmin")]
	pub first_admin: Option<FirstAdmin>,
	#[serde(default)]
	pub settings: SettingsSection,
	/// AI providers. The key names the provider in this file and must stay the same: changing it makes a new provider.
	#[serde(default)]
	pub providers: BTreeMap<String, ProviderSection>,
	/// Ways to sign in besides email and password. The key is part of the address to register at the provider:
	/// `<BASE_URL>/api/v1/auth/oauth/<key>/callback`.
	#[serde(default)]
	pub sign_in: BTreeMap<String, SignInSection>,
	/// Roles and their permissions. The key names the role in this file and must stay the same.
	#[serde(default)]
	pub roles: BTreeMap<String, RoleSection>,
	/// Teams and the models they may use. The key names the team in this file and must stay the same.
	#[serde(default)]
	pub teams: BTreeMap<String, TeamSection>,
	/// Spending limits. The key names the budget in this file and must stay the same.
	#[serde(default)]
	pub budgets: BTreeMap<String, BudgetSection>,
	/// Settings and prices of single models, by `<provider>/<model>`.
	#[serde(default)]
	pub models: BTreeMap<String, ModelSection>,
	/// Names of the API besides the models of the providers.
	#[serde(default)]
	pub gateway: GatewaySection,
	/// Tools that models can call.
	#[serde(default)]
	pub tools: ToolsSection,
	/// Servers whose tools models can call. The key names the server in this file and must stay the same.
	#[serde(default)]
	pub mcp_servers: BTreeMap<String, McpServerSection>,
	#[serde(default)]
	pub knowledge: KnowledgeSection,
	/// Presets, which users pick like a model. The key names the preset in this file and must stay the same.
	#[serde(default)]
	pub presets: BTreeMap<String, PresetSection>,
	/// Arenas, which let models compete. The key names the arena in this file and must stay the same.
	#[serde(default)]
	pub arenas: BTreeMap<String, ArenaSection>,
	/// Checks of prompts before a model gets them. The key names the guardrail in this file and must stay the same.
	#[serde(default)]
	pub guardrails: BTreeMap<String, GuardrailSection>,
	/// Messages above the message box of the chat. The key names the notice in this file and must stay the same.
	#[serde(default)]
	pub notices: BTreeMap<String, NoticeSection>,
	#[serde(default)]
	pub translations: TranslationsSection,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FirstAdmin {
	pub email: ConfigText,
	pub username: ConfigText,
	pub password: ConfigText,
}
