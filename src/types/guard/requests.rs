//! What the guard routes accept: rule bodies, event filters and test requests.

use super::{GuardCheck, GuardError, GuardMode, GuardRule, GuardSource, GuardStage, GuardSubject};
use crate::types::flow::FlowGraph;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use sqlx::types::Json;
use uuid::Uuid;

const fn yes() -> bool {
	true
}
const fn monitor() -> GuardMode {
	GuardMode::Monitor
}
fn all_sources() -> Vec<GuardSource> {
	vec![GuardSource::WebChat, GuardSource::Gateway]
}

/// The editable part of a rule: the body of a create or update, and an unsaved draft to test.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardRuleInput {
	pub name: String,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub description: Option<String>,
	#[serde(default = "yes")]
	pub enabled: bool,
	/// New rules only observe until an admin switches them to enforce.
	#[serde(default = "monitor")]
	pub mode: GuardMode,
	#[serde(default)]
	pub priority: i32,
	/// The check and what follows each of its outcomes, within [`GUARD_FLOW_LIMITS`].
	pub flow: FlowGraph,
	#[serde(default = "all_sources")]
	pub applies_to: Vec<GuardSource>,
	/// The version the change was made on; an update is refused once the rule changed since.
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub version: Option<i32>,
}

impl GuardRuleInput {
	/// Checks everything that needs no database; the check model is checked by [`GuardRuleInput::validate`].
	///
	/// # Errors
	///
	/// Returns the first problem found.
	pub fn validate_shape(&self) -> Result<GuardCheck<'_>, GuardError> {
		if self.name.trim().is_empty() {
			return Err(GuardError::InvalidName);
		}
		if self.applies_to.is_empty() {
			return Err(GuardError::InvalidSource);
		}
		Ok(GuardCheck::of(&self.flow)?)
	}

	/// Checks the rule and, while it is enabled, that its check model and reroute targets can be used, so a rule whose
	/// model went away can still be turned off.
	///
	/// # Errors
	///
	/// Returns the first problem found.
	pub async fn validate(&self, pool: &PgPool) -> Result<(), GuardError> {
		let check = self.validate_shape()?;
		if !self.enabled {
			return Ok(());
		}
		super::classifier::strategy_for(pool, &check.model_id).await?;
		for model_id in check.reroute_targets() {
			super::reroute::check_target(pool, &model_id).await?;
		}
		Ok(())
	}

	/// The rule this draft would be once saved, for testing it unsaved.
	#[must_use]
	pub fn into_draft(self) -> GuardRule {
		let now = Utc::now();
		GuardRule {
			id: Uuid::nil(),
			name: self.name,
			description: self.description,
			enabled: self.enabled,
			mode: self.mode,
			priority: self.priority,
			flow: Json(self.flow),
			applies_to: self.applies_to,
			stage: GuardStage::Input,
			version: 0,
			created_at: now,
			updated_at: now,
		}
	}
}

/// Filters of `GET /api/v1/admin/guard/events`; `before` and `before_id` are the last event of the previous page.
#[derive(Debug, Default, Deserialize)]
pub struct GuardEventQuery {
	pub rule_id: Option<Uuid>,
	pub matched: Option<bool>,
	pub mode: Option<GuardMode>,
	pub action: Option<String>,
	pub before: Option<DateTime<Utc>>,
	pub before_id: Option<Uuid>,
	pub limit: Option<i64>,
}

/// A message of the simulated conversation.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardTestMessage {
	pub role: GuardTestRole,
	pub content: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum GuardTestRole {
	User,
	Assistant,
}

/// Which rules a test runs.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum GuardTestRules {
	/// The enabled rules that apply to the simulated subject and source, or every enabled rule without a subject.
	All,
	Ids(Vec<Uuid>),
	/// An unsaved rule from the editor.
	Draft(Box<GuardRuleInput>),
}

/// Body of `POST /api/v1/admin/guard/test`.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardTestRequest {
	/// The conversation; the last message is the one being sent.
	pub messages: Vec<GuardTestMessage>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub system_prompt: Option<String>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub subject: Option<GuardSubject>,
	pub source: GuardSource,
	pub rules: GuardTestRules,
	/// Whether monitor rules count for the outcome, to show what they would do once enforced.
	#[serde(default)]
	pub include_monitor: bool,
}
