//! What the guard routes return: events, rule lists with stats and test results.

use super::{GuardMode, GuardRule, GuardRuleResult};
use crate::types::AssignmentTarget;
use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

/// What a rule did over the last days: shown on its card.
#[derive(Debug, Clone, Default, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardRuleStats {
	#[cfg_attr(test, ts(type = "number"))]
	pub checks: i64,
	#[cfg_attr(test, ts(type = "number"))]
	pub matches: i64,
	#[cfg_attr(test, ts(type = "number"))]
	pub errors: i64,
	/// USD spent on its checks.
	pub cost: f64,
}

/// A rule on its own page.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardRuleResponse {
	#[serde(flatten)]
	#[cfg_attr(test, ts(flatten))]
	pub rule: GuardRule,
	/// Whether the configuration file sets it, so it cannot be changed here.
	pub managed_by_config_file: bool,
}

/// A rule in the list, with what it did over the last 7 days.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardRuleListItem {
	#[serde(flatten)]
	#[cfg_attr(test, ts(flatten))]
	pub rule: GuardRule,
	pub stats: GuardRuleStats,
	/// Who the rule applies to.
	pub targets: Vec<AssignmentTarget>,
	/// Whether the configuration file sets it, so it cannot be changed here.
	pub managed_by_config_file: bool,
}

/// One rule checked on one request, as the events table shows it; never the prompt.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardEvent {
	pub id: Uuid,
	pub created_at: DateTime<Utc>,
	pub rule_id: Option<Uuid>,
	pub rule_name: Option<String>,
	pub rule_version: i32,
	pub trigger_type: String,
	pub score: Option<f64>,
	pub label: Option<String>,
	pub reason: Option<String>,
	/// `block`, `log_only` or `none`.
	pub action: String,
	pub matched: bool,
	pub mode: GuardMode,
	pub stage: String,
	pub request_id: Option<Uuid>,
	pub chat_id: Option<Uuid>,
	pub user_id: Option<Uuid>,
	pub user_label: Option<String>,
	pub team_id: Option<Uuid>,
	pub team_name: Option<String>,
	pub api_key_id: Option<Uuid>,
	pub api_key_name: Option<String>,
	pub model_name: Option<String>,
	pub latency_ms: i32,
	pub error: Option<String>,
	/// USD spent on the check; none until its usage is recorded.
	pub cost: Option<f64>,
}

/// What would happen to the request.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardTestOutcome {
	/// `block` or `log_only`; none when the request would pass unnoticed.
	pub action: Option<String>,
	pub rule_id: Option<Uuid>,
	pub rule_name: Option<String>,
	/// The message the user would see when blocked.
	pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardTestResponse {
	pub outcome: GuardTestOutcome,
	pub results: Vec<GuardRuleResult>,
	/// The delay the user would notice: the slowest rule, as rules run in parallel.
	#[cfg_attr(test, ts(type = "number"))]
	pub latency_ms: u64,
}
