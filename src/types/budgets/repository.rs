use super::rows::EffectiveBudgetRow;
use super::{
	Budget, BudgetAction, BudgetCachedSpec, BudgetCheck, SpendSnapshot, BudgetResetEventResponse, BudgetResetRequest, BudgetResponse, BudgetScope, BudgetSeed, BudgetSubject,
	BudgetTeamSummaryResponse, CachedBudgetDef, CreateBudgetRequest, EffectiveBudget, EffectiveBudgetResponse, TeamBudgetAssignmentOverviewResponse,
	TeamBudgetOverviewResponse, UpdateBudgetRequest, UserBudgetOverviewResponse, UserBudgetStatus,
};
use crate::logging::AuditLog;
use crate::types::{AUDIT_BUDGET_TARGET, AUDIT_TEAM_TARGET, AUDIT_USER_TARGET, AuditEntry, BaseType, EVENT_BUDGET_CREATED, EVENT_BUDGET_DELETED, EVENT_BUDGET_UPDATED, EVENT_TEAM_BUDGET_UPDATED, EVENT_USER_BUDGET_UPDATED};
use crate::types::{AssignmentKind, AssignmentTarget, AssignmentsResponse, Page, PageQuery};
use crate::types::models::ModelPricing;
use chrono::{DateTime, Datelike, Duration, NaiveTime, TimeZone, Utc};
use rust_decimal::Decimal;
use serde_json::json;
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::HashMap;
use uuid::Uuid;

type BudgetWindow = (DateTime<Utc>, Option<DateTime<Utc>>);
type BudgetWindowMap = HashMap<(Uuid, Uuid), BudgetWindow>;
type SpentEntry<'a> = (Uuid, Option<Uuid>, &'a EffectiveBudget, DateTime<Utc>);

#[derive(sqlx::FromRow)]
struct BudgetSpentRow {
	assignment_id: Uuid,
	spent: Decimal,
	snapshot_xmax: i64,
	snapshot_running: Vec<i64>,
}

