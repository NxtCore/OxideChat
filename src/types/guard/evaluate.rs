//! Runs a request's rules and decides what happens; the middleware and the test endpoint share it.

use super::classifier::{Billing, Classifier, Strategy, Verdict};
use super::{GuardAction, GuardCheck, GuardMode, GuardOnError, GuardRule};
use crate::i18n::I18n;
use crate::types::JobState;
use crate::types::flow::MAX_CONTEXT_MESSAGES;
use futures_util::future::join_all;
use crate::types::conversation::message_text;
use omniference::types::{Message, Role};
use serde::Serialize;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use uuid::Uuid;

/// The only kind of check a rule runs so far; events store it.
pub(super) const TRIGGER_TYPE: &str = "classifier";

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
	/// The ID its event is stored under; the check requests carry it so the event can show their cost.
	#[serde(skip)]
	#[cfg_attr(test, ts(skip))]
	pub event_id: Uuid,
}

/// What a rule checks: the new text, and the messages before it as context, oldest first.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GuardPrompt {
	pub text: String,
	pub context: Vec<String>,
}

impl GuardPrompt {
	/// The last `count` context messages as one text.
	#[must_use]
	pub fn context(&self, count: usize) -> String {
		self.context[self.context.len().saturating_sub(count)..].join("\n\n")
	}
}

/// What a web chat request's rules check: the new user message, with the user and assistant messages before it as
/// context. `None` when there is nothing new to check (a tool step) or no text. Gateway requests are checked
/// message by message instead ([`super::evaluate_gateway`]).
#[must_use]
pub fn guard_prompt(messages: &[Message]) -> Option<GuardPrompt> {
	let (last, earlier) = messages.split_last()?;
	if last.role != Role::User {
		return None;
	}
	let prompt = GuardPrompt {
		text: message_text(last),
		context: earlier
			.iter()
			.rev()
			.filter_map(|message| {
				let role = match message.role {
					Role::User => "User",
					Role::Assistant => "Assistant",
					_ => return None,
				};
				let text = message_text(message);
				(!text.trim().is_empty()).then(|| format!("{role}: {text}"))
			})
			.take(usize::from(MAX_CONTEXT_MESSAGES))
			.collect::<Vec<_>>()
			.into_iter()
			.rev()
			.collect(),
	};
	Some(prompt).filter(|prompt| !prompt.text.trim().is_empty())
}

/// Checks `prompt` with every rule in parallel; results are in the order of `rules`.
pub async fn evaluate(state: &JobState, rules: &[GuardRule], prompt: &GuardPrompt, billing: &Billing<'_>) -> Vec<GuardRuleResult> {
	join_all(rules.iter().map(|rule| evaluate_rule(state, rule, prompt, billing))).await
}

/// What the check model answered; an error when the check failed.
pub type CheckOutcome = Result<(Strategy, Verdict), String>;

/// The highest scoring of several answers on one check. A failed answer fails the check, unless another one already
/// reaches `threshold`: that match is acted on whatever the rest would have said.
pub fn strongest<'o>(answers: impl IntoIterator<Item = &'o CheckOutcome>, threshold: f64) -> CheckOutcome {
	let mut best: Option<&(Strategy, Verdict)> = None;
	let mut failed: Option<&String> = None;
	for answer in answers {
		match answer {
			Ok(answer) if best.is_none_or(|best| answer.1.score > best.1.score) => best = Some(answer),
			Ok(_) => {}
			Err(error) => failed = failed.or(Some(error)),
		}
	}
	match (best, failed) {
		(Some(best), _) if best.1.score >= threshold => Ok(best.clone()),
		(_, Some(error)) => Err(error.clone()),
		(best, None) => best.cloned().ok_or_else(|| "the model gave no answer".to_string()),
	}
}

async fn evaluate_rule(state: &JobState, rule: &GuardRule, prompt: &GuardPrompt, billing: &Billing<'_>) -> GuardRuleResult {
	let started = Instant::now();
	let event_id = Uuid::new_v4();
	let billing = &Billing {
		event_id: Some(event_id),
		..*billing
	};
	let Ok(check) = rule.check() else {
		return GuardRuleResult { event_id, ..invalid(rule) };
	};
	let timeout = Duration::from_millis(u64::try_from(check.timeout_ms).unwrap_or(3000));
	let outcome = tokio::time::timeout(timeout, async { Classifier::new(state, *billing, &check).await?.classify(prompt).await })
		.await
		.ok();
	let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
	GuardRuleResult {
		event_id,
		..combine(rule, &check, outcome, latency_ms)
	}
}

/// A rule whose stored flow cannot be read: it counts as failed and blocks, so a broken rule is never silently off.
pub(super) fn invalid(rule: &GuardRule) -> GuardRuleResult {
	GuardRuleResult {
		rule_id: rule.id,
		rule_name: rule.name.clone(),
		mode: rule.mode,
		trigger_type: TRIGGER_TYPE.to_string(),
		matched: false,
		score: None,
		threshold: None,
		label: None,
		reason: None,
		model_id: None,
		strategy: None,
		latency_ms: 0,
		error: Some("the rule's flow is invalid".to_string()),
		action: Some(GuardAction::Block { message: None }),
		event_id: Uuid::nil(),
	}
}

/// One result for a rule from its check's answer; no answer means it timed out.
pub(super) fn combine(rule: &GuardRule, check: &GuardCheck<'_>, outcome: Option<CheckOutcome>, latency_ms: u64) -> GuardRuleResult {
	let (verdict, error) = match outcome {
		Some(Ok(verdict)) => (Some(verdict), None),
		Some(Err(error)) => (None, Some(error)),
		None => (None, Some("the check timed out".to_string())),
	};
	let matched = verdict.as_ref().is_some_and(|(_, verdict)| verdict.score >= check.threshold);
	let action = if matched {
		Some(check.action.clone())
	} else if error.is_some() {
		match check.on_error {
			GuardOnError::Block(ref message) => Some(GuardAction::Block { message: message.clone() }),
			GuardOnError::Reroute(model_id) => Some(GuardAction::Reroute { model_id }),
			GuardOnError::Allow => None,
		}
	} else {
		None
	};
	GuardRuleResult {
		rule_id: rule.id,
		rule_name: rule.name.clone(),
		mode: rule.mode,
		trigger_type: TRIGGER_TYPE.to_string(),
		matched,
		score: verdict.as_ref().map(|(_, verdict)| verdict.score),
		threshold: Some(check.threshold),
		label: verdict.as_ref().and_then(|(_, verdict)| verdict.label.clone()),
		reason: verdict.as_ref().and_then(|(_, verdict)| verdict.reason.clone()),
		model_id: Some(check.model_id),
		strategy: verdict.as_ref().map(|(strategy, _)| *strategy),
		latency_ms,
		error,
		action,
		event_id: Uuid::nil(),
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
	let show_reason = rule.check().is_ok_and(|check| check.show_reason);
	if let Some(reason) = result.reason.as_deref().filter(|_| show_reason) {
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
			trigger_type: TRIGGER_TYPE.to_string(),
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
			event_id: Uuid::nil(),
		}
	}

	pub fn scored(score: f64) -> CheckOutcome {
		Ok((
			Strategy::Decision,
			Verdict {
				score,
				label: None,
				reason: None,
			},
		))
	}

	pub fn combine_for(rule: &GuardRule, outcome: Option<CheckOutcome>) -> GuardRuleResult {
		rule.check().map_or_else(|_| invalid(rule), |check| combine(rule, &check, outcome, 0))
	}
}
