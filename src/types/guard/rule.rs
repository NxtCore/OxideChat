//! Guard rules: what is checked, what happens on a hit, and who a rule applies to.

use crate::types::flow::{DecisionPolicy, FlowError, FlowGraph, FlowLimits, FlowNode, FlowNodeKind, FlowOutcome};
use crate::types::AssignmentKind;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use std::collections::HashSet;
use uuid::Uuid;

pub const AUDIT_GUARD_RULE_TARGET: &str = "guard_rule";
pub(super) const EVENT_GUARD_RULE_CREATED: &str = "guard.rule.created";
pub(super) const EVENT_GUARD_RULE_UPDATED: &str = "guard.rule.updated";
pub(super) const EVENT_GUARD_RULE_DELETED: &str = "guard.rule.deleted";
pub(super) const EVENT_GUARD_RULE_ASSIGNMENTS_UPDATED: &str = "guard.rule.assignments_updated";

/// Enforce acts on a hit; monitor only records it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type, schemars::JsonSchema)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
pub enum GuardMode {
	Enforce,
	Monitor,
}

/// What a rule does when its check fails or times out.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GuardOnError {
	Allow,
	/// Refuses the request; the message replaces the default block message.
	Block(Option<String>),
	/// Sends the request to this model, as a match would.
	Reroute(Uuid),
}

/// Where a request came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, sqlx::Type, schemars::JsonSchema)]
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

	#[must_use]
	pub fn from_stored(value: &str) -> Option<Self> {
		match value {
			"web_chat" => Some(Self::WebChat),
			"gateway" => Some(Self::Gateway),
			_ => None,
		}
	}
}

/// What a rule checks: the prompt (`input`). Checking answers (`output`) is prepared for but not offered yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, sqlx::Type)]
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
	/// Sends the request to `model_id` instead.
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
		let targets: HashSet<&str> = [FlowOutcome::Match, FlowOutcome::NoMatch, FlowOutcome::Error]
			.into_iter()
			.filter_map(|outcome| flow.next(id, outcome).map(FlowNode::id))
			.collect();
		if targets.len() != 3 {
			return Err(FlowError::Shape);
		}
		let on_error = match flow.next(id, FlowOutcome::Error) {
			Some(FlowNode::Block { message, .. }) => GuardOnError::Block(message.clone()),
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

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardRule {
	pub id: Uuid,
	pub name: String,
	pub description: Option<String>,
	pub enabled: bool,
	pub mode: GuardMode,
	pub priority: i32,
	/// A stored flow that cannot be read comes back as an empty one, so the rule counts as failed instead of failing
	/// every request it applies to.
	#[cfg_attr(test, ts(as = "FlowGraph"))]
	pub flow: Json<FlowGraph>,
	pub applies_to: Vec<GuardSource>,
	pub stage: GuardStage,
	/// Bumped on every change of its settings, so an event names the rule as it was; assignment changes are audited
	/// on their own and keep the version.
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

impl GuardRule {
	pub const ASSIGNMENT_KINDS: [AssignmentKind; 6] = [
		AssignmentKind::Everyone,
		AssignmentKind::Team,
		AssignmentKind::User,
		AssignmentKind::Key,
		AssignmentKind::Model,
		AssignmentKind::Preset,
	];
}
