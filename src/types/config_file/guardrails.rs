use crate::types::GuardSource;
use crate::types::flow::MAX_CONTEXT_MESSAGES;
use crate::types::guard::{GuardMode, MAX_GUARD_RETENTION_DAYS, MIN_GUARD_RETENTION_DAYS};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

const fn yes() -> bool {
	true
}

const fn monitor() -> GuardMode {
	GuardMode::Monitor
}

fn all_sources() -> Vec<GuardSource> {
	vec![GuardSource::WebChat, GuardSource::Gateway]
}

const fn threshold() -> f64 {
	0.6
}

const fn timeout_ms() -> i32 {
	3000
}

const fn context_messages() -> u8 {
	3
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct GuardrailSettingsSection {
	/// Days until an event of a guardrail is deleted.
	#[schemars(with = "u16", range(min = MIN_GUARD_RETENTION_DAYS, max = MAX_GUARD_RETENTION_DAYS))]
	pub event_retention_days: Option<u16>,
}

/// Lets a model check prompts before they are answered, and says what happens with those that match.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct GuardrailSection {
	/// Name shown to administrators; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 100))]
	pub name: Option<String>,
	#[serde(default)]
	#[schemars(with = "String", length(max = 2000))]
	pub description: Option<String>,
	#[serde(default = "yes")]
	pub enabled: bool,
	/// `monitor` only records what matches, `enforce` acts on it.
	#[serde(default = "monitor")]
	pub mode: GuardMode,
	/// The highest one counts when several guardrails match with an equal action.
	#[serde(default)]
	pub priority: i32,
	/// Where prompts are checked.
	#[serde(default = "all_sources")]
	#[schemars(length(min = 1))]
	pub sources: Vec<GuardSource>,
	#[schemars(required, with = "GuardrailCheck")]
	pub check: Option<GuardrailCheck>,
	/// What happens with a prompt that matches; it is blocked when left out.
	#[serde(default)]
	pub on_match: OnMatch,
	/// What happens when the check fails or takes too long; the prompt is blocked when left out.
	#[serde(default)]
	pub on_error: OnError,
	/// Who and what is checked: one match is enough. Everyone when left out.
	#[serde(default)]
	#[schemars(with = "GuardrailTargets")]
	pub applies_to: Option<GuardrailTargets>,
}

/// What the model looks for.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct GuardrailCheck {
	/// The chat or decision model that checks, as `<provider>/<model>`.
	pub model: String,
	/// What it looks for, in your words.
	#[schemars(length(min = 1))]
	pub policy: String,
	/// Examples of prompts that match.
	#[serde(default)]
	#[schemars(inner(length(min = 1)))]
	pub matches: Vec<String>,
	/// Examples of prompts that do not match.
	#[serde(default)]
	#[schemars(inner(length(min = 1)))]
	pub ignores: Vec<String>,
	/// Kinds of matches the model tells apart.
	#[serde(default)]
	#[schemars(inner(length(min = 1)))]
	pub categories: Vec<String>,
	/// The score from 0 to 1 a match needs; the lower, the more matches.
	#[serde(default = "threshold")]
	#[schemars(range(min = 0.0, max = 1.0))]
	pub threshold: f64,
	#[serde(default = "timeout_ms")]
	#[schemars(range(min = 100, max = 30_000))]
	pub timeout_ms: i32,
	/// How many earlier messages the model reads to understand the prompt.
	#[serde(default = "context_messages")]
	#[schemars(range(min = 0, max = MAX_CONTEXT_MESSAGES))]
	pub context_messages: u8,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MatchAction {
	#[default]
	Block,
	Log,
	Reroute,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct OnMatch {
	/// `block` refuses the prompt, `log` only records the match and `reroute` lets another model answer.
	pub action: MatchAction,
	/// Shown to the user instead of the usual text; only for `block`.
	#[schemars(with = "String", length(min = 1))]
	pub message: Option<String>,
	/// Whether the user reads why the prompt was blocked; only for `block`.
	pub show_reason: bool,
	/// The model that answers, as `<provider>/<model>`; only for `reroute`.
	#[schemars(with = "String")]
	pub model: Option<String>,
}

impl Default for OnMatch {
	fn default() -> Self {
		Self {
			action: MatchAction::default(),
			message: None,
			show_reason: true,
			model: None,
		}
	}
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ErrorAction {
	#[default]
	Block,
	Allow,
	Reroute,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct OnError {
	/// `block` refuses the prompt, `allow` answers it as if it did not match and `reroute` lets another model answer.
	pub action: ErrorAction,
	/// Shown to the user instead of the usual text; only for `block`.
	#[schemars(with = "String", length(min = 1))]
	pub message: Option<String>,
	/// The model that answers, as `<provider>/<model>`; only for `reroute`.
	#[schemars(with = "String")]
	pub model: Option<String>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct GuardrailTargets {
	#[schemars(length(min = 1))]
	pub teams: Vec<String>,
	/// As `<provider>/<model>`.
	#[schemars(length(min = 1))]
	pub models: Vec<String>,
	#[schemars(length(min = 1))]
	pub presets: Vec<String>,
}

/// The models of a guardrail and what it applies to by their names, which may only exist later.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WantedGuardrail {
	pub check: String,
	pub on_match: Option<String>,
	pub on_error: Option<String>,
	pub targets: WantedTargets,
}

/// What a guardrail or notice applies to, by the names the file gives it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WantedTargets {
	pub teams: Vec<String>,
	pub providers: Vec<String>,
	pub models: Vec<String>,
	pub presets: Vec<String>,
}
