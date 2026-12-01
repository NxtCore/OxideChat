//! Stores what each rule found on a request: scores, labels and a short reason, never the prompt.

use super::{GuardMode, GuardRule, GuardRuleResult, GuardStage, GuardSubject};
use crate::types::rag::KNOWLEDGE_CHAT_METADATA_KEY;
use crate::types::{AssignmentTarget, Page, REQUEST_ID_METADATA_KEY};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, QueryBuilder};
use std::collections::{BTreeMap, HashMap};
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

const STATS_DAYS: i64 = 7;
const EVENT_PAGE_DEFAULT: i64 = 50;
const EVENT_PAGE_MAX: i64 = 200;

/// What a rule did over the last days: shown on its card.
#[derive(Debug, Clone, Default, Serialize, sqlx::FromRow)]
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
}

#[derive(sqlx::FromRow)]
struct StatsRow {
	rule_id: Uuid,
	#[sqlx(flatten)]
	stats: GuardRuleStats,
}

impl GuardRule {
	/// Every rule, highest priority first, with its targets and its checks, matches, errors and cost of the last 7 days.
	///
	/// # Errors
	///
	/// Returns the database error when a query fails.
	pub async fn list_with_stats(pool: &PgPool) -> Result<Vec<GuardRuleListItem>, sqlx::Error> {
		let rules = Self::list(pool).await?;
		let rows: Vec<StatsRow> = sqlx::query_as(
			r#"
			SELECT e.rule_id AS rule_id,
			       COUNT(*)::bigint AS checks,
			       (COUNT(*) FILTER (WHERE e.matched))::bigint AS matches,
			       (COUNT(*) FILTER (WHERE e.error IS NOT NULL))::bigint AS errors,
			       COALESCE(SUM(c.cost), 0)::float8 AS cost
			FROM guard_events e
			LEFT JOIN (
			  SELECT guard_event_id, SUM(cost_total) AS cost FROM usage_events
			  WHERE guard_event_id IS NOT NULL AND created_at >= $1 GROUP BY guard_event_id
			) c ON c.guard_event_id = e.id
			WHERE e.created_at >= $1 AND e.rule_id IS NOT NULL
			GROUP BY e.rule_id
			"#,
		)
		.bind(Utc::now() - Duration::days(STATS_DAYS))
		.fetch_all(pool)
		.await?;
		let mut stats: HashMap<Uuid, GuardRuleStats> = rows.into_iter().map(|row| (row.rule_id, row.stats)).collect();
		let ids: Vec<Uuid> = rules.iter().map(|rule| rule.id).collect();
		let mut targets = Self::targets_of(pool, &ids).await?;
		Ok(rules
			.into_iter()
			.map(|rule| GuardRuleListItem {
				stats: stats.remove(&rule.id).unwrap_or_default(),
				targets: targets.remove(&rule.id).unwrap_or_default(),
				rule,
			})
			.collect())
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

/// One rule checked on one request, as the events table shows it; never the prompt.
#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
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

impl GuardEvent {
	/// Deletes events older than `retention_days`.
	///
	/// # Errors
	///
	/// Returns the database error when the delete fails.
	pub async fn prune(pool: &PgPool, retention_days: u16) -> Result<u64, sqlx::Error> {
		Ok(sqlx::query("DELETE FROM guard_events WHERE created_at < NOW() - make_interval(days => $1)")
			.bind(i32::from(retention_days))
			.execute(pool)
			.await?
			.rows_affected())
	}

	/// Whether an enforced rule took `action` (`block`, `reroute`) on the request with this ID.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn enforced(pool: &PgPool, request_id: &Uuid, action: &str) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM guard_events WHERE request_id = $1 AND action = $2 AND mode = 'enforce')")
			.bind(request_id)
			.bind(action)
			.fetch_one(pool)
			.await
	}

	/// The newest events matching `query`, one page at a time.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn list(pool: &PgPool, query: &GuardEventQuery) -> Result<Page<Self>, sqlx::Error> {
		let limit = query.limit.unwrap_or(EVENT_PAGE_DEFAULT).clamp(1, EVENT_PAGE_MAX);
		let mut items: Vec<Self> = sqlx::query_as(
			r#"
			SELECT e.id, e.created_at, e.rule_id, r.name AS rule_name, e.rule_version, e.trigger_type, e.score, e.label, e.reason,
			       e.action, e.matched, e.mode, e.stage, e.request_id, e.chat_id,
			       e.user_id, COALESCE(u.username, u.email) AS user_label, e.team_id, t.name AS team_name,
			       e.api_key_id, k.name AS api_key_name, m.display_name AS model_name, e.latency_ms, e.error,
			       (SELECT SUM(ue.cost_total)::float8 FROM usage_events ue WHERE ue.guard_event_id = e.id) AS cost
			FROM guard_events e
			LEFT JOIN guard_rules r ON r.id = e.rule_id
			LEFT JOIN users u ON u.id = e.user_id
			LEFT JOIN teams t ON t.id = e.team_id
			LEFT JOIN gateway_api_keys k ON k.id = e.api_key_id
			LEFT JOIN models m ON m.id = e.classifier_model_id
			WHERE ($1::uuid IS NULL OR e.rule_id = $1)
			  AND ($2::bool IS NULL OR e.matched = $2)
			  AND ($3::text IS NULL OR e.mode = $3)
			  AND ($4::text IS NULL OR e.action = $4)
			  AND ($5::timestamptz IS NULL OR (e.created_at, e.id) < ($5, COALESCE($6, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
			ORDER BY e.created_at DESC, e.id DESC
			LIMIT $7
			"#,
		)
		.bind(query.rule_id)
		.bind(query.matched)
		.bind(query.mode)
		.bind(query.action.as_deref())
		.bind(query.before)
		.bind(query.before_id)
		.bind(limit + 1)
		.fetch_all(pool)
		.await?;
		let has_more = items.len() > usize::try_from(limit).unwrap_or(usize::MAX);
		items.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
		Ok(Page { has_more, items })
	}
}
