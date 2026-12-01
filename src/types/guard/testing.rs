//! The test endpoint: the same evaluation as live requests, billed to the admin, without acting on the result.

use super::{
	GuardBilling, GuardError, GuardRule, GuardRuleInput, GuardRuleResult, GuardSource, GuardStage, GuardSubject, block_message, decide, evaluate, evaluate_gateway,
	guard_prompt,
};
use crate::types::JobState;
use crate::types::conversation::message_texts;
use omniference::types::{ContentPart, Message, Role};
use serde::{Deserialize, Serialize};
use std::time::Instant;
use uuid::Uuid;

/// How many check requests an admin's tests may send per minute; a test sends one per rule and trigger.
const TEST_CHECKS_PER_MINUTE: i64 = 60;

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

impl GuardTestRequest {
	fn messages(&self) -> Vec<Message> {
		let text = |role, content: &str| Message {
			role,
			parts: vec![ContentPart::Text(content.to_string())],
			name: None,
		};
		let system = self
			.system_prompt
			.as_deref()
			.filter(|prompt| !prompt.trim().is_empty())
			.map(|prompt| text(Role::System, prompt));
		system
			.into_iter()
			.chain(self.messages.iter().map(|message| {
				let role = match message.role {
					GuardTestRole::User => Role::User,
					GuardTestRole::Assistant => Role::Assistant,
				};
				text(role, &message.content)
			}))
			.collect()
	}

	async fn rules(&self, state: &JobState) -> Result<Vec<GuardRule>, GuardError> {
		Ok(match &self.rules {
			GuardTestRules::All => match &self.subject {
				Some(subject) => GuardRule::active_for(&state.db, subject, self.source, GuardStage::Input).await?,
				None => GuardRule::list(&state.db)
					.await?
					.into_iter()
					.filter(|rule| rule.enabled && rule.applies_to.contains(&self.source))
					.collect(),
			},
			GuardTestRules::Ids(ids) => GuardRule::find_many(&state.db, ids).await?,
			GuardTestRules::Draft(input) => {
				input.validate(&state.db).await?;
				vec![input.as_ref().clone().into_draft()]
			}
		})
	}

	/// Runs the chosen rules on the conversation, billed to `admin_id` as `guard_test`.
	///
	/// # Errors
	///
	/// When a draft is invalid, the rules cannot be loaded or the admin sent too many checks in the last minute.
	pub async fn run(&self, state: &JobState, admin_id: &Uuid) -> Result<GuardTestResponse, GuardError> {
		check_rate(&state.db, admin_id).await?;
		let rules = self.rules(state).await?;
		let billed = GuardSubject {
			user_id: Some(*admin_id),
			..GuardSubject::default()
		};
		let billing = GuardBilling {
			subject: &billed,
			request_type: "guard_test",
			event_id: None,
		};
		let messages = self.messages();
		let started = Instant::now();
		let results = match self.source {
			GuardSource::WebChat => match guard_prompt(&messages) {
				Some(prompt) if !rules.is_empty() => evaluate(state, &rules, &prompt, &billing).await,
				_ => Vec::new(),
			},
			GuardSource::Gateway => {
				let units = message_texts(&messages);
				evaluate_gateway(state, &rules, &units, &billing, None).await.into_iter().flatten().collect()
			}
		};
		let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
		let winner = decide(&results, self.include_monitor);
		let outcome = GuardTestOutcome {
			action: winner.and_then(|index| results[index].action.as_ref()).map(|action| action.kind().to_string()),
			rule_id: winner.map(|index| rules[index].id),
			rule_name: winner.map(|index| rules[index].name.clone()),
			message: winner
				.filter(|index| matches!(results[*index].action, Some(super::GuardAction::Block { .. })))
				.map(|index| block_message(&rules[index], &results[index])),
		};
		Ok(GuardTestResponse { outcome, results, latency_ms })
	}
}

/// Refuses a test while the admin's checks of the last minute reach [`TEST_CHECKS_PER_MINUTE`], counted from their recorded usage.
async fn check_rate(pool: &sqlx::PgPool, admin_id: &Uuid) -> Result<(), GuardError> {
	let recent: i64 =
		sqlx::query_scalar("SELECT COUNT(*) FROM usage_events WHERE user_id = $1 AND request_type = 'guard_test' AND created_at > NOW() - INTERVAL '1 minute'")
			.bind(admin_id)
			.fetch_one(pool)
			.await?;
	if recent >= TEST_CHECKS_PER_MINUTE {
		return Err(GuardError::RateLimited);
	}
	Ok(())
}
