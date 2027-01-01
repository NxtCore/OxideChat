use super::costs::{ModelParameters, REASONING_EFFORTS};
use crate::types::tools::BuiltinTool;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// The built-in tools by their key in the `tools` section.
pub const BUILTIN_TOOLS: [(&str, BuiltinTool); 4] = [
	("web_search", BuiltinTool::WebSearch),
	("image_generation", BuiltinTool::ImageGeneration),
	("subagents", BuiltinTool::Agents),
	("knowledge_search", BuiltinTool::Knowledge),
];

/// Stands for all tools of an MCP server.
pub const ALL_TOOLS: &str = "*";

const fn yes() -> bool {
	true
}

/// A model with instructions, parameters and tools that users pick like a model.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PresetSection {
	/// ID of the preset, which the API uses as `presets/<slug>`; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 64))]
	pub slug: Option<String>,
	/// Name shown to users; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 100))]
	pub name: Option<String>,
	/// What the preset is for.
	#[serde(default)]
	#[schemars(with = "String", length(max = 2000))]
	pub description: Option<String>,
	/// Address of an image.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 500))]
	pub icon: Option<String>,
	#[serde(default = "yes")]
	pub enabled: bool,
	/// The teams that can use the preset; everyone when left out.
	#[serde(default)]
	#[schemars(with = "Vec<String>", length(min = 1))]
	pub teams: Option<Vec<String>>,
	/// The model it runs on, as `<provider>/<model>`. A preset with `levels` takes theirs.
	#[serde(default)]
	#[schemars(with = "String")]
	pub model: Option<String>,
	/// Levels users pick between, each with its own model.
	#[serde(default)]
	#[schemars(with = "Vec<PresetLevelSection>", length(min = 2, max = 5))]
	pub levels: Option<Vec<PresetLevelSection>>,
	/// Key of the level used when none is chosen; the first one when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub default_level: Option<String>,
	/// Instructions for the model.
	#[serde(default)]
	#[schemars(with = "String", length(max = 50_000))]
	pub system_prompt: Option<String>,
	/// Whether users can read the instructions.
	#[serde(default = "yes")]
	pub prompt_visible: bool,
	/// Defaults of requests that do not choose their own; those left out come from the model.
	#[serde(default)]
	pub parameters: ModelParameters,
	/// The tools that are on: a key of the `tools` section or its `http` part, or `<server>/<tool>` for a tool of an MCP
	/// server and `<server>/*` for all of them.
	#[serde(default)]
	#[schemars(length(max = 64))]
	pub tools: Vec<String>,
	/// The knowledge bases it searches, for which it needs the tool `knowledge_search`. Users only find what they may use.
	#[serde(default)]
	#[schemars(length(max = 50))]
	pub knowledge: Vec<String>,
	/// Whether users can neither add nor remove tools.
	#[serde(default)]
	pub tools_locked: bool,
	/// Suggestions for the first message.
	#[serde(default)]
	#[schemars(length(max = 4), inner(length(min = 1, max = 300)))]
	pub starters: Vec<String>,
	/// Whether chat models may hand tasks to the preset; `description` tells them what it is for.
	#[serde(default)]
	pub subagent: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PresetLevelSection {
	/// ID of the level, which the API uses as `presets/<slug>:<key>`. `low`, `medium`, `high` and `max` have translated names.
	#[schemars(length(min = 1, max = 32))]
	pub key: String,
	/// Name shown to users.
	#[serde(default)]
	#[schemars(with = "String", length(max = 40))]
	pub label: Option<String>,
	/// Short hint shown with the level.
	#[serde(default)]
	#[schemars(with = "String", length(max = 100))]
	pub hint: Option<String>,
	/// The model, as `<provider>/<model>`.
	pub model: String,
	/// How long the model thinks, for models with levels.
	#[serde(default)]
	#[schemars(with = "String", extend("enum" = REASONING_EFFORTS))]
	pub reasoning_effort: Option<String>,
	/// Tokens the model may think with, for models with a token budget.
	#[serde(default)]
	#[schemars(with = "u32", range(min = 1))]
	pub reasoning_budget_tokens: Option<u32>,
}

/// A blind test: several models answer at the same time and the user picks the best answer.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ArenaSection {
	/// ID of the arena, which it shares with the presets as `presets/<slug>`; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 64))]
	pub slug: Option<String>,
	/// Name shown to users; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 100))]
	pub name: Option<String>,
	/// What the arena is for.
	#[serde(default)]
	#[schemars(with = "String", length(max = 2000))]
	pub description: Option<String>,
	/// Address of an image.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 500))]
	pub icon: Option<String>,
	#[serde(default = "yes")]
	pub enabled: bool,
	/// The teams that can use the arena; everyone when left out.
	#[serde(default)]
	#[schemars(with = "Vec<String>", length(min = 1))]
	pub teams: Option<Vec<String>>,
	/// The models that compete, each as `<provider>/<model>`.
	#[schemars(length(min = 2, max = 5))]
	pub models: Vec<String>,
	/// Whether answers appear while they are written; otherwise together, once every model has finished.
	#[serde(default = "yes")]
	pub stream_responses: bool,
	/// Whether the thoughts of the models are shown.
	#[serde(default)]
	pub show_reasoning: bool,
	/// Instructions for the models.
	#[serde(default)]
	#[schemars(with = "String", length(max = 50_000))]
	pub system_prompt: Option<String>,
	/// Whether users can read the instructions.
	#[serde(default = "yes")]
	pub prompt_visible: bool,
	/// Defaults of the requests; those left out come from the models.
	#[serde(default)]
	pub parameters: ModelParameters,
}

/// The models, tools and knowledge bases of a preset or arena by their names, which may only exist after a sync.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WantedPreset {
	/// Only without levels.
	pub model: Option<String>,
	/// By the key of their level.
	pub levels: BTreeMap<String, String>,
	pub tools: Vec<String>,
	#[serde(default)]
	pub knowledge: Vec<String>,
}
