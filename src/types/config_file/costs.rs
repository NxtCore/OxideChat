use crate::types::models::PriceSheet;
use crate::types::{BUDGET_INTERVALS, BUDGET_KINDS, BUDGET_ON_EXCEED, BUDGET_RESET_STRATEGIES};
use rust_decimal::Decimal;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

pub(super) const REASONING_EFFORTS: [&str; 6] = ["none", "minimal", "low", "medium", "high", "xhigh"];

const fn yes() -> bool {
	true
}

fn pooled() -> String {
	"pooled".to_owned()
}

fn monthly() -> String {
	"monthly".to_owned()
}

fn calendar() -> String {
	"calendar".to_owned()
}

fn block() -> String {
	"block".to_owned()
}

/// A spending limit. Users are given one in the settings pages.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct BudgetSection {
	/// The key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub name: Option<String>,
	#[serde(default)]
	#[schemars(with = "String")]
	pub description: Option<String>,
	/// USD that may be spent per interval.
	#[schemars(required, with = "f64", range(min = 0.0001, max = 99_999_999))]
	pub amount: Option<Decimal>,
	/// `pooled`: all members of a team share the amount. `per_user`: every member has the amount.
	#[serde(default = "pooled")]
	#[schemars(extend("enum" = BUDGET_KINDS))]
	pub kind: String,
	/// How often the amount is available again; `total` never resets.
	#[serde(default = "monthly")]
	#[schemars(extend("enum" = BUDGET_INTERVALS))]
	pub interval: String,
	/// `calendar`: at the start of a day, week or month. `anchored`: counted from the assignment. `rolling`: spending
	/// counts for the length of the interval.
	#[serde(default = "calendar")]
	#[schemars(extend("enum" = BUDGET_RESET_STRATEGIES))]
	pub reset_strategy: String,
	/// What happens to requests beyond the amount.
	#[serde(default = "block")]
	#[schemars(extend("enum" = BUDGET_ON_EXCEED))]
	pub on_exceed: String,
	#[serde(default = "yes")]
	pub enabled: bool,
	/// The teams it applies to. A team has at most one budget of each kind.
	#[serde(default)]
	pub teams: Vec<String>,
}

/// What the file sets of a model. What is left out stays under the control of the settings pages.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ModelSection {
	#[serde(skip_serializing_if = "Option::is_none")]
	#[schemars(with = "bool")]
	pub enabled: Option<bool>,
	/// Name shown to users.
	#[serde(skip_serializing_if = "Option::is_none")]
	#[schemars(with = "String", length(min = 1, max = 100))]
	pub name: Option<String>,
	/// Description shown to users, as Markdown; an empty text shows none.
	#[serde(skip_serializing_if = "Option::is_none")]
	#[schemars(with = "String")]
	pub description: Option<String>,
	/// Instructions for every chat with the model; an empty text gives none.
	#[serde(skip_serializing_if = "Option::is_none")]
	#[schemars(with = "String")]
	pub system_prompt: Option<String>,
	/// Defaults of requests that do not choose their own; the provider decides about those left out.
	#[serde(skip_serializing_if = "Option::is_none")]
	#[schemars(with = "ModelParameters")]
	pub parameters: Option<ModelParameters>,
	/// USD per million tokens, in place of the known price. What is left out keeps the known price, `{}` all of it.
	#[serde(skip_serializing_if = "Option::is_none")]
	#[schemars(with = "PriceSheet")]
	pub price: Option<PriceSheet>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ModelParameters {
	#[schemars(with = "f64", range(min = 0, max = 2))]
	pub temperature: Option<f64>,
	#[schemars(with = "u32", range(min = 1))]
	pub max_tokens: Option<u32>,
	#[schemars(with = "f64", range(min = 0, max = 1))]
	pub top_p: Option<f64>,
	#[schemars(with = "u32", range(min = 1))]
	pub top_k: Option<u32>,
	#[schemars(with = "f64", range(min = -2, max = 2))]
	pub frequency_penalty: Option<f64>,
	#[schemars(with = "f64", range(min = -2, max = 2))]
	pub presence_penalty: Option<f64>,
	#[schemars(with = "i64")]
	pub seed: Option<i64>,
	/// Texts that end the answer.
	#[schemars(with = "Vec<String>", inner(length(min = 1)))]
	pub stop: Option<Vec<String>>,
	#[schemars(with = "bool")]
	pub logprobs: Option<bool>,
	#[schemars(with = "u32", range(min = 0, max = 20))]
	pub top_logprobs: Option<u32>,
	#[schemars(with = "bool")]
	pub parallel_tool_calls: Option<bool>,
	/// How long the model thinks, for models with levels.
	#[schemars(with = "String", extend("enum" = REASONING_EFFORTS))]
	pub reasoning_effort: Option<String>,
	/// Tokens the model may think with, for models with a token budget.
	#[schemars(with = "u32")]
	pub reasoning_budget_tokens: Option<u32>,
}

/// A part of a model that the file can set and the settings pages then cannot change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ModelField {
	Enabled,
	Name,
	Description,
	SystemPrompt,
	Parameters,
	Price,
}

impl ModelSection {
	/// The parts the file sets.
	pub fn fields(&self) -> impl Iterator<Item = ModelField> {
		let fields = [
			(ModelField::Enabled, self.enabled.is_some()),
			(ModelField::Name, self.name.is_some()),
			(ModelField::Description, self.description.is_some()),
			(ModelField::SystemPrompt, self.system_prompt.is_some()),
			(ModelField::Parameters, self.parameters.is_some()),
			(ModelField::Price, self.price.is_some()),
		];
		fields.into_iter().filter(|(_, is_set)| *is_set).map(|(field, _)| field)
	}
}
