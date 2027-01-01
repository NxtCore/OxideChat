//! The configuration file: its shape, and a check that reports every problem with its place and a fix.

mod check;
mod command;
mod document;
mod problem;
mod provider;
mod reference;
mod schema;
mod settings;

pub use check::check;
pub use command::{SUBCOMMAND, command};
pub use reference::ConfigText;

#[cfg(test)]
pub use problem::{Problem, Severity};
#[cfg(test)]
pub use reference::References;
#[cfg(test)]
pub use schema::json_schema;

use provider::ProviderSection;
use schemars::JsonSchema;
use serde::Deserialize;
use settings::SettingsSection;
use std::collections::BTreeMap;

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
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FirstAdmin {
	pub email: ConfigText,
	pub username: ConfigText,
	pub password: ConfigText,
}
