//! Guard rules: what is checked, what happens on a hit, and who a rule applies to.

use super::GuardError;
use crate::logging::AuditLog;
use crate::types::{AssignmentKind, AssignmentTarget, AssignmentsResponse, AuditEntry, ReplaceAssignmentsRequest};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::types::Json;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

pub const AUDIT_GUARD_RULE_TARGET: &str = "guard_rule";
const EVENT_GUARD_RULE_CREATED: &str = "guard.rule.created";
const EVENT_GUARD_RULE_UPDATED: &str = "guard.rule.updated";
const EVENT_GUARD_RULE_DELETED: &str = "guard.rule.deleted";
const EVENT_GUARD_RULE_ASSIGNMENTS_UPDATED: &str = "guard.rule.assignments_updated";

/// Enforce acts on a hit; monitor only records it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum GuardMode {
	Enforce,
	Monitor,
}

/// What a rule does when its check fails or times out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum GuardOnError {
	Allow,
	Block,
}

/// Where a request came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum GuardSource {
	WebChat,
	Gateway,
}

impl GuardSource {
	#[must_use]
	pub const fn as_str(self) -> &'static str {
		match self {
			Self::WebChat => "web_chat",
			Self::Gateway => "gateway",
		}
	}
}

/// What a rule checks: the prompt (`input`). Checking answers (`output`) is prepared for but not offered yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum GuardStage {
	Input,
}

impl GuardStage {
	#[must_use]
	pub const fn as_str(self) -> &'static str {
		match self {
			Self::Input => "input",
		}
	}
}

/// The admin's description of what a rule catches; it becomes the check model's instructions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardPolicy {
	pub description: String,
	#[serde(default)]
	pub positive_examples: Vec<String>,
	#[serde(default)]
	pub negative_examples: Vec<String>,
	/// When set, the check also names which of these categories matched.
	#[serde(default)]
	pub categories: Vec<String>,
}

/// Checks a prompt and scores how well it matches (0–1).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum GuardTrigger {
	/// A decision model or a chat model with structured output judges the prompt against the policy.
	Classifier { model_id: Uuid, policy: GuardPolicy, threshold: f64 },
}

impl GuardTrigger {
	#[must_use]
	pub const fn kind(&self) -> &'static str {
		match self {
			Self::Classifier { .. } => "classifier",
		}
	}
}

/// What happens when a rule matches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum GuardAction {
	/// Refuses the request; `message` replaces the default block message.
	Block {
		#[serde(default)]
		message: Option<String>,
	},
	LogOnly,
}

impl GuardAction {
	#[must_use]
	pub const fn kind(&self) -> &'static str {
		match self {
			Self::Block { .. } => "block",
			Self::LogOnly => "log_only",
		}
	}

	/// Higher wins when several rules match.
	#[must_use]
	pub const fn severity(&self) -> u8 {
		match self {
			Self::Block { .. } => 2,
			Self::LogOnly => 0,
		}
	}
}

const fn yes() -> bool {
	true
}
const fn monitor() -> GuardMode {
	GuardMode::Monitor
}
const fn default_timeout() -> i32 {
	3000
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
	/// Any one matching trigger makes the rule match.
	pub triggers: Vec<GuardTrigger>,
	pub action: GuardAction,
	/// Defaults to block for block rules (fail closed) and allow otherwise.
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub on_error: Option<GuardOnError>,
	#[serde(default = "default_timeout")]
	pub timeout_ms: i32,
	#[serde(default = "all_sources")]
	pub applies_to: Vec<GuardSource>,
	#[serde(default = "yes")]
	pub show_reason_to_user: bool,
}

