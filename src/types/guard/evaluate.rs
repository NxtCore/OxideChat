//! Runs a request's rules and decides what happens; the middleware and the test endpoint share it.

use super::classifier::{Billing, Strategy, classify};
use super::{GuardAction, GuardMode, GuardOnError, GuardRule, GuardSource, GuardTrigger};
use crate::i18n::I18n;
use crate::types::JobState;
use futures_util::future::join_all;
use omniference::types::{ContentPart, Message, Role};
use serde::Serialize;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use uuid::Uuid;

/// What one rule found.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardRuleResult {
	pub rule_id: Uuid,
	pub rule_name: String,
	pub mode: GuardMode,
	pub trigger_type: String,
	pub matched: bool,
	pub score: Option<f64>,
	pub threshold: Option<f64>,
	pub label: Option<String>,
	pub reason: Option<String>,
	pub model_id: Option<Uuid>,
	pub strategy: Option<Strategy>,
	#[cfg_attr(test, ts(type = "number"))]
	pub latency_ms: u64,
	/// Why the check failed; the rule's `on_error` then decides.
	pub error: Option<String>,
	/// What the rule does with this result: its action on a match, a block when it failed and fails closed.
	pub action: Option<GuardAction>,
}

/// The text a rule checks. Web chat sends only the new user message; gateway clients resend the whole
/// conversation, so all of its system and user text is checked. `None` when there is nothing new to check
/// (a tool step) or no text.
#[must_use]
pub fn prompt_text(messages: &[Message], source: GuardSource) -> Option<String> {
	let text_of = |message: &Message| {
		message
			.parts
			.iter()
			.filter_map(|part| if let ContentPart::Text(text) = part { Some(text.as_str()) } else { None })
			.collect::<Vec<_>>()
			.join("\n")
	};
	let text = match source {
		GuardSource::WebChat => messages.last().filter(|message| message.role == Role::User).map(text_of)?,
		GuardSource::Gateway => {
			if messages.last().is_none_or(|message| message.role != Role::User) {
				return None;
			}
			messages
				.iter()
				.filter(|message| matches!(message.role, Role::User | Role::System | Role::Developer))
				.map(text_of)
				.collect::<Vec<_>>()
				.join("\n\n")
		}
	};
	Some(text).filter(|text| !text.trim().is_empty())
}

/// Checks `prompt` with every rule in parallel; results are in the order of `rules`.
pub async fn evaluate(state: &JobState, rules: &[GuardRule], prompt: &str, billing: &Billing<'_>) -> Vec<GuardRuleResult> {
	join_all(rules.iter().map(|rule| evaluate_rule(state, rule, prompt, billing))).await
}

pub struct TriggerResult {
	trigger_type: &'static str,
	threshold: f64,
	model_id: Uuid,
	outcome: Result<(Strategy, super::classifier::Verdict), String>,
}

async fn evaluate_rule(state: &JobState, rule: &GuardRule, prompt: &str, billing: &Billing<'_>) -> GuardRuleResult {
	let started = Instant::now();
	let checks = join_all(rule.triggers.0.iter().map(|trigger| async move {
		let GuardTrigger::Classifier { model_id, policy, threshold } = trigger;
		TriggerResult {
			trigger_type: trigger.kind(),
			threshold: *threshold,
			model_id: *model_id,
			outcome: classify(state, billing, model_id, policy, prompt).await,
		}
	}));
	let timeout = Duration::from_millis(u64::try_from(rule.timeout_ms).unwrap_or(3000));
	let triggers = tokio::time::timeout(timeout, checks).await.unwrap_or_default();
	let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
	combine(rule, &triggers, latency_ms)
}

