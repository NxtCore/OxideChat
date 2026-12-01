//! Stores what each rule found on a request: scores, labels and a short reason, never the prompt.

use super::{GuardRule, GuardRuleResult, GuardStage, GuardSubject};
use crate::types::rag::KNOWLEDGE_CHAT_METADATA_KEY;
use crate::types::REQUEST_ID_METADATA_KEY;
use sqlx::{PgPool, Postgres, QueryBuilder};
use std::collections::BTreeMap;
use uuid::Uuid;

pub(super) const REASON_MAX_CHARS: usize = 300;

/// The first `max` characters of `text`.
#[must_use]
pub fn clip(text: &str, max: usize) -> String {
	text.chars().take(max).collect()
}

/// Writes one event per rule result; `results` are in the order of `rules`.
///
/// # Errors
///
/// Returns the database error when the rows cannot be stored.
pub async fn record(
	pool: &PgPool,
	rules: &[GuardRule],
	results: &[GuardRuleResult],
	subject: &GuardSubject,
	metadata: &BTreeMap<String, String>,
) -> Result<(), sqlx::Error> {
	if results.is_empty() {
		return Ok(());
	}
	let uuid = |key: &str| metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
	let (request_id, chat_id, model_id) = (uuid(REQUEST_ID_METADATA_KEY), uuid(KNOWLEDGE_CHAT_METADATA_KEY), uuid("oxide_model_id"));
	let mut query: QueryBuilder<Postgres> = QueryBuilder::new(
		"INSERT INTO guard_events (id, request_id, chat_id, user_id, team_id, api_key_id, rule_id, rule_version, trigger_type, score, label, reason, action, matched, mode, stage, original_model_id, classifier_model_id, latency_ms, error) ",
	);
	query.push_values(rules.iter().zip(results), |mut row, (rule, result)| {
		row.push_bind(result.event_id)
			.push_bind(request_id)
			.push_bind(chat_id)
			.push_bind(subject.user_id)
			.push_bind(subject.team_id)
			.push_bind(subject.api_key_id)
			.push_bind(rule.id)
			.push_bind(rule.version)
			.push_bind(result.trigger_type.clone())
			.push_bind(result.score)
			.push_bind(result.label.clone())
			.push_bind(result.reason.as_deref().map(|reason| clip(reason, REASON_MAX_CHARS)))
			.push_bind(result.action.as_ref().map_or("none", super::GuardAction::kind))
			.push_bind(result.matched)
			.push_bind(rule.mode)
			.push_bind(GuardStage::Input.as_str())
			.push_bind(model_id)
			.push_bind(result.model_id)
			.push_bind(i32::try_from(result.latency_ms).unwrap_or(i32::MAX))
			.push_bind(result.error.as_deref().map(|error| clip(error, REASON_MAX_CHARS)));
	});
	query.build().execute(pool).await?;
	Ok(())
}