impl GuardRuleInput {
	/// Checks everything that needs no database; models are checked by [`GuardRuleInput::validate`].
	///
	/// # Errors
	///
	/// Returns the first problem found.
	pub fn validate_shape(&self) -> Result<(), GuardError> {
		if self.name.trim().is_empty() {
			return Err(GuardError::InvalidName);
		}
		if self.triggers.is_empty() {
			return Err(GuardError::NoTrigger);
		}
		if !(100..=30_000).contains(&self.timeout_ms) {
			return Err(GuardError::TimeoutRange);
		}
		if self.applies_to.is_empty() {
			return Err(GuardError::InvalidSource);
		}
		for trigger in &self.triggers {
			let GuardTrigger::Classifier { policy, threshold, .. } = trigger;
			if !(0.0..=1.0).contains(threshold) {
				return Err(GuardError::ThresholdRange);
			}
			if policy.description.trim().is_empty() {
				return Err(GuardError::InvalidPolicy);
			}
		}
		Ok(())
	}

	/// Checks the rule and that every check model can be used.
	///
	/// # Errors
	///
	/// Returns the first problem found.
	pub async fn validate(&self, pool: &PgPool) -> Result<(), GuardError> {
		self.validate_shape()?;
		for GuardTrigger::Classifier { model_id, .. } in &self.triggers {
			super::classifier::strategy_for(pool, model_id).await?;
		}
		Ok(())
	}

	fn on_error_or_default(&self) -> GuardOnError {
		self.on_error.unwrap_or(match self.action {
			GuardAction::Block { .. } => GuardOnError::Block,
			GuardAction::LogOnly => GuardOnError::Allow,
		})
	}

	/// The rule this draft would be once saved, for testing it unsaved.
	#[must_use]
	pub fn into_draft(self) -> GuardRule {
		let now = Utc::now();
		GuardRule {
			id: Uuid::nil(),
			on_error: self.on_error_or_default(),
			name: self.name,
			description: self.description,
			enabled: self.enabled,
			mode: self.mode,
			priority: self.priority,
			triggers: Json(self.triggers),
			action: Json(self.action),
			timeout_ms: self.timeout_ms,
			applies_to: self.applies_to,
			show_reason_to_user: self.show_reason_to_user,
			stage: GuardStage::Input,
			version: 0,
			created_at: now,
			updated_at: now,
		}
	}
}

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardRule {
	pub id: Uuid,
	pub name: String,
	pub description: Option<String>,
	pub enabled: bool,
	pub mode: GuardMode,
	pub priority: i32,
	#[cfg_attr(test, ts(as = "Vec<GuardTrigger>"))]
	pub triggers: Json<Vec<GuardTrigger>>,
	#[cfg_attr(test, ts(as = "GuardAction"))]
	pub action: Json<GuardAction>,
	pub on_error: GuardOnError,
	pub timeout_ms: i32,
	pub applies_to: Vec<GuardSource>,
	pub show_reason_to_user: bool,
	pub stage: GuardStage,
	/// Bumped on every change, so an event names the rule as it was.
	pub version: i32,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

/// Who a request is for; web chat has a user, a gateway request a key, its team and usually its owner.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardSubject {
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub user_id: Option<Uuid>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub team_id: Option<Uuid>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub api_key_id: Option<Uuid>,
}

macro_rules! rule_columns {
	() => {
		"id, name, description, enabled, mode, priority, triggers, action, on_error, timeout_ms, applies_to, show_reason_to_user, stage, version, created_at, updated_at"
	};
}

impl GuardRule {
	pub const ASSIGNMENT_KINDS: [AssignmentKind; 4] = [AssignmentKind::Everyone, AssignmentKind::Team, AssignmentKind::User, AssignmentKind::Key];

