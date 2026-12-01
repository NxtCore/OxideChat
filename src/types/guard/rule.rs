//! Guard rules: what is checked, what happens on a hit, and who a rule applies to.

use super::GuardError;
use crate::logging::AuditLog;
use crate::types::flow::{DecisionPolicy, FlowError, FlowGraph, FlowLimits, FlowNode, FlowNodeKind, FlowOutcome};
use crate::types::{AssignmentKind, AssignmentTarget, AssignmentsResponse, AuditEntry, ReplaceAssignmentsRequest};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::types::Json;
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::HashMap;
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
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GuardOnError {
	Allow,
	Block,
	/// Sends the request to this model, as a match would.
	Reroute(Uuid),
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
	/// Sends the request to `model_id` instead, a model of a trusted provider.
	Reroute { model_id: Uuid },
}

impl GuardAction {
	#[must_use]
	pub const fn kind(&self) -> &'static str {
		match self {
			Self::Block { .. } => "block",
			Self::LogOnly => "log_only",
			Self::Reroute { .. } => "reroute",
		}
	}

	/// Higher wins when several rules match.
	#[must_use]
	pub const fn severity(&self) -> u8 {
		match self {
			Self::Block { .. } => 2,
			Self::Reroute { .. } => 1,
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
fn all_sources() -> Vec<GuardSource> {
	vec![GuardSource::WebChat, GuardSource::Gateway]
}

/// What a guard rule's flow may hold: one check, and a block, log, reroute or pass step after each of its outcomes.
pub const GUARD_FLOW_LIMITS: FlowLimits = FlowLimits {
	kinds: &[FlowNodeKind::Decision, FlowNodeKind::Block, FlowNodeKind::Log, FlowNodeKind::Pass, FlowNodeKind::Route],
	max_decisions: 1,
};

/// A rule's flow read as what the rule does: the check, the action on a match and what happens when the check fails.
#[derive(Debug, Clone)]
pub struct GuardCheck<'a> {
	pub model_id: Uuid,
	pub policy: &'a DecisionPolicy,
	pub threshold: f64,
	pub timeout_ms: i32,
	/// How many earlier messages come along as context.
	pub context_messages: usize,
	pub action: GuardAction,
	/// Whether a blocked user sees the check's reason.
	pub show_reason: bool,
	pub on_error: GuardOnError,
}

impl<'a> GuardCheck<'a> {
	/// The models this rule may send requests to, on a match or when its check fails.
	pub fn reroute_targets(&self) -> impl Iterator<Item = Uuid> {
		let on_match = match self.action {
			GuardAction::Reroute { model_id } => Some(model_id),
			_ => None,
		};
		let on_error = match self.on_error {
			GuardOnError::Reroute(model_id) => Some(model_id),
			_ => None,
		};
		on_match.into_iter().chain(on_error)
	}

	/// Reads a guard flow: a check that leads to a block, log or reroute step on a match, a pass step otherwise, and
	/// a block, pass or reroute step when it fails.
	///
	/// # Errors
	///
	/// When the flow is invalid or has another shape.
	pub fn of(flow: &'a FlowGraph) -> Result<Self, FlowError> {
		flow.validate(&GUARD_FLOW_LIMITS)?;
		let Some(FlowNode::Decision {
			id,
			model_id,
			policy,
			threshold,
			timeout_ms,
			context_messages,
		}) = flow.entry()
		else {
			return Err(FlowError::Shape);
		};
		let (action, show_reason) = match flow.next(id, FlowOutcome::Match) {
			Some(FlowNode::Block { message, show_reason, .. }) => (GuardAction::Block { message: message.clone() }, *show_reason),
			Some(FlowNode::Log { .. }) => (GuardAction::LogOnly, false),
			Some(FlowNode::Route { model_id, .. }) => (GuardAction::Reroute { model_id: *model_id }, false),
			_ => return Err(FlowError::Shape),
		};
		if !matches!(flow.next(id, FlowOutcome::NoMatch), Some(FlowNode::Pass { .. })) {
			return Err(FlowError::Shape);
		}
		let on_error = match flow.next(id, FlowOutcome::Error) {
			Some(FlowNode::Block { .. }) => GuardOnError::Block,
			Some(FlowNode::Pass { .. }) => GuardOnError::Allow,
			Some(FlowNode::Route { model_id, .. }) => GuardOnError::Reroute(*model_id),
			_ => return Err(FlowError::Shape),
		};
		Ok(Self {
			model_id: *model_id,
			policy,
			threshold: *threshold,
			timeout_ms: *timeout_ms,
			context_messages: usize::from(*context_messages),
			action,
			show_reason,
			on_error,
		})
	}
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

	/// Checks the rule and that its check model can be used.
	///
	/// # Errors
	///
	/// Returns the first problem found.
	pub async fn validate(&self, pool: &PgPool) -> Result<(), GuardError> {
		let check = self.validate_shape()?;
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

#[derive(Debug, Clone, Serialize, sqlx::FromRow)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardRule {
	pub id: Uuid,
	pub name: String,
	pub description: Option<String>,
	pub enabled: bool,
	pub mode: GuardMode,
	pub priority: i32,
	#[cfg_attr(test, ts(as = "FlowGraph"))]
	pub flow: Json<FlowGraph>,
	pub applies_to: Vec<GuardSource>,
	pub stage: GuardStage,
	/// Bumped on every change, so an event names the rule as it was.
	pub version: i32,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

impl GuardRule {
	/// What the rule does, read from its flow.
	///
	/// # Errors
	///
	/// When the stored flow is not a guard flow; the rule then counts as failed and blocks.
	pub fn check(&self) -> Result<GuardCheck<'_>, FlowError> {
		GuardCheck::of(&self.flow.0)
	}
}

/// Who a request is for and what it goes to; web chat has a user, a gateway request a key, its team and usually its
/// owner, and both name the model and, when one is used, the preset.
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
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub model_id: Option<Uuid>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub preset_id: Option<Uuid>,
}

macro_rules! rule_columns {
	() => {
		"id, name, description, enabled, mode, priority, flow, applies_to, stage, version, created_at, updated_at"
	};
}

impl GuardRule {
	pub const ASSIGNMENT_KINDS: [AssignmentKind; 6] = [
		AssignmentKind::Everyone,
		AssignmentKind::Team,
		AssignmentKind::User,
		AssignmentKind::Key,
		AssignmentKind::Model,
		AssignmentKind::Preset,
	];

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

	/// The enabled rules of `stage` for requests from `source` that apply to `subject`, highest priority first: those
	/// assigned to everyone, to its user, team or key, or to its model or preset. Without a team, a user's rules
	/// include those of all their teams.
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
			      num_nonnulls(a.user_id, a.team_id, a.api_key_id, a.model_id, a.preset_id) = 0
			      OR a.user_id = $3
			      OR a.api_key_id = $5
			      OR a.model_id = $6
			      OR a.preset_id = $7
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
		.bind(subject.model_id)
		.bind(subject.preset_id)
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
			INSERT INTO guard_rules (name, description, enabled, mode, priority, flow, applies_to)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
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
		.bind(Json(&input.flow))
		.bind(&input.applies_to)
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
			SET name = $2, description = $3, enabled = $4, mode = $5, priority = $6, flow = $7, applies_to = $8,
			    version = version + 1, updated_at = NOW()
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
		.bind(Json(&input.flow))
		.bind(&input.applies_to)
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
		let rows: Vec<(Uuid, String, Option<Uuid>, Option<String>)> = sqlx::query_as(
			r#"
			SELECT a.rule_id, CASE WHEN a.team_id IS NOT NULL THEN 'team' WHEN a.user_id IS NOT NULL THEN 'user'
			            WHEN a.api_key_id IS NOT NULL THEN 'key' WHEN a.model_id IS NOT NULL THEN 'model'
			            WHEN a.preset_id IS NOT NULL THEN 'preset' ELSE 'everyone' END,
			       COALESCE(a.team_id, a.user_id, a.api_key_id, a.model_id, a.preset_id),
			       COALESCE(t.name, u.username, u.email, k.name, m.display_name, p.name)
			FROM guard_rule_assignments a
			LEFT JOIN teams t ON t.id = a.team_id
			LEFT JOIN users u ON u.id = a.user_id
			LEFT JOIN gateway_api_keys k ON k.id = a.api_key_id
			LEFT JOIN models m ON m.id = a.model_id
			LEFT JOIN model_presets p ON p.id = a.preset_id
			WHERE a.rule_id = ANY($1)
			ORDER BY a.assigned_at
			"#,
		)
		.bind(rule_ids)
		.fetch_all(pool)
		.await?;
		let mut targets: HashMap<Uuid, Vec<AssignmentTarget>> = HashMap::new();
		for (rule_id, kind, id, label) in rows {
			targets.entry(rule_id).or_default().push(AssignmentTarget {
				kind: AssignmentKind::from_stored(&kind),
				id,
				label: label.unwrap_or_default(),
				inherited: false,
				owner: false,
				role: None,
			});
		}
		Ok(targets)
	}

	/// Makes the request's targets the rule's only targets and audits the change in one transaction.
	///
	/// # Errors
	///
	/// Returns the database error (a foreign key violation for a target that does not exist); nothing is changed then.
	pub async fn replace_assignments(&self, pool: &PgPool, actor_id: &Uuid, req: &ReplaceAssignmentsRequest) -> Result<(), sqlx::Error> {
		let everyone = req.targets.iter().any(|target| target.kind == AssignmentKind::Everyone);
		let (teams, users, keys) = (req.ids(AssignmentKind::Team), req.ids(AssignmentKind::User), req.ids(AssignmentKind::Key));
		let (models, presets) = (req.ids(AssignmentKind::Model), req.ids(AssignmentKind::Preset));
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
		sqlx::query("INSERT INTO guard_rule_assignments (rule_id, model_id) SELECT $1, unnest($2::uuid[])")
			.bind(self.id)
			.bind(&models)
			.execute(&mut *tx)
			.await?;
		sqlx::query("INSERT INTO guard_rule_assignments (rule_id, preset_id) SELECT $1, unnest($2::uuid[])")
			.bind(self.id)
			.bind(&presets)
			.execute(&mut *tx)
			.await?;
		let metadata =
			json!({ "after": { "everyone": everyone, "team_ids": teams, "user_ids": users, "api_key_ids": keys, "model_ids": models, "preset_ids": presets } });
		Self::audit(&mut tx, EVENT_GUARD_RULE_ASSIGNMENTS_UPDATED, actor_id, &self.id, metadata).await?;
		tx.commit().await
	}
}
