use super::rows::{GuardEventRow, GuardRuleRow, StatsRow, TargetRow};
use super::{EVENT_GUARD_RULE_CREATED, EVENT_GUARD_RULE_DELETED, AUDIT_GUARD_RULE_TARGET};
use super::{GuardError, GuardEvent, GuardEventQuery, GuardMode, GuardRule, GuardRuleInput, GuardRuleListItem, GuardRuleResponse, GuardRuleStats, GuardSource, GuardStage, GuardSubject};
use crate::logging::AuditLog;
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::types::{AssignmentKind, AssignmentTarget, AssignmentsResponse, AuditEntry, BaseType, Page, PageQuery};
use chrono::{Duration, Utc};
use serde_json::json;
use sqlx::types::Json;
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::HashMap;
use uuid::Uuid;

const STATS_DAYS: i64 = 7;

impl BaseType for GuardEvent {
	const MAX_PAGE_SIZE: i64 = 200;
}

fn source_names(sources: &[GuardSource]) -> Vec<String> {
	sources.iter().map(|source| source.as_str().to_string()).collect()
}

impl GuardRule {
	/// Every rule, highest priority first.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn list(pool: &PgPool) -> Result<Vec<Self>, sqlx::Error> {
		let rows = sqlx::query_as!(
			GuardRuleRow,
			r#"SELECT id, name, description, enabled, mode AS "mode: GuardMode", priority, flow AS "flow: Json<serde_json::Value>", applies_to, stage AS "stage: GuardStage", version, created_at, updated_at FROM guard_rules ORDER BY priority DESC, created_at"#
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(Into::into).collect())
	}

	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn find(pool: &PgPool, id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		let row = sqlx::query_as!(GuardRuleRow, r#"SELECT id, name, description, enabled, mode AS "mode: GuardMode", priority, flow AS "flow: Json<serde_json::Value>", applies_to, stage AS "stage: GuardStage", version, created_at, updated_at FROM guard_rules WHERE id = $1"#, id)
			.fetch_optional(pool)
			.await?;
		Ok(row.map(Into::into))
	}

	/// The given rules, highest priority first; unknown IDs are left out.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn find_many(pool: &PgPool, ids: &[Uuid]) -> Result<Vec<Self>, sqlx::Error> {
		let rows = sqlx::query_as!(
			GuardRuleRow,
			r#"SELECT id, name, description, enabled, mode AS "mode: GuardMode", priority, flow AS "flow: Json<serde_json::Value>", applies_to, stage AS "stage: GuardStage", version, created_at, updated_at FROM guard_rules WHERE id = ANY($1) ORDER BY priority DESC, created_at"#,
			ids
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(Into::into).collect())
	}

	/// The enabled rules of `stage` for requests from `source` that apply to `subject`, highest priority first: those
	/// assigned to everyone, to its user, team or key, or to its model or preset. Without a team, a user's rules
	/// include those of all their teams.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn active_for(pool: &PgPool, subject: &GuardSubject, source: GuardSource, stage: GuardStage) -> Result<Vec<Self>, sqlx::Error> {
		let rows = sqlx::query_as!(
			GuardRuleRow,
			r#"
			SELECT r.id, r.name, r.description, r.enabled, r.mode AS "mode: GuardMode", r.priority, r.flow AS "flow: Json<serde_json::Value>", r.applies_to, r.stage AS "stage: GuardStage", r.version, r.created_at, r.updated_at FROM guard_rules r
			WHERE r.enabled AND r.stage = $1 AND $2 = ANY(r.applies_to)
			  AND EXISTS (
			    SELECT 1 FROM guard_rule_assignments a
			    WHERE a.rule_id = r.id AND (
			      num_nonnulls(a.user_id, a.team_id, a.api_key_id, a.model_id, a.preset_id) = 0
			      OR a.user_id = $3
			      OR a.api_key_id = $5
			      OR a.model_id = $6
			      OR a.preset_id = $7
			      OR a.team_id = $4
			      OR ($4::uuid IS NULL AND a.team_id IN (SELECT team_id FROM team_members WHERE user_id = $3))
			    )
			  )
			ORDER BY r.priority DESC, r.created_at
			"#,
			stage.as_str(),
			source.as_str(),
			subject.user_id,
			subject.team_id,
			subject.api_key_id,
			subject.model_id,
			subject.preset_id
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(Into::into).collect())
	}

	/// The enabled rules of `stage` for `source` assigned specifically to `model_id`, highest priority first.
	///
	/// Used when gateway model fallback switches to another target after subject-level rules already passed.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn active_for_model(pool: &PgPool, model_id: &Uuid, source: GuardSource, stage: GuardStage) -> Result<Vec<Self>, sqlx::Error> {
		let rows = sqlx::query_as!(
			GuardRuleRow,
			r#"
			SELECT r.id, r.name, r.description, r.enabled, r.mode AS "mode: GuardMode", r.priority, r.flow AS "flow: Json<serde_json::Value>", r.applies_to, r.stage AS "stage: GuardStage", r.version, r.created_at, r.updated_at FROM guard_rules r
			WHERE r.enabled AND r.stage = $1 AND $2 = ANY(r.applies_to)
			  AND EXISTS (SELECT 1 FROM guard_rule_assignments a WHERE a.rule_id = r.id AND a.model_id = $3)
			ORDER BY r.priority DESC, r.created_at
			"#,
			stage.as_str(),
			source.as_str(),
			model_id
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(Into::into).collect())
	}

	/// The rule as the settings pages show it.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn into_response(self, pool: &PgPool) -> Result<GuardRuleResponse, sqlx::Error> {
		Ok(GuardRuleResponse {
			managed_by_config_file: ConfigFileEntries::manages(pool, EntityKind::Guardrail, &[self.id]).await?,
			rule: self,
		})
	}

	pub(super) async fn audit(tx: &mut Transaction<'_, Postgres>, event: &str, actor_id: &Uuid, rule_id: &Uuid, metadata: serde_json::Value) -> Result<(), sqlx::Error> {
		let entry = AuditEntry {
			event,
			actor_id,
			target_type: AUDIT_GUARD_RULE_TARGET,
			target_id: rule_id,
			metadata,
		};
		AuditLog::write(tx, entry).await
	}

	/// Stores a validated rule and audits it in one transaction.
	///
	/// # Errors
	///
	/// Returns the database error; nothing is stored then.
	pub async fn create(pool: &PgPool, actor_id: &Uuid, input: &GuardRuleInput) -> Result<Self, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let row = sqlx::query_as!(
			GuardRuleRow,
			r#"
			INSERT INTO guard_rules (name, description, enabled, mode, priority, flow, applies_to)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
			RETURNING id, name, description, enabled, mode AS "mode: GuardMode", priority, flow AS "flow: Json<serde_json::Value>", applies_to, stage AS "stage: GuardStage", version, created_at, updated_at
			"#,
			input.name.trim(),
			input.description.as_deref().map(str::trim).filter(|s| !s.is_empty()),
			input.enabled,
			input.mode as GuardMode,
			input.priority,
			Json(&input.flow) as Json<&crate::types::flow::FlowGraph>,
			&source_names(&input.applies_to)
		)
		.fetch_one(&mut *tx)
		.await?;
		let rule: Self = row.into();
		Self::audit(&mut tx, EVENT_GUARD_RULE_CREATED, actor_id, &rule.id, json!({ "after": rule })).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_guards();
		Ok(rule)
	}

	/// Deletes a rule with its assignments and audits it in one transaction; its events stay without the rule.
	///
	/// # Errors
	///
	/// Returns `ManagedByConfigFile` when the configuration file sets the rule, or the database error; nothing is changed
	/// then.
	pub async fn delete(&self, pool: &PgPool, actor_id: &Uuid) -> Result<(), GuardError> {
		let mut tx = pool.begin().await?;
		sqlx::query!("DELETE FROM guard_rules WHERE id = $1", self.id).execute(&mut *tx).await?;
		Self::check_not_in_file(&mut tx, &self.id).await?;
		Self::audit(&mut tx, EVENT_GUARD_RULE_DELETED, actor_id, &self.id, json!({ "before": self })).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_guards();
		Ok(())
	}

	/// Who and what the rule applies to, oldest first.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn assignments(pool: &PgPool, rule_id: &Uuid) -> Result<AssignmentsResponse, sqlx::Error> {
		Ok(AssignmentsResponse {
			kinds: Self::ASSIGNMENT_KINDS.to_vec(),
			single: false,
			roles: Vec::new(),
			targets: Self::targets_of(pool, std::slice::from_ref(rule_id)).await?.remove(rule_id).unwrap_or_default(),
		})
	}

	/// Who each of the given rules applies to, oldest first; rules without targets are left out.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn targets_of(pool: &PgPool, rule_ids: &[Uuid]) -> Result<HashMap<Uuid, Vec<AssignmentTarget>>, sqlx::Error> {
		let rows = sqlx::query_as!(
			TargetRow,
			r#"
			SELECT a.rule_id,
			       CASE WHEN a.team_id IS NOT NULL THEN 'team' WHEN a.user_id IS NOT NULL THEN 'user'
			            WHEN a.api_key_id IS NOT NULL THEN 'key' WHEN a.model_id IS NOT NULL THEN 'model'
			            WHEN a.preset_id IS NOT NULL THEN 'preset' ELSE 'everyone' END AS "kind!",
			       COALESCE(a.team_id, a.user_id, a.api_key_id, a.model_id, a.preset_id) AS id,
			       COALESCE(t.name, u.username, u.email, k.name, m.display_name, p.name) AS label
			FROM guard_rule_assignments a
			LEFT JOIN teams t ON t.id = a.team_id
			LEFT JOIN users u ON u.id = a.user_id
			LEFT JOIN gateway_api_keys k ON k.id = a.api_key_id
			LEFT JOIN models m ON m.id = a.model_id
			LEFT JOIN model_presets p ON p.id = a.preset_id
			WHERE a.rule_id = ANY($1)
			ORDER BY a.assigned_at
			"#,
			rule_ids
		)
		.fetch_all(pool)
		.await?;
		let mut targets: HashMap<Uuid, Vec<AssignmentTarget>> = HashMap::new();
		for row in rows {
			targets.entry(row.rule_id).or_default().push(AssignmentTarget {
				kind: AssignmentKind::from_stored(&row.kind),
				id: row.id,
				label: row.label.unwrap_or_default(),
				inherited: false,
				owner: false,
				role: None,
			});
		}
		Ok(targets)
	}

	/// Every rule, highest priority first, with its targets and its checks, matches, errors and cost of the last 7 days.
	///
	/// # Errors
	///
	/// Returns the database error when a query fails.
	pub async fn list_with_stats(pool: &PgPool) -> Result<Vec<GuardRuleListItem>, sqlx::Error> {
		let rules = Self::list(pool).await?;
		let rows = sqlx::query_as!(
			StatsRow,
			r#"
			SELECT e.rule_id AS "rule_id!",
			       COUNT(*)::bigint AS "checks!",
			       (COUNT(*) FILTER (WHERE e.matched))::bigint AS "matches!",
			       (COUNT(*) FILTER (WHERE e.error IS NOT NULL))::bigint AS "errors!",
			       COALESCE(SUM(c.cost), 0)::float8 AS "cost!"
			FROM guard_events e
			LEFT JOIN (
			  SELECT guard_event_id, SUM(cost_total) AS cost FROM usage_events
			  WHERE guard_event_id IS NOT NULL AND created_at >= $1 GROUP BY guard_event_id
			) c ON c.guard_event_id = e.id
			WHERE e.created_at >= $1 AND e.rule_id IS NOT NULL
			GROUP BY e.rule_id
			"#,
			Utc::now() - Duration::days(STATS_DAYS)
		)
		.fetch_all(pool)
		.await?;
		let mut stats: HashMap<Uuid, GuardRuleStats> = rows.into_iter().map(|row| (row.rule_id, row.into())).collect();
		let ids: Vec<Uuid> = rules.iter().map(|rule| rule.id).collect();
		let mut targets = Self::targets_of(pool, &ids).await?;
		let managed = ConfigFileEntries::ids(pool, EntityKind::Guardrail).await?;
		Ok(rules
			.into_iter()
			.map(|rule| GuardRuleListItem {
				stats: stats.remove(&rule.id).unwrap_or_default(),
				targets: targets.remove(&rule.id).unwrap_or_default(),
				managed_by_config_file: managed.contains(&rule.id),
				rule,
			})
			.collect())
	}
}