	/// Every rule, highest priority first.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn list(pool: &PgPool) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as(concat!("SELECT ", rule_columns!(), " FROM guard_rules ORDER BY priority DESC, created_at"))
			.fetch_all(pool)
			.await
	}

	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn find(pool: &PgPool, id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as(concat!("SELECT ", rule_columns!(), " FROM guard_rules WHERE id = $1"))
			.bind(id)
			.fetch_optional(pool)
			.await
	}

	/// The given rules, highest priority first; unknown IDs are left out.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn find_many(pool: &PgPool, ids: &[Uuid]) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as(concat!(
			"SELECT ",
			rule_columns!(),
			" FROM guard_rules WHERE id = ANY($1) ORDER BY priority DESC, created_at"
		))
		.bind(ids)
		.fetch_all(pool)
		.await
	}

	/// The enabled rules of `stage` for requests from `source` that apply to `subject`, highest priority first.
	/// Without a team, a user's rules include those of all their teams.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn active_for(pool: &PgPool, subject: &GuardSubject, source: GuardSource, stage: GuardStage) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as(concat!(
			r#"
			SELECT "#,
			rule_columns!(),
			r#" FROM guard_rules r
			WHERE r.enabled AND r.stage = $1 AND $2 = ANY(r.applies_to)
			  AND EXISTS (
			    SELECT 1 FROM guard_rule_assignments a
			    WHERE a.rule_id = r.id AND (
			      num_nonnulls(a.user_id, a.team_id, a.api_key_id) = 0
			      OR a.user_id = $3
			      OR a.api_key_id = $5
			      OR a.team_id = $4
			      OR ($4 IS NULL AND a.team_id IN (SELECT team_id FROM team_members WHERE user_id = $3))
			    )
			  )
			ORDER BY r.priority DESC, r.created_at
			"#
		))
		.bind(stage.as_str())
		.bind(source.as_str())
		.bind(subject.user_id)
		.bind(subject.team_id)
		.bind(subject.api_key_id)
		.fetch_all(pool)
		.await
	}

	async fn audit(tx: &mut Transaction<'_, Postgres>, event: &str, actor_id: &Uuid, rule_id: &Uuid, metadata: serde_json::Value) -> Result<(), sqlx::Error> {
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
		let rule: Self = sqlx::query_as(concat!(
			r#"
			INSERT INTO guard_rules (name, description, enabled, mode, priority, triggers, action, on_error, timeout_ms, applies_to, show_reason_to_user)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
			RETURNING "#,
			rule_columns!(),
			r#"
			"#
		))
		.bind(input.name.trim())
		.bind(input.description.as_deref().map(str::trim).filter(|s| !s.is_empty()))
		.bind(input.enabled)
		.bind(input.mode)
		.bind(input.priority)
		.bind(Json(&input.triggers))
		.bind(Json(&input.action))
		.bind(input.on_error_or_default())
		.bind(input.timeout_ms)
		.bind(&input.applies_to)
		.bind(input.show_reason_to_user)
		.fetch_one(&mut *tx)
		.await?;
		Self::audit(&mut tx, EVENT_GUARD_RULE_CREATED, actor_id, &rule.id, json!({ "after": rule })).await?;
		tx.commit().await?;
		Ok(rule)
	}

	/// Replaces a rule's settings, bumps its version and audits the change in one transaction.
	///
	/// # Errors
	///
	/// Returns the database error; nothing is changed then.
	pub async fn update(&self, pool: &PgPool, actor_id: &Uuid, input: &GuardRuleInput) -> Result<Self, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let rule: Self = sqlx::query_as(concat!(
			r#"
			UPDATE guard_rules
			SET name = $2, description = $3, enabled = $4, mode = $5, priority = $6, triggers = $7, action = $8,
			    on_error = $9, timeout_ms = $10, applies_to = $11, show_reason_to_user = $12, version = version + 1, updated_at = NOW()
			WHERE id = $1
			RETURNING "#,
			rule_columns!(),
			r#"
			"#
		))
		.bind(self.id)
		.bind(input.name.trim())
		.bind(input.description.as_deref().map(str::trim).filter(|s| !s.is_empty()))
		.bind(input.enabled)
		.bind(input.mode)
		.bind(input.priority)
		.bind(Json(&input.triggers))
		.bind(Json(&input.action))
		.bind(input.on_error_or_default())
		.bind(input.timeout_ms)
		.bind(&input.applies_to)
		.bind(input.show_reason_to_user)
		.fetch_one(&mut *tx)
		.await?;
		Self::audit(&mut tx, EVENT_GUARD_RULE_UPDATED, actor_id, &rule.id, json!({ "before": self, "after": rule })).await?;
		tx.commit().await?;
		Ok(rule)
	}

	/// Deletes a rule with its assignments and audits it in one transaction; its events stay without the rule.
	///
	/// # Errors
	///
	/// Returns the database error; nothing is changed then.
	pub async fn delete(&self, pool: &PgPool, actor_id: &Uuid) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query("DELETE FROM guard_rules WHERE id = $1").bind(self.id).execute(&mut *tx).await?;
		Self::audit(&mut tx, EVENT_GUARD_RULE_DELETED, actor_id, &self.id, json!({ "before": self })).await?;
		tx.commit().await
	}

	/// Who the rule applies to, oldest first.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn assignments(pool: &PgPool, rule_id: &Uuid) -> Result<AssignmentsResponse, sqlx::Error> {
		let rows: Vec<(String, Option<Uuid>, Option<String>)> = sqlx::query_as(
			r#"
			SELECT CASE WHEN a.team_id IS NOT NULL THEN 'team' WHEN a.user_id IS NOT NULL THEN 'user'
			            WHEN a.api_key_id IS NOT NULL THEN 'key' ELSE 'everyone' END,
			       COALESCE(a.team_id, a.user_id, a.api_key_id),
			       COALESCE(t.name, u.username, u.email, k.name)
			FROM guard_rule_assignments a
			LEFT JOIN teams t ON t.id = a.team_id
			LEFT JOIN users u ON u.id = a.user_id
			LEFT JOIN gateway_api_keys k ON k.id = a.api_key_id
			WHERE a.rule_id = $1
			ORDER BY a.assigned_at
			"#,
		)
		.bind(rule_id)
		.fetch_all(pool)
		.await?;
		Ok(AssignmentsResponse {
			kinds: Self::ASSIGNMENT_KINDS.to_vec(),
			single: false,
			roles: Vec::new(),
			targets: rows
				.into_iter()
				.map(|(kind, id, label)| AssignmentTarget {
					kind: AssignmentKind::from_stored(&kind),
					id,
					label: label.unwrap_or_default(),
					inherited: false,
					owner: false,
					role: None,
				})
				.collect(),
		})
	}

	/// Makes the request's targets the rule's only targets and audits the change in one transaction.
	///
	/// # Errors
	///
	/// Returns the database error (a foreign key violation for a target that does not exist); nothing is changed then.
	pub async fn replace_assignments(&self, pool: &PgPool, actor_id: &Uuid, req: &ReplaceAssignmentsRequest) -> Result<(), sqlx::Error> {
		let everyone = req.targets.iter().any(|target| target.kind == AssignmentKind::Everyone);
		let (teams, users, keys) = (req.ids(AssignmentKind::Team), req.ids(AssignmentKind::User), req.ids(AssignmentKind::Key));
		let mut tx = pool.begin().await?;
		sqlx::query("DELETE FROM guard_rule_assignments WHERE rule_id = $1")
			.bind(self.id)
			.execute(&mut *tx)
			.await?;
		if everyone {
			sqlx::query("INSERT INTO guard_rule_assignments (rule_id) VALUES ($1)")
				.bind(self.id)
				.execute(&mut *tx)
				.await?;
		}
		sqlx::query("INSERT INTO guard_rule_assignments (rule_id, team_id) SELECT $1, unnest($2::uuid[])")
			.bind(self.id)
			.bind(&teams)
			.execute(&mut *tx)
			.await?;
		sqlx::query("INSERT INTO guard_rule_assignments (rule_id, user_id) SELECT $1, unnest($2::uuid[])")
			.bind(self.id)
			.bind(&users)
			.execute(&mut *tx)
			.await?;
		sqlx::query("INSERT INTO guard_rule_assignments (rule_id, api_key_id) SELECT $1, unnest($2::uuid[])")
			.bind(self.id)
			.bind(&keys)
			.execute(&mut *tx)
			.await?;
		let metadata = json!({ "after": { "everyone": everyone, "team_ids": teams, "user_ids": users, "api_key_ids": keys } });
		Self::audit(&mut tx, EVENT_GUARD_RULE_ASSIGNMENTS_UPDATED, actor_id, &self.id, metadata).await?;
		tx.commit().await
	}
}