/// One result for a rule from its triggers (any match makes the rule match); no triggers means it timed out.
fn combine(rule: &GuardRule, triggers: &[TriggerResult], latency_ms: u64) -> GuardRuleResult {
	let score = |t: &&TriggerResult| t.outcome.as_ref().map_or(-1.0, |(_, verdict)| verdict.score);
	let matched = triggers
		.iter()
		.filter(|t| t.outcome.is_ok() && score(t) >= t.threshold)
		.max_by(|a, b| score(a).total_cmp(&score(b)));
	let best = matched.or_else(|| triggers.iter().filter(|t| t.outcome.is_ok()).max_by(|a, b| score(a).total_cmp(&score(b))));
	let error = match (matched, triggers.iter().find_map(|t| t.outcome.as_ref().err())) {
		(Some(_), _) => None,
		(None, Some(error)) => Some(error.clone()),
		(None, None) if triggers.is_empty() => Some("the check timed out".to_string()),
		(None, None) => None,
	};
	let action = if matched.is_some() {
		Some(rule.action.0.clone())
	} else if error.is_some() && rule.on_error == GuardOnError::Block {
		Some(GuardAction::Block { message: None })
	} else {
		None
	};
	let verdict = best.and_then(|t| t.outcome.as_ref().ok());
	let shown = best.or_else(|| triggers.first());
	GuardRuleResult {
		rule_id: rule.id,
		rule_name: rule.name.clone(),
		mode: rule.mode,
		trigger_type: shown
			.map_or_else(|| rule.triggers.0.first().map_or("classifier", GuardTrigger::kind), |t| t.trigger_type)
			.to_string(),
		matched: matched.is_some(),
		score: verdict.map(|(_, verdict)| verdict.score),
		threshold: shown.map(|t| t.threshold),
		label: verdict.and_then(|(_, verdict)| verdict.label.clone()),
		reason: verdict.and_then(|(_, verdict)| verdict.reason.clone()),
		model_id: shown.map(|t| t.model_id),
		strategy: verdict.map(|(strategy, _)| *strategy),
		latency_ms,
		error,
		action,
	}
}

/// The result whose action wins: the most severe, then the highest priority (earliest in `results`).
/// Monitor rules only count with `include_monitor`, which tests use to show what they would do.
#[must_use]
pub fn decide(results: &[GuardRuleResult], include_monitor: bool) -> Option<usize> {
	results
		.iter()
		.enumerate()
		.filter(|(_, result)| include_monitor || result.mode == GuardMode::Enforce)
		.filter_map(|(index, result)| result.action.as_ref().map(|action| (index, action.severity())))
		.fold(None, |best: Option<(usize, u8)>, (index, severity)| match best {
			Some((_, best_severity)) if best_severity >= severity => best,
			_ => Some((index, severity)),
		})
		.map(|(index, _)| index)
}

/// The message a blocked user sees: the rule's own or the default, with the reason unless the rule hides it.
#[must_use]
pub fn block_message(rule: &GuardRule, result: &GuardRuleResult) -> String {
	let i18n = I18n::get();
	let mut message = match result.action.as_ref() {
		Some(GuardAction::Block { message: Some(message) }) if !message.trim().is_empty() => message.clone(),
		_ => i18n.translate("guard.blocked", &None),
	};
	if let Some(reason) = result.reason.as_deref().filter(|_| rule.show_reason_to_user) {
		let args = HashMap::from([("reason".to_owned(), reason.to_owned())]);
		message.push(' ');
		message.push_str(&i18n.translate("guard.blocked_reason", &Some(args)));
	}
	message
}

#[cfg(test)]
pub mod test_support {
	use super::*;

	pub fn result(mode: GuardMode, action: Option<GuardAction>) -> GuardRuleResult {
		GuardRuleResult {
			rule_id: Uuid::new_v4(),
			rule_name: String::new(),
			mode,
			trigger_type: "classifier".to_string(),
			matched: action.is_some(),
			score: None,
			threshold: None,
			label: None,
			reason: None,
			model_id: None,
			strategy: None,
			latency_ms: 0,
			error: None,
			action,
		}
	}

	pub fn trigger(threshold: f64, outcome: Result<f64, &str>) -> TriggerResult {
		TriggerResult {
			trigger_type: "classifier",
			threshold,
			model_id: Uuid::nil(),
			outcome: outcome
				.map(|score| {
					(
						Strategy::Decision,
						super::super::classifier::Verdict {
							score,
							label: None,
							reason: None,
						},
					)
				})
				.map_err(str::to_string),
		}
	}

	pub fn combine_for(rule: &GuardRule, triggers: &[TriggerResult]) -> GuardRuleResult {
		combine(rule, triggers, 0)
	}
}
