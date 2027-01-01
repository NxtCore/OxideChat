use super::{GuardEvent, GuardMode, GuardRule, GuardRuleStats, GuardSource, GuardStage};
use crate::types::flow::FlowGraph;
use chrono::{DateTime, Utc};
use sqlx::types::Json;
use uuid::Uuid;

#[derive(sqlx::FromRow)]
pub(super) struct GuardRuleRow {
	pub id: Uuid,
	pub name: String,
	pub description: Option<String>,
	pub enabled: bool,
	pub mode: GuardMode,
	pub priority: i32,
	pub flow: Json<serde_json::Value>,
	pub applies_to: Vec<String>,
	pub stage: GuardStage,
	pub version: i32,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

impl From<GuardRuleRow> for GuardRule {
	fn from(row: GuardRuleRow) -> Self {
		let flow = serde_json::from_value(row.flow.0).unwrap_or_else(|_| FlowGraph {
			v: 0,
			nodes: Vec::new(),
			edges: Vec::new(),
		});
		Self {
			id: row.id,
			name: row.name,
			description: row.description,
			enabled: row.enabled,
			mode: row.mode,
			priority: row.priority,
			flow: Json(flow),
			applies_to: row.applies_to.iter().filter_map(|source| GuardSource::from_stored(source)).collect(),
			stage: row.stage,
			version: row.version,
			created_at: row.created_at,
			updated_at: row.updated_at,
		}
	}
}

pub(super) struct StatsRow {
	pub rule_id: Uuid,
	pub checks: i64,
	pub matches: i64,
	pub errors: i64,
	pub cost: f64,
}

impl From<StatsRow> for GuardRuleStats {
	fn from(row: StatsRow) -> Self {
		Self {
			checks: row.checks,
			matches: row.matches,
			errors: row.errors,
			cost: row.cost,
		}
	}
}

pub(super) struct GuardEventRow {
	pub id: Uuid,
	pub created_at: DateTime<Utc>,
	pub rule_id: Option<Uuid>,
	pub rule_name: Option<String>,
	pub rule_version: i32,
	pub trigger_type: String,
	pub score: Option<f64>,
	pub label: Option<String>,
	pub reason: Option<String>,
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
	pub cost: Option<f64>,
}

impl From<GuardEventRow> for GuardEvent {
	fn from(row: GuardEventRow) -> Self {
		Self {
			id: row.id,
			created_at: row.created_at,
			rule_id: row.rule_id,
			rule_name: row.rule_name,
			rule_version: row.rule_version,
			trigger_type: row.trigger_type,
			score: row.score,
			label: row.label,
			reason: row.reason,
			action: row.action,
			matched: row.matched,
			mode: row.mode,
			stage: row.stage,
			request_id: row.request_id,
			chat_id: row.chat_id,
			user_id: row.user_id,
			user_label: row.user_label,
			team_id: row.team_id,
			team_name: row.team_name,
			api_key_id: row.api_key_id,
			api_key_name: row.api_key_name,
			model_name: row.model_name,
			latency_ms: row.latency_ms,
			error: row.error,
			cost: row.cost,
		}
	}
}

pub(super) struct TargetRow {
	pub rule_id: Uuid,
	pub kind: String,
	pub id: Option<Uuid>,
	pub label: Option<String>,
}