#[derive(sqlx::FromRow)]
struct BudgetResetRow {
	assignment_id: Uuid,
	reset_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct BatchResetRow {
	subject_key: Uuid,
	assignment_id: Uuid,
	reset_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct BatchSpentRow {
	subject_key: Uuid,
	assignment_id: Uuid,
	spent: Decimal,
}

#[derive(sqlx::FromRow)]
struct ActiveKeyBudgetRow {
	key_id: Uuid,
	key_name: String,
	key_team_id: Uuid,
	id: Uuid,
	name: String,
	description: Option<String>,
	amount: Decimal,
	kind: String,
	interval: String,
	reset_strategy: String,
	on_exceed: String,
	is_enabled: bool,
	created_at: DateTime<Utc>,
	updated_at: DateTime<Utc>,
	assignment_id: Uuid,
	team_id: Option<Uuid>,
	user_id: Option<Uuid>,
	api_key_id: Option<Uuid>,
	assigned_at: DateTime<Utc>,
}

/// Active API key metadata alongside its evaluated budgets, loaded in constant SQL round-trips.
pub struct KeyBudgetEvaluation {
	pub key_id: Uuid,
	pub key_name: String,
	pub team_id: Uuid,
	pub budgets: Vec<EffectiveBudgetResponse>,
}

#[derive(sqlx::FromRow)]
struct BudgetUserRow {
	id: Uuid,
	email: String,
	username: String,
}

#[derive(sqlx::FromRow)]
struct TeamBudgetRow {
	team_id: Uuid,
	team_name: String,
	member_count: i64,
	assignment_id: Uuid,
	budget_id: Uuid,
	budget_name: String,
	description: Option<String>,
	amount: Decimal,
	kind: String,
	interval: String,
	reset_strategy: String,
	on_exceed: String,
	is_enabled: bool,
	created_at: DateTime<Utc>,
	updated_at: DateTime<Utc>,
	assigned_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct UserEffectiveBudgetRow {
	target_user_id: Uuid,
	id: Uuid,
	name: String,
	description: Option<String>,
	amount: Decimal,
	kind: String,
	interval: String,
	reset_strategy: String,
	on_exceed: String,
	is_enabled: bool,
	created_at: DateTime<Utc>,
	updated_at: DateTime<Utc>,
	assignment_id: Uuid,
	team_id: Option<Uuid>,
	user_id: Option<Uuid>,
	assigned_at: DateTime<Utc>,
}

#[derive(sqlx::FromRow)]
struct UserTeamRow {
	user_id: Uuid,
	id: Uuid,
	name: String,
	is_default: bool,
}

#[derive(sqlx::FromRow)]
struct TeamWindowResetRow {
	assignment_id: Uuid,
	reset_at: Option<DateTime<Utc>>,
}

#[derive(sqlx::FromRow)]
struct TeamMemberSpentRow {
	assignment_id: Uuid,
	member_user_id: Uuid,
	spent: Decimal,
}

impl Budget {
	fn escape_like_pattern(s: &str) -> String {
		s.replace('\\', r"\\").replace('%', r"\%").replace('_', r"\_")
	}

	fn search_pattern(search: Option<&str>) -> Option<String> {
		search.map(str::trim).filter(|s| !s.is_empty()).map(|s| format!("%{}%", Self::escape_like_pattern(s)))
	}

	fn budget_from_row(row: EffectiveBudgetRow) -> EffectiveBudget {
		EffectiveBudget {
			budget: Budget {
				id: row.id,
				name: row.name,
				description: row.description,
				amount: row.amount,
				kind: row.kind,
				interval: row.interval,
				reset_strategy: row.reset_strategy,
				on_exceed: row.on_exceed,
				is_enabled: row.is_enabled,
				created_at: row.created_at,
				updated_at: row.updated_at,
			},
			assignment_id: row.assignment_id,
			team_id: row.team_id,
			user_id: row.user_id,
			api_key_id: row.api_key_id,
			assigned_at: row.assigned_at,
		}
	}

	pub async fn list(pool: &PgPool, page: &PageQuery, search: Option<&str>) -> Result<Page<BudgetResponse>, sqlx::Error> {
		let pagination = Self::pagination(page);
		let search = Self::search_pattern(search);
		let rows = sqlx::query_as::<_, Budget>(
			r#"
			SELECT id, name, description, amount, kind::text AS kind, interval::text AS interval,
			       reset_strategy::text AS reset_strategy, on_exceed::text AS on_exceed, is_enabled, created_at, updated_at
			FROM budgets
			WHERE ($1::text IS NULL OR name ILIKE $1 ESCAPE '\')
			  AND NOT EXISTS (SELECT 1 FROM budget_assignments ba WHERE ba.budget_id = budgets.id AND ba.api_key_id IS NOT NULL)
			ORDER BY name ASC
			LIMIT $2 OFFSET $3
			"#,
		)
		.bind(search.as_deref())
		.bind(pagination.limit)
		.bind(pagination.offset)
		.fetch_all(pool)
		.await?;
		let has_more = rows.len() > pagination.page_size;
		let items = rows.into_iter().take(pagination.page_size).map(BudgetResponse::from).collect();
		Ok(Page { has_more, items })
	}

	pub async fn find_by_id(pool: &PgPool, id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Self>(
			r#"
			SELECT id, name, description, amount, kind::text AS kind, interval::text AS interval,
			       reset_strategy::text AS reset_strategy, on_exceed::text AS on_exceed, is_enabled, created_at, updated_at
			FROM budgets WHERE id = $1
			"#,
		)
		.bind(id)
		.fetch_optional(pool)
		.await
	}

	fn snapshot(&self) -> serde_json::Value {
		json!({
			"name": self.name,
			"amount": self.amount,
			"kind": self.kind,
			"interval": self.interval,
			"reset_strategy": self.reset_strategy,
			"on_exceed": self.on_exceed,
			"is_enabled": self.is_enabled,
		})
	}

	async fn audit_budget(tx: &mut Transaction<'_, Postgres>, event: &str, actor_id: &Uuid, budget_id: &Uuid, metadata: serde_json::Value) -> Result<(), sqlx::Error> {
		let entry = AuditEntry {
			event,
			actor_id,
			target_type: AUDIT_BUDGET_TARGET,
			target_id: budget_id,
			metadata,
		};
		AuditLog::write(tx, entry).await
	}

	/// Creates a budget and audits it in one transaction.
	///
	/// # Errors
	///
	/// Returns an error when the budget or the audit row cannot be stored; nothing is changed then.
	pub async fn create(pool: &PgPool, actor_id: &Uuid, req: &CreateBudgetRequest) -> Result<Self, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let budget = sqlx::query_as::<_, Self>(
			r#"
			INSERT INTO budgets (name, description, amount, kind, interval, reset_strategy, on_exceed, is_enabled)
			VALUES ($1, $2, $3, $4::budget_kind, $5::budget_interval, $6::budget_reset_strategy, $7::budget_on_exceed, $8)
			RETURNING id, name, description, amount, kind::text AS kind, interval::text AS interval,
			          reset_strategy::text AS reset_strategy, on_exceed::text AS on_exceed, is_enabled, created_at, updated_at
			"#,
		)
		.bind(req.name.trim())
		.bind(req.description.as_deref().filter(|s| !s.trim().is_empty()))
		.bind(req.amount)
		.bind(req.kind.as_str())
		.bind(req.interval.as_str())
		.bind(req.reset_strategy.as_str())
		.bind(req.on_exceed.as_str())
		.bind(req.is_enabled.unwrap_or(true))
		.fetch_one(&mut *tx)
		.await?;
		Self::audit_budget(&mut tx, EVENT_BUDGET_CREATED, actor_id, &budget.id, json!({ "after": budget.snapshot() })).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_budgets();
		Ok(budget)
	}

	/// Updates a budget and audits the change in one transaction.
	///
	/// # Errors
	///
	/// Returns an error when the budget or the audit row cannot be stored; nothing is changed then.
	pub async fn update(&self, pool: &PgPool, actor_id: &Uuid, req: &UpdateBudgetRequest) -> Result<Self, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let budget = sqlx::query_as::<_, Self>(
			r#"
			UPDATE budgets
			SET name = COALESCE($2, name),
			    description = CASE WHEN $3 THEN $4 ELSE description END,
			    amount = COALESCE($5, amount),
			    kind = COALESCE($6::budget_kind, kind),
			    interval = COALESCE($7::budget_interval, interval),
			    reset_strategy = COALESCE($8::budget_reset_strategy, reset_strategy),
			    on_exceed = COALESCE($9::budget_on_exceed, on_exceed),
			    is_enabled = COALESCE($10, is_enabled),
			    updated_at = NOW()
			WHERE id = $1
			RETURNING id, name, description, amount, kind::text AS kind, interval::text AS interval,
			          reset_strategy::text AS reset_strategy, on_exceed::text AS on_exceed, is_enabled, created_at, updated_at
			"#,
		)
		.bind(self.id)
		.bind(req.name.as_deref().map(str::trim).filter(|s| !s.is_empty()))
		.bind(req.description.is_some())
		.bind(req.description.as_ref().and_then(|v| v.as_deref()).filter(|s| !s.trim().is_empty()))
		.bind(req.amount)
		.bind(req.kind.as_deref())
		.bind(req.interval.as_deref())
		.bind(req.reset_strategy.as_deref())
		.bind(req.on_exceed.as_deref())
		.bind(req.is_enabled)
		.fetch_one(&mut *tx)
		.await?;
		let metadata = json!({ "before": self.snapshot(), "after": budget.snapshot() });
		Self::audit_budget(&mut tx, EVENT_BUDGET_UPDATED, actor_id, &budget.id, metadata).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_budgets();
		Ok(budget)
	}

	/// Deletes a budget with its assignments and audits what was removed in one transaction.
	///
	/// # Errors
	///
	/// Returns an error when the budget cannot be removed or audited; nothing is changed then.
	pub async fn delete(&self, pool: &PgPool, actor_id: &Uuid) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;
		let assigned: Vec<(Option<Uuid>, Option<Uuid>)> = sqlx::query_as("SELECT team_id, user_id FROM budget_assignments WHERE budget_id = $1").bind(self.id).fetch_all(&mut *tx).await?;
		let team_ids: Vec<Uuid> = assigned.iter().filter_map(|(team_id, _)| *team_id).collect();
		let user_ids: Vec<Uuid> = assigned.iter().filter_map(|(_, user_id)| *user_id).collect();
		sqlx::query("DELETE FROM budgets WHERE id = $1").bind(self.id).execute(&mut *tx).await?;
		let metadata = json!({ "before": self.snapshot(), "team_ids": team_ids, "user_ids": user_ids });
		Self::audit_budget(&mut tx, EVENT_BUDGET_DELETED, actor_id, &self.id, metadata).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_budgets();
		Ok(())
	}

	async fn assign_to_team_in(tx: &mut Transaction<'_, Postgres>, budget_id: Uuid, kind: &str, team_id: &Uuid) -> Result<(), sqlx::Error> {
		let lock_key = Self::advisory_lock_key(kind, Some(team_id), None);
		sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(lock_key).execute(&mut **tx).await?;
		sqlx::query(
			r#"
			DELETE FROM budget_assignments ba
			USING budgets b
			WHERE ba.budget_id = b.id
			  AND ba.team_id = $1
			  AND b.kind = $2::budget_kind
			"#,
		)
		.bind(team_id)
		.bind(kind)
		.execute(&mut **tx)
		.await?;
		sqlx::query("INSERT INTO budget_assignments (budget_id, team_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
			.bind(budget_id)
			.bind(team_id)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	async fn team_budget_ids(tx: &mut Transaction<'_, Postgres>, team_id: &Uuid) -> Result<Vec<Uuid>, sqlx::Error> {
		sqlx::query_scalar("SELECT budget_id FROM budget_assignments WHERE team_id = $1 ORDER BY budget_id")
			.bind(team_id)
			.fetch_all(&mut **tx)
			.await
	}

	async fn audit_team_budget(tx: &mut Transaction<'_, Postgres>, actor_id: &Uuid, team_id: &Uuid, before: &[Uuid]) -> Result<(), sqlx::Error> {
		let after = Self::team_budget_ids(tx, team_id).await?;
		let entry = AuditEntry {
			event: EVENT_TEAM_BUDGET_UPDATED,
			actor_id,
			target_type: AUDIT_TEAM_TARGET,
			target_id: team_id,
			metadata: json!({ "before": { "budget_ids": before }, "after": { "budget_ids": after } }),
		};
		AuditLog::write(tx, entry).await
	}

	async fn user_budget_ids(tx: &mut Transaction<'_, Postgres>, user_id: &Uuid) -> Result<Vec<Uuid>, sqlx::Error> {
		sqlx::query_scalar("SELECT budget_id FROM budget_assignments WHERE user_id = $1 ORDER BY budget_id")
			.bind(user_id)
			.fetch_all(&mut **tx)
			.await
	}

	async fn audit_user_budget(tx: &mut Transaction<'_, Postgres>, actor_id: &Uuid, user_id: &Uuid, before: &[Uuid]) -> Result<(), sqlx::Error> {
		let after = Self::user_budget_ids(tx, user_id).await?;
		let entry = AuditEntry {
			event: EVENT_USER_BUDGET_UPDATED,
			actor_id,
			target_type: AUDIT_USER_TARGET,
			target_id: user_id,
			metadata: json!({ "before": { "budget_ids": before }, "after": { "budget_ids": after } }),
		};
		AuditLog::write(tx, entry).await
	}

	async fn assign_to_user_in(tx: &mut Transaction<'_, Postgres>, budget_id: Uuid, kind: &str, user_id: &Uuid) -> Result<(), sqlx::Error> {
		let lock_key = Self::advisory_lock_key(kind, None, Some(user_id));
		sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(lock_key).execute(&mut **tx).await?;
		sqlx::query(
			r#"
			DELETE FROM budget_assignments ba
			USING budgets b
			WHERE ba.budget_id = b.id
			  AND ba.user_id = $1
			  AND b.kind = $2::budget_kind
			"#,
		)
		.bind(user_id)
		.bind(kind)
		.execute(&mut **tx)
		.await?;
		sqlx::query("INSERT INTO budget_assignments (budget_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING")
			.bind(budget_id)
			.bind(user_id)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	fn advisory_lock_key(kind: &str, team_id: Option<&Uuid>, user_id: Option<&Uuid>) -> i64 {
		use std::hash::{Hash, Hasher};
		let mut h = std::collections::hash_map::DefaultHasher::new();
		kind.hash(&mut h);
		if let Some(id) = team_id {
			id.hash(&mut h);
		}
		if let Some(id) = user_id {
			id.hash(&mut h);
		}
		h.finish() as i64
	}

	/// The kinds a budget can be assigned to here; per-key budgets are managed with the key.
	pub const ASSIGNMENT_KINDS: [AssignmentKind; 2] = [AssignmentKind::User, AssignmentKind::Team];

	/// Makes `team_ids` and `user_ids` the budget's only teams and users, auditing every target that changed in one transaction.
	///
	/// A target that gains this budget loses its other budget of the same kind.
	///
	/// # Errors
	///
	/// Returns an error when a target does not exist or a change cannot be stored or audited; nothing is changed then.
	pub async fn replace_assignments(&self, pool: &PgPool, actor_id: &Uuid, team_ids: &[Uuid], user_ids: &[Uuid]) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query("SELECT id FROM budgets WHERE id = $1 FOR UPDATE").bind(self.id).execute(&mut *tx).await?;
		let current: Vec<(Option<Uuid>, Option<Uuid>)> = sqlx::query_as("SELECT team_id, user_id FROM budget_assignments WHERE budget_id = $1 AND api_key_id IS NULL")
			.bind(self.id)
			.fetch_all(&mut *tx)
			.await?;
		let current_teams: Vec<Uuid> = current.iter().filter_map(|(team_id, _)| *team_id).collect();
		let current_users: Vec<Uuid> = current.iter().filter_map(|(_, user_id)| *user_id).collect();
		for team_id in current_teams.iter().filter(|id| !team_ids.contains(id)) {
			self.change_team(&mut tx, actor_id, team_id, false).await?;
		}
		for user_id in current_users.iter().filter(|id| !user_ids.contains(id)) {
			self.change_user(&mut tx, actor_id, user_id, false).await?;
		}
		for team_id in team_ids.iter().filter(|id| !current_teams.contains(id)) {
			self.change_team(&mut tx, actor_id, team_id, true).await?;
		}
		for user_id in user_ids.iter().filter(|id| !current_users.contains(id)) {
			self.change_user(&mut tx, actor_id, user_id, true).await?;
		}
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_budgets();
		Ok(())
	}

	async fn change_team(&self, tx: &mut Transaction<'_, Postgres>, actor_id: &Uuid, team_id: &Uuid, assign: bool) -> Result<(), sqlx::Error> {
		let before = Self::team_budget_ids(tx, team_id).await?;
		if assign {
			Self::assign_to_team_in(tx, self.id, self.kind.as_str(), team_id).await?;
		} else {
			sqlx::query("DELETE FROM budget_assignments WHERE budget_id = $1 AND team_id = $2").bind(self.id).bind(team_id).execute(&mut **tx).await?;
		}
		Self::audit_team_budget(tx, actor_id, team_id, &before).await
	}

	async fn change_user(&self, tx: &mut Transaction<'_, Postgres>, actor_id: &Uuid, user_id: &Uuid, assign: bool) -> Result<(), sqlx::Error> {
		let before = Self::user_budget_ids(tx, user_id).await?;
		if assign {
			Self::assign_to_user_in(tx, self.id, self.kind.as_str(), user_id).await?;
		} else {
			sqlx::query("DELETE FROM budget_assignments WHERE budget_id = $1 AND user_id = $2").bind(self.id).bind(user_id).execute(&mut **tx).await?;
		}
		Self::audit_user_budget(tx, actor_id, user_id, &before).await
	}

	/// The teams and users a budget is assigned to, oldest first.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn assignments(pool: &PgPool, budget_id: &Uuid) -> Result<AssignmentsResponse, sqlx::Error> {
		let rows = sqlx::query_as::<_, (String, Uuid, String, bool)>(
			r#"
			SELECT CASE WHEN ba.team_id IS NULL THEN 'user' ELSE 'team' END,
			       COALESCE(ba.team_id, ba.user_id),
			       COALESCE(t.name, u.username, u.email),
			       false
			FROM budget_assignments ba
			LEFT JOIN teams t ON t.id = ba.team_id
			LEFT JOIN users u ON u.id = ba.user_id
			WHERE ba.budget_id = $1 AND ba.api_key_id IS NULL
			ORDER BY ba.assigned_at ASC
			"#,
		)
		.bind(budget_id)
		.fetch_all(pool)
		.await?;
		Ok(AssignmentsResponse {
			kinds: Self::ASSIGNMENT_KINDS.to_vec(),
			single: false,
			roles: Vec::new(),
			targets: rows.into_iter().map(AssignmentTarget::from).collect(),
		})
	}

	pub async fn budgets_for(pool: &PgPool, subject: BudgetSubject) -> Result<Vec<EffectiveBudget>, sqlx::Error> {
		let rows = sqlx::query_as::<_, EffectiveBudgetRow>(
			r#"
			SELECT b.id, b.name, b.description, b.amount, b.kind::text AS kind, b.interval::text AS interval,
			       b.reset_strategy::text AS reset_strategy, b.on_exceed::text AS on_exceed, b.is_enabled, b.created_at, b.updated_at,
			       ba.id AS assignment_id, ba.team_id, ba.user_id, ba.api_key_id, ba.assigned_at
			FROM budget_assignments ba
			JOIN budgets b ON b.id = ba.budget_id
			WHERE b.is_enabled = true
			  AND (
			      ($1::uuid IS NOT NULL AND ba.user_id = $1)
			      OR ($1::uuid IS NOT NULL AND EXISTS (
			          SELECT 1 FROM team_members tm
			          WHERE tm.team_id = ba.team_id AND tm.user_id = $1
			      ))
			      OR ($2::uuid IS NOT NULL AND ba.api_key_id = $2)
			      OR ($3::uuid IS NOT NULL AND ba.team_id = $3 AND b.kind = 'pooled')
			  )
			ORDER BY b.name ASC
			"#,
		)
		.bind(subject.user_id)
		.bind(subject.api_key_id)
		.bind(subject.service_team_id)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(Self::budget_from_row).collect())
	}

	pub async fn primary_team_id(pool: &PgPool, user_id: &Uuid) -> Result<Option<Uuid>, sqlx::Error> {
		sqlx::query_scalar(
			r#"
			SELECT t.id
			FROM teams t
			JOIN team_members tm ON tm.team_id = t.id
			WHERE tm.user_id = $1
			ORDER BY t.is_default DESC, tm.assigned_at ASC
			LIMIT 1
			"#,
		)
		.bind(user_id)
		.fetch_optional(pool)
		.await
	}

	/// Evaluates every budget effective for the subject against its stored spend.
	///
	/// # Errors
	/// Returns an error when budgets or usage cannot be loaded.
	pub async fn evaluate(pool: &PgPool, subject: BudgetSubject) -> Result<Vec<EffectiveBudgetResponse>, sqlx::Error> {
		let effective = Self::budgets_for(pool, subject).await?;
		let mut window_starts = Vec::with_capacity(effective.len());
		let mut resets_at = Vec::with_capacity(effective.len());
		let reset_by_assignment = Self::latest_resets_for_user(pool, subject.user_id.as_ref(), &effective).await?;
		for budget in &effective {
			let (window_start, resets) = Self::window(budget);
			let window_start = reset_by_assignment
				.get(&budget.assignment_id)
				.copied()
				.filter(|reset_at| *reset_at > window_start)
				.unwrap_or(window_start);
			window_starts.push(window_start);
			resets_at.push(resets);
		}
		let (spent_by_assignment, _) = Self::spent_by_assignment(pool, subject.user_id.as_ref(), &effective, &window_starts).await?;
		let mut budgets = Vec::with_capacity(effective.len());
		for (index, budget) in effective.into_iter().enumerate() {
			let spent = spent_by_assignment.get(&budget.assignment_id).copied().unwrap_or(Decimal::ZERO);
			budgets.push(EffectiveBudgetResponse {
				amount: budget.budget.amount,
				spent,
				remaining: (budget.budget.amount - spent).max(Decimal::ZERO),
				window_start: window_starts[index],
				resets_at: resets_at[index],
				on_exceed: budget.budget.on_exceed.clone(),
				exhausted: spent >= budget.budget.amount,
				assignment_id: budget.assignment_id,
				team_id: budget.team_id,
				user_id: budget.user_id,
				api_key_id: budget.api_key_id,
				budget: BudgetResponse::from(budget.budget),
			});
		}
		Ok(budgets)
	}

	/// Summarizes the subject's budgets with the overall decision and the models it blocks.
	///
	/// # Errors
	/// Returns an error when effective budget status cannot be loaded.
	pub async fn status_for(pool: &PgPool, subject: BudgetSubject) -> Result<UserBudgetStatus, sqlx::Error> {
		let budgets = Self::evaluate(pool, subject).await?;
		let should_block = budgets.iter().any(|budget| budget.exhausted && budget.on_exceed == "block");
		let should_warn = budgets.iter().any(|budget| budget.exhausted && budget.on_exceed == "warn");
		let blocked_model_ids = if should_block { ModelPricing::priced_model_ids(pool).await? } else { Vec::new() };
		let decision = if should_block {
			"block"
		} else if should_warn {
			"warn"
		} else {
			"allow"
		};
		Ok(UserBudgetStatus {
			budgets,
			decision: decision.to_string(),
			blocked_model_ids,
		})
	}

	/// Loads the subject's budgets in the shape the reservation ledger admits against.
	///
	/// # Errors
	/// Returns an error when effective budget status cannot be loaded.
	pub async fn checks(pool: &PgPool, subject: BudgetSubject) -> Result<Vec<BudgetCheck>, sqlx::Error> {
		let budgets = Self::evaluate(pool, subject).await?;
		Ok(budgets
			.into_iter()
			.map(|budget| {
				let shared = budget.api_key_id.is_some() || (budget.team_id.is_some() && budget.budget.kind == "pooled");
				BudgetCheck {
					scope: BudgetScope {
						assignment_id: if budget.api_key_id.is_some() { budget.budget.id } else { budget.assignment_id },
						user_id: if shared { None } else { subject.user_id },
					},
					amount: budget.amount,
					spent: budget.spent,
					action: BudgetAction::from_stored(&budget.on_exceed),
				}
			})
			.collect())
	}

	/// Loads effective budget definitions and their latest applicable reset timestamps for `subject`.
	///
	/// # Errors
	/// Returns an error when budgets or reset events cannot be loaded.
	pub async fn cached_defs(pool: &PgPool, subject: BudgetSubject) -> Result<Vec<CachedBudgetDef>, sqlx::Error> {
		let effective = Self::budgets_for(pool, subject).await?;
		if effective.is_empty() {
			return Ok(Vec::new());
		}
		let reset_by_assignment = Self::latest_resets_for_user(pool, subject.user_id.as_ref(), &effective).await?;
		Ok(effective
			.into_iter()
			.map(|effective| {
				let latest_reset_at = reset_by_assignment.get(&effective.assignment_id).copied();
				CachedBudgetDef { effective, latest_reset_at }
			})
			.collect())
	}

	/// Builds current-window cached specs for `defs` purely in memory.
	#[must_use]
	pub fn specs_from_defs(user_id: Option<Uuid>, defs: &[CachedBudgetDef]) -> Vec<BudgetCachedSpec> {
		defs.iter().map(|def| Self::spec_for_def(user_id, def)).collect()
	}

	/// Loads exact spend for already-cached budget definitions and returns ledger seeds with the snapshot the spend was read under.
	///
	/// # Errors
	/// Returns an error when spend cannot be queried.
	pub async fn seeds_from_defs(pool: &PgPool, user_id: Option<Uuid>, defs: &[CachedBudgetDef]) -> Result<(Vec<BudgetSeed>, SpendSnapshot), sqlx::Error> {
		if defs.is_empty() {
			return Ok((Vec::new(), SpendSnapshot::default()));
		}
		let effective: Vec<EffectiveBudget> = defs.iter().map(|def| def.effective.clone()).collect();
		let specs = Self::specs_from_defs(user_id, defs);
		let window_starts: Vec<DateTime<Utc>> = specs.iter().map(|spec| spec.window_start).collect();
		let (spent_by_assignment, snapshot) = Self::spent_by_assignment(pool, user_id.as_ref(), &effective, &window_starts).await?;
		let seeds = defs
			.iter()
			.zip(specs)
			.map(|(def, spec)| {
				let spent = spent_by_assignment.get(&def.effective.assignment_id).copied().unwrap_or(Decimal::ZERO);
				BudgetSeed {
					check: BudgetCheck {
						scope: spec.scope,
						amount: spec.amount,
						spent,
						action: spec.action,
					},
					window_start: spec.window_start,
					rolling: spec.rolling,
					reset_cutoff: spec.reset_cutoff,
					pooled_team: def.effective.team_id.filter(|_| def.effective.api_key_id.is_none() && def.effective.budget.kind == "pooled"),
				}
			})
			.collect();
		Ok((seeds, snapshot))
	}

	fn spec_for_def(user_id: Option<Uuid>, def: &CachedBudgetDef) -> BudgetCachedSpec {
		let budget = &def.effective;
		let (base_start, _) = Self::window(budget);
		let reset_cutoff = def.latest_reset_at.filter(|reset_at| *reset_at > base_start);
		let window_start = reset_cutoff.unwrap_or(base_start);
		let shared = budget.api_key_id.is_some() || (budget.team_id.is_some() && budget.budget.kind == "pooled");
		BudgetCachedSpec {
			scope: BudgetScope {
				assignment_id: if budget.api_key_id.is_some() { budget.budget.id } else { budget.assignment_id },
				user_id: if shared { None } else { user_id },
			},
			amount: budget.budget.amount,
			action: BudgetAction::from_stored(&budget.budget.on_exceed),
			window_start,
			rolling: budget.budget.reset_strategy == "rolling",
			reset_cutoff,
		}
	}

	async fn latest_resets_for_user(pool: &PgPool, user_id: Option<&Uuid>, budgets: &[EffectiveBudget]) -> Result<HashMap<Uuid, DateTime<Utc>>, sqlx::Error> {
		if budgets.is_empty() {
			return Ok(HashMap::new());
		}
		let mut assignment_ids = Vec::with_capacity(budgets.len());
		let mut budget_ids = Vec::with_capacity(budgets.len());
		let mut team_ids = Vec::with_capacity(budgets.len());
		let mut kinds = Vec::with_capacity(budgets.len());
		for budget in budgets {
			assignment_ids.push(budget.assignment_id);
			budget_ids.push(budget.budget.id);
			team_ids.push(budget.team_id.unwrap_or_else(Uuid::nil));
			kinds.push(budget.budget.kind.clone());
		}
		let rows = sqlx::query_as::<_, BudgetResetRow>(
			r#"
			SELECT budget_windows.assignment_id, MAX(bre.reset_at) AS reset_at
			FROM UNNEST($1::uuid[], $2::uuid[], $3::uuid[], $4::text[]) AS budget_windows(assignment_id, budget_id, team_id, kind)
			JOIN budget_reset_events bre
			  ON (bre.assignment_id = budget_windows.assignment_id AND (bre.user_id IS NULL OR bre.user_id = $5))
			  OR bre.budget_id = budget_windows.budget_id
			  OR (bre.user_id = $5 AND (bre.kind IS NULL OR bre.kind::text = budget_windows.kind))
			  OR (bre.team_id = budget_windows.team_id AND budget_windows.team_id <> $6 AND (bre.kind IS NULL OR bre.kind::text = budget_windows.kind))
			GROUP BY budget_windows.assignment_id
			"#,
		)
		.bind(&assignment_ids)
		.bind(&budget_ids)
		.bind(&team_ids)
		.bind(&kinds)
		.bind(user_id)
		.bind(Uuid::nil())
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|row| (row.assignment_id, row.reset_at)).collect())
	}

	async fn spent_by_assignment(
		pool: &PgPool,
		user_id: Option<&Uuid>,
		budgets: &[EffectiveBudget],
		window_starts: &[DateTime<Utc>],
	) -> Result<(HashMap<Uuid, Decimal>, SpendSnapshot), sqlx::Error> {
		if budgets.is_empty() {
			return Ok((HashMap::new(), SpendSnapshot::default()));
		}
		let mut assignment_ids = Vec::with_capacity(budgets.len());
		let mut team_ids = Vec::with_capacity(budgets.len());
		let mut is_pooled_team = Vec::with_capacity(budgets.len());
		let mut api_key_ids = Vec::with_capacity(budgets.len());
		let mut budget_ids = Vec::with_capacity(budgets.len());
		for budget in budgets {
			assignment_ids.push(budget.assignment_id);
			team_ids.push(budget.team_id.unwrap_or_else(Uuid::nil));
			api_key_ids.push(budget.api_key_id);
			budget_ids.push(budget.budget.id);
			is_pooled_team.push(budget.budget.kind == "pooled" && budget.team_id.is_some());
		}
		let rows = sqlx::query_as::<_, BudgetSpentRow>(
			r#"
			WITH windows AS (
				SELECT assignment_id, team_id, is_pooled_team, window_start, api_key_id, budget_id,
				       CASE WHEN date_trunc('hour', window_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' = window_start
				            THEN window_start
				            ELSE (date_trunc('hour', window_start AT TIME ZONE 'UTC') + INTERVAL '1 hour') AT TIME ZONE 'UTC'
				       END AS bucket_cutoff
				FROM UNNEST($1::uuid[], $2::uuid[], $3::bool[], $4::timestamptz[], $6::uuid[], $7::uuid[])
				     AS bw(assignment_id, team_id, is_pooled_team, window_start, api_key_id, budget_id)
			),
			scopes AS (
				SELECT w.assignment_id, 3::smallint AS scope_kind, ka.api_key_id AS scope_id, w.window_start, w.bucket_cutoff
				FROM windows w
				JOIN budget_assignments ka ON ka.budget_id = w.budget_id AND ka.api_key_id IS NOT NULL
				WHERE w.api_key_id IS NOT NULL
				UNION ALL
				SELECT w.assignment_id, 2::smallint, w.team_id, w.window_start, w.bucket_cutoff
				FROM windows w
				WHERE w.api_key_id IS NULL AND w.is_pooled_team
				UNION ALL
				SELECT w.assignment_id, 1::smallint, $5::uuid, w.window_start, w.bucket_cutoff
				FROM windows w
				WHERE w.api_key_id IS NULL AND NOT w.is_pooled_team AND $5::uuid IS NOT NULL
			),
			parts AS (
				SELECT s.assignment_id, b.cost_total
				FROM scopes s
				JOIN usage_spend_buckets b
				  ON b.scope_kind = s.scope_kind
				 AND b.scope_id = s.scope_id
				 AND b.bucket_start >= s.bucket_cutoff
				UNION ALL
				SELECT s.assignment_id, ue.cost_total
				FROM scopes s
				JOIN usage_events ue
				  ON s.scope_kind = 1
				 AND s.window_start < s.bucket_cutoff
				 AND ue.user_id = s.scope_id
				 AND ue.created_at >= s.window_start
				 AND ue.created_at < s.bucket_cutoff
				UNION ALL
				SELECT s.assignment_id, ue.cost_total
				FROM scopes s
				JOIN usage_events ue
				  ON s.scope_kind = 2
				 AND s.window_start < s.bucket_cutoff
				 AND ue.team_id = s.scope_id
				 AND ue.created_at >= s.window_start
				 AND ue.created_at < s.bucket_cutoff
				UNION ALL
				SELECT s.assignment_id, ue.cost_total
				FROM scopes s
				JOIN usage_events ue
				  ON s.scope_kind = 3
				 AND s.window_start < s.bucket_cutoff
				 AND ue.api_key_id = s.scope_id
				 AND ue.created_at >= s.window_start
				 AND ue.created_at < s.bucket_cutoff
			)
			SELECT w.assignment_id, COALESCE(SUM(p.cost_total), 0)::numeric AS spent,
			       pg_snapshot_xmax(pg_current_snapshot())::text::bigint AS snapshot_xmax,
			       ARRAY(SELECT xid::text::bigint FROM pg_snapshot_xip(pg_current_snapshot()) AS xid) AS snapshot_running
			FROM windows w
			LEFT JOIN parts p ON p.assignment_id = w.assignment_id
			GROUP BY w.assignment_id
			"#,
		)
		.bind(&assignment_ids)
		.bind(&team_ids)
		.bind(&is_pooled_team)
		.bind(window_starts)
		.bind(user_id)
		.bind(&api_key_ids)
		.bind(&budget_ids)
		.fetch_all(pool)
		.await?;
		let snapshot = rows.first().map_or_else(SpendSnapshot::default, |row| SpendSnapshot {
			xmax: u64::try_from(row.snapshot_xmax).unwrap_or(0),
			running: row.snapshot_running.iter().filter_map(|xid| u64::try_from(*xid).ok()).collect(),
		});
		Ok((rows.into_iter().map(|row| (row.assignment_id, row.spent)).collect(), snapshot))
	}

	fn window(budget: &EffectiveBudget) -> (DateTime<Utc>, Option<DateTime<Utc>>) {
		match budget.budget.reset_strategy.as_str() {
			"rolling" => Self::rolling_window(&budget.budget.interval),
			"anchored" => Self::anchored_window(budget.assigned_at, &budget.budget.interval),
			_ => Self::calendar_window(&budget.budget.interval),
		}
	}

	fn rolling_window(interval: &str) -> (DateTime<Utc>, Option<DateTime<Utc>>) {
		let now = Utc::now();
		let days = Self::interval_days(interval);
		if days == 0 {
			return (Utc.timestamp_opt(0, 0).single().unwrap_or(now), None);
		}
		(now - Duration::days(days), None)
	}

	fn anchored_window(assigned_at: DateTime<Utc>, interval: &str) -> (DateTime<Utc>, Option<DateTime<Utc>>) {
		let days = Self::interval_days(interval);
		if days == 0 {
			return (assigned_at, None);
		}
		let elapsed = Utc::now().signed_duration_since(assigned_at).num_days().max(0);
		let periods = elapsed / days;
		let start = assigned_at + Duration::days(periods * days);
		(start, Some(start + Duration::days(days)))
	}

	fn calendar_window(interval: &str) -> (DateTime<Utc>, Option<DateTime<Utc>>) {
		let now = Utc::now();
		let date = now.date_naive();
		let midnight = NaiveTime::from_hms_opt(0, 0, 0).unwrap_or(NaiveTime::MIN);
		match interval {
			"daily" => {
				let start = Utc.from_utc_datetime(&date.and_time(midnight));
				(start, Some(start + Duration::days(1)))
			}
			"weekly" => {
				let start_date = date - Duration::days(i64::from(date.weekday().num_days_from_monday()));
				let start = Utc.from_utc_datetime(&start_date.and_time(midnight));
				(start, Some(start + Duration::days(7)))
			}
			"monthly" => {
				let start_date = date.with_day(1).unwrap_or(date);
				let start = Utc.from_utc_datetime(&start_date.and_time(midnight));
				let next = if start_date.month() == 12 {
					start_date.with_year(start_date.year() + 1).and_then(|d| d.with_month(1))
				} else {
					start_date.with_month(start_date.month() + 1)
				}
				.unwrap_or(start_date);
				(start, Some(Utc.from_utc_datetime(&next.and_time(midnight))))
			}
			_ => (Utc.timestamp_opt(0, 0).single().unwrap_or(now), None),
		}
	}

	fn interval_days(interval: &str) -> i64 {
		match interval {
			"daily" => 1,
			"weekly" => 7,
			"monthly" => 30,
			_ => 0,
		}
	}

	async fn batch_latest_resets(
		pool: &PgPool,
		entries: &[(Uuid, Option<Uuid>, &EffectiveBudget)],
	) -> Result<HashMap<(Uuid, Uuid), DateTime<Utc>>, sqlx::Error> {
		if entries.is_empty() {
			return Ok(HashMap::new());
		}
		let mut subject_keys = Vec::with_capacity(entries.len());
		let mut assignment_ids = Vec::with_capacity(entries.len());
		let mut budget_ids = Vec::with_capacity(entries.len());
		let mut team_ids = Vec::with_capacity(entries.len());
		let mut kinds = Vec::with_capacity(entries.len());
		let mut subject_user_ids = Vec::with_capacity(entries.len());
		for &(subject_key, user_id, budget) in entries {
			subject_keys.push(subject_key);
			assignment_ids.push(budget.assignment_id);
			budget_ids.push(budget.budget.id);
			team_ids.push(budget.team_id.unwrap_or_else(Uuid::nil));
			kinds.push(budget.budget.kind.clone());
			subject_user_ids.push(user_id);
		}
		let rows = sqlx::query_as::<_, BatchResetRow>(
			r#"
			SELECT bw.subject_key, bw.assignment_id, MAX(bre.reset_at) AS reset_at
			FROM UNNEST($1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::uuid[])
			     AS bw(subject_key, assignment_id, budget_id, team_id, kind, subject_user_id)
			JOIN budget_reset_events bre
			  ON (bre.assignment_id = bw.assignment_id AND (bre.user_id IS NULL OR bre.user_id = bw.subject_user_id))
			  OR bre.budget_id = bw.budget_id
			  OR (bre.user_id = bw.subject_user_id AND (bre.kind IS NULL OR bre.kind::text = bw.kind))
			  OR (bre.team_id = bw.team_id AND bw.team_id <> $7 AND (bre.kind IS NULL OR bre.kind::text = bw.kind))
			GROUP BY bw.subject_key, bw.assignment_id
			"#,
		)
		.bind(&subject_keys)
		.bind(&assignment_ids)
		.bind(&budget_ids)
		.bind(&team_ids)
		.bind(&kinds)
		.bind(&subject_user_ids)
		.bind(Uuid::nil())
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|row| ((row.subject_key, row.assignment_id), row.reset_at)).collect())
	}

	async fn batch_spent_by_assignment(
		pool: &PgPool,
		entries: &[(Uuid, Option<Uuid>, &EffectiveBudget, DateTime<Utc>)],
	) -> Result<HashMap<(Uuid, Uuid), Decimal>, sqlx::Error> {
		if entries.is_empty() {
			return Ok(HashMap::new());
		}
		let mut subject_keys = Vec::with_capacity(entries.len());
		let mut assignment_ids = Vec::with_capacity(entries.len());
		let mut team_ids = Vec::with_capacity(entries.len());
		let mut is_pooled_team = Vec::with_capacity(entries.len());
		let mut window_starts = Vec::with_capacity(entries.len());
		let mut subject_user_ids = Vec::with_capacity(entries.len());
		let mut api_key_ids = Vec::with_capacity(entries.len());
		let mut budget_ids = Vec::with_capacity(entries.len());
		for &(subject_key, user_id, budget, window_start) in entries {
			subject_keys.push(subject_key);
			assignment_ids.push(budget.assignment_id);
			team_ids.push(budget.team_id.unwrap_or_else(Uuid::nil));
			is_pooled_team.push(budget.budget.kind == "pooled" && budget.team_id.is_some());
			window_starts.push(window_start);
			subject_user_ids.push(user_id);
			api_key_ids.push(budget.api_key_id);
			budget_ids.push(budget.budget.id);
		}
		let rows = sqlx::query_as::<_, BatchSpentRow>(
			r#"
			WITH windows AS (
				SELECT subject_key, assignment_id, team_id, is_pooled_team, window_start, subject_user_id, api_key_id, budget_id,
				       CASE WHEN date_trunc('hour', window_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' = window_start
				            THEN window_start
				            ELSE (date_trunc('hour', window_start AT TIME ZONE 'UTC') + INTERVAL '1 hour') AT TIME ZONE 'UTC'
				       END AS bucket_cutoff
				FROM UNNEST($1::uuid[], $2::uuid[], $3::uuid[], $4::bool[], $5::timestamptz[], $6::uuid[], $7::uuid[], $8::uuid[])
				     AS bw(subject_key, assignment_id, team_id, is_pooled_team, window_start, subject_user_id, api_key_id, budget_id)
			),
			scopes AS (
				SELECT w.subject_key, w.assignment_id, 3::smallint AS scope_kind, ka.api_key_id AS scope_id, w.window_start, w.bucket_cutoff
				FROM windows w
				JOIN budget_assignments ka ON ka.budget_id = w.budget_id AND ka.api_key_id IS NOT NULL
				WHERE w.api_key_id IS NOT NULL
				UNION ALL
				SELECT w.subject_key, w.assignment_id, 2::smallint, w.team_id, w.window_start, w.bucket_cutoff
				FROM windows w
				WHERE w.api_key_id IS NULL AND w.is_pooled_team
				UNION ALL
				SELECT w.subject_key, w.assignment_id, 1::smallint, w.subject_user_id, w.window_start, w.bucket_cutoff
				FROM windows w
				WHERE w.api_key_id IS NULL AND NOT w.is_pooled_team AND w.subject_user_id IS NOT NULL
			),
			parts AS (
				SELECT s.subject_key, s.assignment_id, b.cost_total
				FROM scopes s
				JOIN usage_spend_buckets b
				  ON b.scope_kind = s.scope_kind
				 AND b.scope_id = s.scope_id
				 AND b.bucket_start >= s.bucket_cutoff
				UNION ALL
				SELECT s.subject_key, s.assignment_id, ue.cost_total
				FROM scopes s
				JOIN usage_events ue
				  ON s.scope_kind = 1
				 AND s.window_start < s.bucket_cutoff
				 AND ue.user_id = s.scope_id
				 AND ue.created_at >= s.window_start
				 AND ue.created_at < s.bucket_cutoff
				UNION ALL
				SELECT s.subject_key, s.assignment_id, ue.cost_total
				FROM scopes s
				JOIN usage_events ue
				  ON s.scope_kind = 2
				 AND s.window_start < s.bucket_cutoff
				 AND ue.team_id = s.scope_id
				 AND ue.created_at >= s.window_start
				 AND ue.created_at < s.bucket_cutoff
				UNION ALL
				SELECT s.subject_key, s.assignment_id, ue.cost_total
				FROM scopes s
				JOIN usage_events ue
				  ON s.scope_kind = 3
				 AND s.window_start < s.bucket_cutoff
				 AND ue.api_key_id = s.scope_id
				 AND ue.created_at >= s.window_start
				 AND ue.created_at < s.bucket_cutoff
			)
			SELECT w.subject_key, w.assignment_id, COALESCE(SUM(p.cost_total), 0)::numeric AS spent
			FROM windows w
			LEFT JOIN parts p ON p.subject_key = w.subject_key AND p.assignment_id = w.assignment_id
			GROUP BY w.subject_key, w.assignment_id
			"#,
		)
		.bind(&subject_keys)
		.bind(&assignment_ids)
		.bind(&team_ids)
		.bind(&is_pooled_team)
		.bind(&window_starts)
		.bind(&subject_user_ids)
		.bind(&api_key_ids)
		.bind(&budget_ids)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|row| ((row.subject_key, row.assignment_id), row.spent)).collect())
	}

	/// Evaluates enabled budgets for up to `limit` active (non-revoked) API keys in constant SQL round-trips (3 queries max).
	///
	/// # Errors
	/// Returns an error when key budgets, resets, or spend cannot be loaded.
	pub async fn evaluate_active_key_budgets(pool: &PgPool, limit: i64) -> Result<Vec<KeyBudgetEvaluation>, sqlx::Error> {
		let rows = sqlx::query_as::<_, ActiveKeyBudgetRow>(
			r#"
			WITH top_keys AS (
				SELECT DISTINCT k.id, k.name, k.team_id
				FROM gateway_api_keys k
				JOIN budget_assignments ba ON ba.api_key_id = k.id
				JOIN budgets b ON b.id = ba.budget_id AND b.is_enabled
				WHERE k.revoked_at IS NULL
				ORDER BY k.id
				LIMIT $1
			)
			SELECT tk.id AS key_id, tk.name AS key_name, tk.team_id AS key_team_id,
			       b.id, b.name, b.description, b.amount, b.kind::text AS kind, b.interval::text AS interval,
			       b.reset_strategy::text AS reset_strategy, b.on_exceed::text AS on_exceed, b.is_enabled, b.created_at, b.updated_at,
			       ba.id AS assignment_id, ba.team_id, ba.user_id, ba.api_key_id, ba.assigned_at
			FROM top_keys tk
			JOIN budget_assignments ba ON ba.api_key_id = tk.id
			JOIN budgets b ON b.id = ba.budget_id AND b.is_enabled
			ORDER BY tk.id, b.name ASC
			"#,
		)
		.bind(limit)
		.fetch_all(pool)
		.await?;
		if rows.is_empty() {
			return Ok(Vec::new());
		}

		let mut key_order: Vec<(Uuid, String, Uuid)> = Vec::new();
		let mut budgets_by_key: HashMap<Uuid, Vec<EffectiveBudget>> = HashMap::new();
		for row in rows {
			if !budgets_by_key.contains_key(&row.key_id) {
				key_order.push((row.key_id, row.key_name, row.key_team_id));
			}
			budgets_by_key.entry(row.key_id).or_default().push(EffectiveBudget {
				budget: Budget {
					id: row.id,
					name: row.name,
					description: row.description,
					amount: row.amount,
					kind: row.kind,
					interval: row.interval,
					reset_strategy: row.reset_strategy,
					on_exceed: row.on_exceed,
					is_enabled: row.is_enabled,
					created_at: row.created_at,
					updated_at: row.updated_at,
				},
				assignment_id: row.assignment_id,
				team_id: row.team_id,
				user_id: row.user_id,
				api_key_id: row.api_key_id,
				assigned_at: row.assigned_at,
			});
		}

		let reset_entries: Vec<(Uuid, Option<Uuid>, &EffectiveBudget)> = key_order
			.iter()
			.flat_map(|(key_id, _, _)| budgets_by_key.get(key_id).into_iter().flatten().map(move |b| (*key_id, None, b)))
			.collect();
		let reset_map = Self::batch_latest_resets(pool, &reset_entries).await?;
		let (windows, spent_entries) = Self::resolve_budget_windows(&reset_entries, &reset_map);
		let spent_map = Self::batch_spent_by_assignment(pool, &spent_entries).await?;

		let mut evaluations = Vec::with_capacity(key_order.len());
		for (key_id, key_name, team_id) in key_order {
			let effective = budgets_by_key.remove(&key_id).unwrap_or_default();
			let budgets = effective
				.into_iter()
				.map(|budget| {
					let (window_start, resets_at) = windows[&(key_id, budget.assignment_id)];
					let spent = spent_map.get(&(key_id, budget.assignment_id)).copied().unwrap_or(Decimal::ZERO);
					Self::build_effective_response(budget, spent, window_start, resets_at)
				})
				.collect();
			evaluations.push(KeyBudgetEvaluation {
				key_id,
				key_name,
				team_id,
				budgets,
			});
		}
		Ok(evaluations)
	}

	fn resolve_budget_windows<'a>(
		reset_entries: &[(Uuid, Option<Uuid>, &'a EffectiveBudget)],
		reset_map: &HashMap<(Uuid, Uuid), DateTime<Utc>>,
	) -> (BudgetWindowMap, Vec<SpentEntry<'a>>) {
		let mut windows = HashMap::with_capacity(reset_entries.len());
		let mut spent_entries = Vec::with_capacity(reset_entries.len());
		for &(subject_key, subject_user, budget) in reset_entries {
			let (base_start, resets_at) = Self::window(budget);
			let window_start = reset_map
				.get(&(subject_key, budget.assignment_id))
				.copied()
				.filter(|reset_at| *reset_at > base_start)
				.unwrap_or(base_start);
			windows.insert((subject_key, budget.assignment_id), (window_start, resets_at));
			spent_entries.push((subject_key, subject_user, budget, window_start));
		}
		(windows, spent_entries)
	}

	fn build_effective_response(budget: EffectiveBudget, spent: Decimal, window_start: DateTime<Utc>, resets_at: Option<DateTime<Utc>>) -> EffectiveBudgetResponse {
		EffectiveBudgetResponse {
			amount: budget.budget.amount,
			spent,
			remaining: (budget.budget.amount - spent).max(Decimal::ZERO),
			window_start,
			resets_at,
			on_exceed: budget.budget.on_exceed.clone(),
			exhausted: spent >= budget.budget.amount,
			assignment_id: budget.assignment_id,
			team_id: budget.team_id,
			user_id: budget.user_id,
			api_key_id: budget.api_key_id,
			budget: BudgetResponse::from(budget.budget),
		}
	}

	pub async fn user_overview(pool: &PgPool, page: &PageQuery, search: Option<&str>) -> Result<Page<UserBudgetOverviewResponse>, sqlx::Error> {
		let pagination = Self::pagination(page);
		let search = Self::search_pattern(search);
		let users = sqlx::query_as::<_, BudgetUserRow>(
			r#"
			SELECT u.id, u.email, u.username
			FROM users u
			WHERE (
				$1::text IS NULL
				OR u.username ILIKE $1 ESCAPE '\'
				OR u.email ILIKE $1 ESCAPE '\'
				OR EXISTS (
					SELECT 1
					FROM team_members tm
					JOIN teams t ON t.id = tm.team_id
					WHERE tm.user_id = u.id AND t.name ILIKE $1 ESCAPE '\'
				)
			)
			ORDER BY u.username ASC, u.email ASC
			LIMIT $2 OFFSET $3
			"#,
		)
		.bind(search.as_deref())
		.bind(pagination.limit)
		.bind(pagination.offset)
		.fetch_all(pool)
		.await?;
		let has_more = users.len() > pagination.page_size;
		let users: Vec<BudgetUserRow> = users.into_iter().take(pagination.page_size).collect();
		if users.is_empty() {
			return Ok(Page { has_more: false, items: Vec::new() });
		}

		let user_ids: Vec<Uuid> = users.iter().map(|u| u.id).collect();
		let mut all_budgets = Self::budgets_for_all_users(pool, &user_ids).await?;
		let mut all_teams = Self::teams_for_all_users(pool, &user_ids).await?;

		let reset_entries: Vec<(Uuid, Option<Uuid>, &EffectiveBudget)> = users
			.iter()
			.flat_map(|user| all_budgets.get(&user.id).into_iter().flatten().map(move |b| (user.id, Some(user.id), b)))
			.collect();
		let reset_map = Self::batch_latest_resets(pool, &reset_entries).await?;
		let (windows, spent_entries) = Self::resolve_budget_windows(&reset_entries, &reset_map);
		let spent_map = Self::batch_spent_by_assignment(pool, &spent_entries).await?;

		let mut rows = Vec::with_capacity(users.len());
		let mut any_blocked = false;
		let mut blocked_flags = Vec::with_capacity(users.len());
		for user in users {
			let effective = all_budgets.remove(&user.id).unwrap_or_default();
			let teams = all_teams.remove(&user.id).unwrap_or_default();
			let budget_responses: Vec<EffectiveBudgetResponse> = effective
				.into_iter()
				.map(|budget| {
					let (window_start, resets_at) = windows[&(user.id, budget.assignment_id)];
					let spent = spent_map.get(&(user.id, budget.assignment_id)).copied().unwrap_or(Decimal::ZERO);
					Self::build_effective_response(budget, spent, window_start, resets_at)
				})
				.collect();
			let should_block = budget_responses.iter().any(|b| b.exhausted && b.on_exceed == "block");
			let should_warn = budget_responses.iter().any(|b| b.exhausted && b.on_exceed == "warn");
			any_blocked |= should_block;
			blocked_flags.push(should_block);
			let decision = if should_block { "block" } else if should_warn { "warn" } else { "allow" };
			let total_spent = budget_responses.iter().map(|b| b.spent).sum();
			let total_remaining = budget_responses.iter().map(|b| b.remaining).sum();
			rows.push(UserBudgetOverviewResponse {
				user_id: user.id,
				user_label: if user.username.is_empty() { user.email } else { user.username },
				teams,
				budgets: budget_responses,
				spent: total_spent,
				remaining: total_remaining,
				decision: decision.to_string(),
				blocked_model_ids: Vec::new(),
			});
		}
		if any_blocked {
			let priced_model_ids = ModelPricing::priced_model_ids(pool).await?;
			for (row, is_blocked) in rows.iter_mut().zip(blocked_flags) {
				if is_blocked {
					row.blocked_model_ids = priced_model_ids.clone();
				}
			}
		}
		Ok(Page { has_more, items: rows })
	}

	async fn budgets_for_all_users(pool: &PgPool, user_ids: &[Uuid]) -> Result<HashMap<Uuid, Vec<EffectiveBudget>>, sqlx::Error> {
		let rows = sqlx::query_as::<_, UserEffectiveBudgetRow>(
			r#"
			SELECT u.id AS target_user_id,
			       b.id, b.name, b.description, b.amount, b.kind::text AS kind, b.interval::text AS interval,
			       b.reset_strategy::text AS reset_strategy, b.on_exceed::text AS on_exceed, b.is_enabled, b.created_at, b.updated_at,
			       ba.id AS assignment_id, ba.team_id, ba.user_id, ba.assigned_at
			FROM UNNEST($1::uuid[]) AS u(id)
			JOIN budget_assignments ba ON (
			    ba.user_id = u.id
			    OR EXISTS (
			        SELECT 1 FROM team_members tm
			        WHERE tm.team_id = ba.team_id AND tm.user_id = u.id
			    )
			)
			JOIN budgets b ON b.id = ba.budget_id
			WHERE b.is_enabled = true
			ORDER BY u.id, b.name ASC
			"#,
		)
		.bind(user_ids)
		.fetch_all(pool)
		.await?;
		let mut map: HashMap<Uuid, Vec<EffectiveBudget>> = HashMap::new();
		for row in rows {
			let budget = EffectiveBudget {
				budget: Budget {
					id: row.id,
					name: row.name,
					description: row.description,
					amount: row.amount,
					kind: row.kind,
					interval: row.interval,
					reset_strategy: row.reset_strategy,
					on_exceed: row.on_exceed,
					is_enabled: row.is_enabled,
					created_at: row.created_at,
					updated_at: row.updated_at,
				},
				assignment_id: row.assignment_id,
				team_id: row.team_id,
				user_id: row.user_id,
				api_key_id: None,
				assigned_at: row.assigned_at,
			};
			map.entry(row.target_user_id).or_default().push(budget);
		}
		Ok(map)
	}

	async fn teams_for_all_users(pool: &PgPool, user_ids: &[Uuid]) -> Result<HashMap<Uuid, Vec<BudgetTeamSummaryResponse>>, sqlx::Error> {
		let rows = sqlx::query_as::<_, UserTeamRow>(
			r#"
			SELECT tm.user_id, t.id, t.name, t.is_default
			FROM team_members tm
			JOIN teams t ON t.id = tm.team_id
			WHERE tm.user_id = ANY($1)
			ORDER BY tm.user_id, t.is_default DESC, t.name ASC
			"#,
		)
		.bind(user_ids)
		.fetch_all(pool)
		.await?;
		let mut map: HashMap<Uuid, Vec<BudgetTeamSummaryResponse>> = HashMap::new();
		for row in rows {
			map.entry(row.user_id).or_default().push(BudgetTeamSummaryResponse { id: row.id, name: row.name, is_default: row.is_default });
		}
		Ok(map)
	}

	#[allow(clippy::too_many_lines)]
	pub async fn team_overview(pool: &PgPool) -> Result<Vec<TeamBudgetOverviewResponse>, sqlx::Error> {
		let rows = sqlx::query_as::<_, TeamBudgetRow>(
			r#"
			SELECT t.id AS team_id, t.name AS team_name, COUNT(tm.user_id)::bigint AS member_count,
			       ba.id AS assignment_id, b.id AS budget_id, b.name AS budget_name, b.description, b.amount,
			       b.kind::text AS kind, b.interval::text AS interval, b.reset_strategy::text AS reset_strategy,
			       b.on_exceed::text AS on_exceed, b.is_enabled, b.created_at, b.updated_at, ba.assigned_at
			FROM teams t
			LEFT JOIN team_members tm ON tm.team_id = t.id
			JOIN budget_assignments ba ON ba.team_id = t.id
			JOIN budgets b ON b.id = ba.budget_id
			WHERE b.is_enabled = true
			GROUP BY t.id, t.name, ba.id, b.id, ba.assigned_at
			ORDER BY t.name ASC, b.name ASC
			"#,
		)
		.fetch_all(pool)
		.await?;
		if rows.is_empty() {
			return Ok(Vec::new());
		}
		let effective_budgets: Vec<EffectiveBudget> = rows
			.iter()
			.map(|row| EffectiveBudget {
				budget: Budget {
					id: row.budget_id,
					name: row.budget_name.clone(),
					description: row.description.clone(),
					amount: row.amount,
					kind: row.kind.clone(),
					interval: row.interval.clone(),
					reset_strategy: row.reset_strategy.clone(),
					on_exceed: row.on_exceed.clone(),
					is_enabled: row.is_enabled,
					created_at: row.created_at,
					updated_at: row.updated_at,
				},
				assignment_id: row.assignment_id,
				team_id: Some(row.team_id),
				user_id: None,
				api_key_id: None,
				assigned_at: row.assigned_at,
			})
			.collect();
		let window_resets = Self::batch_team_window_resets(pool, &effective_budgets).await?;
		let mut window_starts: Vec<DateTime<Utc>> = Vec::with_capacity(effective_budgets.len());
		let mut resets_at_vec: Vec<Option<DateTime<Utc>>> = Vec::with_capacity(effective_budgets.len());
		for budget in &effective_budgets {
			let (base_window, resets) = Self::window(budget);
			let window_start = window_resets
				.get(&budget.assignment_id)
				.and_then(|r| *r)
				.filter(|reset| *reset > base_window)
				.unwrap_or(base_window);
			window_starts.push(window_start);
			resets_at_vec.push(resets);
		}
		let member_spent = Self::batch_team_member_spent(pool, &effective_budgets, &window_starts).await?;
		let mut overview = Vec::<TeamBudgetOverviewResponse>::new();
		for (index, (row, effective)) in rows.into_iter().zip(effective_budgets).enumerate() {
			let window_start = window_starts[index];
			let resets_at = resets_at_vec[index];
			let per_member_spends: Vec<Decimal> = member_spent
				.get(&effective.assignment_id)
				.map(|map| map.values().copied().collect())
				.unwrap_or_default();
			let (spent, remaining, exhausted_users) = if effective.budget.kind == "per_user" {
				let per_user_amount = effective.budget.amount;
				let exhausted = per_member_spends.iter().filter(|&&s| s >= per_user_amount).count() as i64;
				let total_spent: Decimal = per_member_spends.iter().copied().sum();
				let total_remaining = (per_user_amount * Decimal::from(row.member_count) - total_spent).max(Decimal::ZERO);
				(total_spent, total_remaining, exhausted)
			} else {
				let total_spent: Decimal = per_member_spends.iter().copied().sum();
				let total_remaining = (effective.budget.amount - total_spent).max(Decimal::ZERO);
				let exhausted = if total_spent >= effective.budget.amount && row.member_count > 0 { row.member_count } else { 0 };
				(total_spent, total_remaining, exhausted)
			};
			let assignment = TeamBudgetAssignmentOverviewResponse {
				assignment_id: effective.assignment_id,
				budget: BudgetResponse::from(effective.budget),
				spent,
				remaining,
				window_start,
				resets_at,
				affected_users: row.member_count,
				exhausted_users,
			};
			if let Some(existing) = overview.iter_mut().find(|team| team.team_id == row.team_id) {
				existing.spent += assignment.spent;
				existing.remaining += assignment.remaining;
				existing.exhausted_count += assignment.exhausted_users;
				existing.budgets.push(assignment);
			} else {
				overview.push(TeamBudgetOverviewResponse {
					team_id: row.team_id,
					team_name: row.team_name,
					member_count: row.member_count,
					spent: assignment.spent,
					remaining: assignment.remaining,
					exhausted_count: assignment.exhausted_users,
					budgets: vec![assignment],
				});
			}
		}
		Ok(overview)
	}

	async fn batch_team_window_resets(pool: &PgPool, budgets: &[EffectiveBudget]) -> Result<HashMap<Uuid, Option<DateTime<Utc>>>, sqlx::Error> {
		let mut assignment_ids = Vec::with_capacity(budgets.len());
		let mut budget_ids = Vec::with_capacity(budgets.len());
		let mut team_ids = Vec::with_capacity(budgets.len());
		let mut kinds = Vec::with_capacity(budgets.len());
		for budget in budgets {
			assignment_ids.push(budget.assignment_id);
			budget_ids.push(budget.budget.id);
			team_ids.push(budget.team_id.unwrap_or_else(Uuid::nil));
			kinds.push(budget.budget.kind.clone());
		}
		let rows = sqlx::query_as::<_, TeamWindowResetRow>(
			r#"
			SELECT bw.assignment_id, MAX(bre.reset_at) AS reset_at
			FROM UNNEST($1::uuid[], $2::uuid[], $3::uuid[], $4::text[]) AS bw(assignment_id, budget_id, team_id, kind)
			LEFT JOIN budget_reset_events bre
			  ON (bre.assignment_id = bw.assignment_id AND bre.user_id IS NULL)
			  OR bre.budget_id = bw.budget_id
			  OR (bre.team_id = bw.team_id AND bw.team_id <> $5 AND (bre.kind IS NULL OR bre.kind::text = bw.kind))
			GROUP BY bw.assignment_id
			"#,
		)
		.bind(&assignment_ids)
		.bind(&budget_ids)
		.bind(&team_ids)
		.bind(&kinds)
		.bind(Uuid::nil())
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|row| (row.assignment_id, row.reset_at)).collect())
	}

	async fn batch_team_member_spent(
		pool: &PgPool,
		budgets: &[EffectiveBudget],
		window_starts: &[DateTime<Utc>],
	) -> Result<HashMap<Uuid, HashMap<Uuid, Decimal>>, sqlx::Error> {
		if budgets.is_empty() {
			return Ok(HashMap::new());
		}
		let mut assignment_ids = Vec::with_capacity(budgets.len());
		let mut team_ids = Vec::with_capacity(budgets.len());
		for budget in budgets {
			assignment_ids.push(budget.assignment_id);
			team_ids.push(budget.team_id.unwrap_or_else(Uuid::nil));
		}
		let rows = sqlx::query_as::<_, TeamMemberSpentRow>(
			r#"
			SELECT bw.assignment_id, tm.user_id AS member_user_id, COALESCE(SUM(ue.cost_total), 0)::numeric AS spent
			FROM UNNEST($1::uuid[], $2::uuid[], $3::timestamptz[]) AS bw(assignment_id, team_id, window_start)
			JOIN team_members tm ON tm.team_id = bw.team_id
			LEFT JOIN usage_events ue ON ue.user_id = tm.user_id AND ue.created_at >= bw.window_start
			GROUP BY bw.assignment_id, tm.user_id
			"#,
		)
		.bind(&assignment_ids)
		.bind(&team_ids)
		.bind(window_starts)
		.fetch_all(pool)
		.await?;
		let mut map: HashMap<Uuid, HashMap<Uuid, Decimal>> = HashMap::new();
		for row in rows {
			map.entry(row.assignment_id).or_default().insert(row.member_user_id, row.spent);
		}
		Ok(map)
	}

	pub async fn reset(pool: &PgPool, req: &BudgetResetRequest, created_by: &Uuid) -> Result<BudgetResetEventResponse, sqlx::Error> {
		let row = sqlx::query_as::<_, BudgetResetEventResponse>(
			r#"
			WITH inserted AS (
			    INSERT INTO budget_reset_events (assignment_id, budget_id, team_id, user_id, kind, reason, created_by)
			    VALUES ($1, $2, $3, $4, $5::budget_kind, $6, $7)
			    RETURNING id, assignment_id, budget_id, team_id, user_id, kind::text AS kind, reason, reset_at, created_by
			)
			SELECT i.id, i.assignment_id, i.budget_id, b.name AS budget_name,
			       i.team_id, t.name AS team_name,
			       i.user_id, COALESCE(u.username, u.email) AS user_label,
			       i.kind, i.reason, i.reset_at, i.created_by,
			       COALESCE(admin_user.username, admin_user.email) AS created_by_label
			FROM inserted i
			LEFT JOIN budget_assignments ba ON ba.id = i.assignment_id
			LEFT JOIN budgets b ON b.id = COALESCE(i.budget_id, ba.budget_id)
			LEFT JOIN teams t ON t.id = i.team_id
			LEFT JOIN users u ON u.id = i.user_id
			LEFT JOIN users admin_user ON admin_user.id = i.created_by
			"#,
		)
		.bind(req.assignment_id)
		.bind(req.budget_id)
		.bind(req.team_id)
		.bind(req.user_id)
		.bind(req.kind.as_deref())
		.bind(req.reason.as_deref().filter(|reason| !reason.trim().is_empty()))
		.bind(created_by)
		.fetch_one(pool)
		.await?;
		crate::types::gateway::cache::invalidate_budgets();
		Ok(row)
	}

	pub async fn reset_history(pool: &PgPool) -> Result<Vec<BudgetResetEventResponse>, sqlx::Error> {
		sqlx::query_as::<_, BudgetResetEventResponse>(
			r#"
			SELECT bre.id, bre.assignment_id, bre.budget_id, b.name AS budget_name,
			       bre.team_id, t.name AS team_name,
			       bre.user_id, COALESCE(u.username, u.email) AS user_label,
			       bre.kind::text AS kind, bre.reason, bre.reset_at, bre.created_by,
			       COALESCE(admin_user.username, admin_user.email) AS created_by_label
			FROM budget_reset_events bre
			LEFT JOIN budget_assignments ba ON ba.id = bre.assignment_id
			LEFT JOIN budgets b ON b.id = COALESCE(bre.budget_id, ba.budget_id)
			LEFT JOIN teams t ON t.id = bre.team_id
			LEFT JOIN users u ON u.id = bre.user_id
			LEFT JOIN users admin_user ON admin_user.id = bre.created_by
			ORDER BY bre.reset_at DESC
			LIMIT 100
			"#,
		)
		.fetch_all(pool)
		.await
	}

	/// Sets the team's legacy budget and its budget assignment, and audits the change, in one transaction.
	///
	/// # Errors
	///
	/// Returns an error when the team, the budget or the audit row cannot be stored; nothing is changed then.
	pub async fn replace_team_budget_from_legacy(pool: &PgPool, actor_id: &Uuid, team_id: &Uuid, budget_id: Option<Uuid>) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;
		let before = Self::team_budget_ids(&mut tx, team_id).await?;
		let updated = sqlx::query("UPDATE teams SET budget_id = $2, updated_at = NOW() WHERE id = $1")
			.bind(team_id)
			.bind(budget_id)
			.execute(&mut *tx)
			.await?;
		if updated.rows_affected() == 0 {
			return Err(sqlx::Error::RowNotFound);
		}
		match budget_id {
			None => {
				sqlx::query("DELETE FROM budget_assignments WHERE team_id = $1").bind(team_id).execute(&mut *tx).await?;
			}
			Some(budget_id) => {
				let kind: Option<String> = sqlx::query_scalar("SELECT kind::text FROM budgets WHERE id = $1").bind(budget_id).fetch_optional(&mut *tx).await?;
				let kind = kind.ok_or(sqlx::Error::RowNotFound)?;
				Self::assign_to_team_in(&mut tx, budget_id, &kind, team_id).await?;
			}
		}
		Self::audit_team_budget(&mut tx, actor_id, team_id, &before).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_budgets();
		Ok(())
	}
}