impl GuardEvent {
	/// Deletes events older than `retention_days`.
	///
	/// # Errors
	///
	/// Returns the database error when the delete fails.
	pub async fn prune(pool: &PgPool, retention_days: u16) -> Result<u64, sqlx::Error> {
		Ok(sqlx::query!("DELETE FROM guard_events WHERE created_at < NOW() - make_interval(days => $1)", i32::from(retention_days))
			.execute(pool)
			.await?
			.rows_affected())
	}

	/// Whether an enforced rule took one of `actions` (`block`, `reroute`) on the request with this ID.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	#[cfg(test)]
	pub async fn enforced(pool: &PgPool, request_id: &Uuid, actions: &[&str]) -> Result<bool, sqlx::Error> {
		let found = sqlx::query_scalar!(
			r#"SELECT EXISTS (SELECT 1 FROM guard_events WHERE request_id = $1 AND action = ANY($2) AND mode = 'enforce') AS "found!""#,
			request_id,
			actions as &[&str]
		)
		.fetch_one(pool)
		.await?;
		Ok(found)
	}

	/// The newest events matching `filter`, one page at a time; `before` and `before_id` continue after the last
	/// event of a page, `page` and `size` skip pages. A `limit` in the filter stands in for a missing `size`.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn list(pool: &PgPool, filter: &GuardEventQuery, page: &PageQuery) -> Result<Page<Self>, sqlx::Error> {
		let pagination = Self::pagination(&PageQuery {
			page: page.page,
			size: page.size.or(filter.limit),
		});
		let mut rows = sqlx::query_as!(
			GuardEventRow,
			r#"
			SELECT e.id, e.created_at, e.rule_id, r.name AS "rule_name?", e.rule_version, e.trigger_type, e.score, e.label, e.reason,
			       e.action, e.matched, e.mode AS "mode: GuardMode", e.stage, e.request_id, e.chat_id,
			       e.user_id, COALESCE(u.username, u.email) AS "user_label?", e.team_id, t.name AS "team_name?",
			       e.api_key_id, k.name AS "api_key_name?", m.display_name AS "model_name?", e.latency_ms, e.error,
			       (SELECT SUM(ue.cost_total)::float8 FROM usage_events ue WHERE ue.guard_event_id = e.id) AS "cost?"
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
			LIMIT $7 OFFSET $8
			"#,
			filter.rule_id,
			filter.matched,
			filter.mode as Option<GuardMode>,
			filter.action.as_deref(),
			filter.before,
			filter.before_id,
			pagination.limit,
			pagination.offset
		)
		.fetch_all(pool)
		.await?;
		let has_more = rows.len() > pagination.page_size;
		rows.truncate(pagination.page_size);
		Ok(Page {
			has_more,
			items: rows.into_iter().map(Into::into).collect(),
		})
	}
}
