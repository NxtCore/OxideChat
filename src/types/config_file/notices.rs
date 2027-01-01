use crate::types::notices::NoticeLevel;
use schemars::JsonSchema;
use serde::Deserialize;

const fn info() -> NoticeLevel {
	NoticeLevel::Info
}

/// A message above the message box of the chat.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NoticeSection {
	#[schemars(required, with = "String", length(min = 1, max = 160))]
	pub title: Option<String>,
	/// More text, which may contain Markdown.
	#[serde(default)]
	#[schemars(with = "String", length(max = 4000))]
	pub body: Option<String>,
	/// Address with more information.
	#[serde(default)]
	#[schemars(with = "String", length(max = 2048))]
	pub link: Option<String>,
	#[serde(default = "info")]
	pub level: NoticeLevel,
	/// Whether users can hide it, which they can unless the level is `critical`.
	#[serde(default)]
	#[schemars(with = "bool")]
	pub dismissible: Option<bool>,
	/// When it appears, such as `2027-01-31T08:00:00Z`; right away when left out.
	#[serde(default)]
	#[schemars(with = "String", extend("format" = "date-time"))]
	pub starts_at: Option<String>,
	/// When it disappears.
	#[serde(default)]
	#[schemars(with = "String", extend("format" = "date-time"))]
	pub ends_at: Option<String>,
	#[serde(default)]
	pub applies_to: NoticeTargets,
}

/// Who sees a notice, and with which models.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct NoticeTargets {
	/// Only members of these teams; everyone when left out.
	#[schemars(length(min = 1))]
	pub teams: Vec<String>,
	/// Only with a model of these providers, or with one of `models` or `presets`; always when none of the three is set.
	#[schemars(length(min = 1))]
	pub providers: Vec<String>,
	/// As `<provider>/<model>`.
	#[schemars(length(min = 1))]
	pub models: Vec<String>,
	/// Presets and arenas.
	#[schemars(length(min = 1))]
	pub presets: Vec<String>,
}
