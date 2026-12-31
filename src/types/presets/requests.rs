use super::{PresetArena, PresetLevel, PresetMode, PresetReasoning, PresetSampling, PresetScope};
use serde::Deserialize;
use uuid::Uuid;

/// Body for creating or replacing a preset; a save always sends the whole preset.
#[derive(Debug, Clone, Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SavePresetRequest {
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub scope: Option<PresetScope>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub team_id: Option<Uuid>,
	pub slug: String,
	pub name: String,
	#[serde(default)]
	pub description: Option<String>,
	#[serde(default)]
	pub icon: Option<String>,
	pub base_model_id: Uuid,
	#[serde(default)]
	pub system_prompt: Option<String>,
	#[serde(default)]
	pub sampling: PresetSampling,
	#[serde(default)]
	pub reasoning: PresetReasoning,
	/// Levels users pick between; empty for a preset that always runs on its base model, which then follows the default level.
	#[serde(default)]
	pub levels: Vec<PresetLevel>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub default_level: Option<String>,
	#[serde(default)]
	pub tool_ids: Vec<Uuid>,
	#[serde(default)]
	pub tools_locked: bool,
	#[serde(default)]
	pub starters: Vec<String>,
	#[serde(default = "default_true")]
	pub prompt_visible: bool,
	#[serde(default = "default_true")]
	pub is_enabled: bool,
	/// Whether chat models may start the preset as a subagent; arenas never can.
	#[serde(default)]
	pub subagent: bool,
	/// Set when the preset is created and never changed afterwards.
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub mode: Option<PresetMode>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub arena: Option<PresetArena>,
	/// Knowledge bases the preset searches; `None` keeps the stored ones. Only bases the saving user may search can be added.
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub knowledge_base_ids: Option<Vec<Uuid>>,
}

/// Filter for preset lists by mode; all modes when empty.
#[derive(Debug, Default, Deserialize)]
pub struct PresetListQuery {
	pub mode: Option<PresetMode>,
}

/// Filters for the admin preset list.
#[derive(Debug, Default, Deserialize)]
pub struct AdminPresetQuery {
	pub scope: Option<PresetScope>,
	pub team_id: Option<Uuid>,
	pub mode: Option<PresetMode>,
}

/// Admin change to any preset: a new slug to settle a taken ID, or turning it on or off.
#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AdminUpdatePresetRequest {
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub slug: Option<String>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub is_enabled: Option<bool>,
}

/// Query for checking whether a slug is still free.
#[derive(Debug, Deserialize)]
pub struct PresetSlugQuery {
	pub slug: String,
	pub exclude_id: Option<Uuid>,
}

const fn default_true() -> bool {
	true
}
