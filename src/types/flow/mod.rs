//! Flows: small graphs of typed steps, joined by the outcome that leads from one step to the next.
//!
//! A flow is stored whole as JSON on the row that owns it and checked on every save with the [`FlowLimits`] of its
//! use. Guard rules store one check and what follows it; routers will store theirs the same way.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// The format every stored flow carries as `v`; a later format adds an upgrade from this one.
pub const FLOW_VERSION: u32 = 1;
const MAX_NODES: usize = 32;

const fn version() -> u32 {
	FLOW_VERSION
}
const fn yes() -> bool {
	true
}

/// What a decision step looks for, in the admin's words; it becomes the check model's instructions.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DecisionPolicy {
	pub description: String,
	#[serde(default)]
	pub positive_examples: Vec<String>,
	#[serde(default)]
	pub negative_examples: Vec<String>,
	/// When set, the decision also names which of these categories matched.
	#[serde(default)]
	pub categories: Vec<String>,
}

/// The answer a decision with categories gives when none matched; no category may take its name.
pub const NONE_CATEGORY: &str = "none";

/// The most earlier messages a decision reads as context.
pub const MAX_CONTEXT_MESSAGES: u8 = 10;

const fn default_context_messages() -> u8 {
	3
}

/// One step of a flow.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum FlowNode {
	/// A decision or chat model scores the prompt against the policy (0–1); `threshold` or more is a match.
	Decision {
		id: String,
		model_id: Uuid,
		policy: DecisionPolicy,
		threshold: f64,
		timeout_ms: i32,
		/// How many earlier messages the model sees to understand the newest one; only the newest is judged.
		#[serde(default = "default_context_messages")]
		context_messages: u8,
	},
	/// Refuses the request; `message` replaces the default block message.
	Block {
		id: String,
		#[serde(default)]
		message: Option<String>,
		#[serde(default = "yes")]
		show_reason: bool,
	},
	/// Lets the request through and records the match.
	Log { id: String },
	/// Lets the request through.
	Pass { id: String },
	/// Sends the request to another model instead, and keeps the conversation there.
	Route { id: String, model_id: Uuid },
}

/// A node's type without its settings, to say which ones a use allows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FlowNodeKind {
	Decision,
	Block,
	Log,
	Pass,
	Route,
}

impl FlowNode {
	#[must_use]
	pub fn id(&self) -> &str {
		match self {
			Self::Decision { id, .. } | Self::Block { id, .. } | Self::Log { id } | Self::Pass { id } | Self::Route { id, .. } => id,
		}
	}

	#[must_use]
	pub const fn kind(&self) -> FlowNodeKind {
		match self {
			Self::Decision { .. } => FlowNodeKind::Decision,
			Self::Block { .. } => FlowNodeKind::Block,
			Self::Log { .. } => FlowNodeKind::Log,
			Self::Pass { .. } => FlowNodeKind::Pass,
			Self::Route { .. } => FlowNodeKind::Route,
		}
	}
}

/// How a decision step ended; each outcome has exactly one edge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum FlowOutcome {
	Match,
	NoMatch,
	/// The decision failed or timed out.
	Error,
}

const OUTCOMES: [FlowOutcome; 3] = [FlowOutcome::Match, FlowOutcome::NoMatch, FlowOutcome::Error];

/// "When `from` ends with `on`, continue at `to`."
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FlowEdge {
	pub from: String,
	pub to: String,
	pub on: FlowOutcome,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct FlowGraph {
	#[serde(default = "version")]
	pub v: u32,
	pub nodes: Vec<FlowNode>,
	pub edges: Vec<FlowEdge>,
}

/// What one use of flows allows.
#[derive(Debug, Clone, Copy)]
pub struct FlowLimits {
	pub kinds: &'static [FlowNodeKind],
	pub max_decisions: usize,
}

/// Why a flow was refused; `reason()` is translated by the feature that owns the flow.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum FlowError {
	#[error("the flow's steps or connections are invalid")]
	Shape,
	#[error("the threshold is outside 0..=1")]
	ThresholdRange,
	#[error("the timeout is outside 100..=30000 ms")]
	TimeoutRange,
	#[error("the policy has no description")]
	InvalidPolicy,
	#[error("more earlier messages than a check reads")]
	ContextRange,
}

impl FlowError {
	#[must_use]
	pub const fn reason(self) -> &'static str {
		match self {
			Self::Shape => "invalid_flow",
			Self::ThresholdRange => "threshold_range",
			Self::TimeoutRange => "timeout_range",
			Self::InvalidPolicy => "invalid_policy",
			Self::ContextRange => "context_range",
		}
	}
}

impl FlowGraph {
	/// The step `from` continues at after `on`.
	#[must_use]
	pub fn next(&self, from: &str, on: FlowOutcome) -> Option<&FlowNode> {
		let edge = self.edges.iter().find(|edge| edge.from == from && edge.on == on)?;
		self.nodes.iter().find(|node| node.id() == edge.to)
	}

	/// The step a run starts at: the one no edge leads to.
	#[must_use]
	pub fn entry(&self) -> Option<&FlowNode> {
		self.nodes.iter().find(|node| self.edges.iter().all(|edge| edge.to != node.id()))
	}

	/// Checks that the flow can run: known format, allowed steps, one entry, every step reached, no cycle, one edge
	/// per outcome of every decision and none from other steps, and settings within their ranges.
	///
	/// # Errors
	///
	/// Returns the first problem found.
	pub fn validate(&self, limits: &FlowLimits) -> Result<(), FlowError> {
		let ids: HashSet<&str> = self.nodes.iter().map(FlowNode::id).collect();
		let decisions = self.nodes.iter().filter(|node| node.kind() == FlowNodeKind::Decision).count();
		let sized = !self.nodes.is_empty() && self.nodes.len() <= MAX_NODES && decisions <= limits.max_decisions;
		let named = ids.len() == self.nodes.len() && !ids.contains("");
		let allowed = self.nodes.iter().all(|node| limits.kinds.contains(&node.kind()));
		if self.v != FLOW_VERSION || !sized || !named || !allowed {
			return Err(FlowError::Shape);
		}
		let mut incoming: HashMap<&str, usize> = ids.iter().map(|id| (*id, 0)).collect();
		for edge in &self.edges {
			*incoming.get_mut(edge.to.as_str()).ok_or(FlowError::Shape)? += 1;
		}
		for node in &self.nodes {
			let outgoing = self.edges.iter().filter(|edge| edge.from == node.id());
			let complete = match node {
				FlowNode::Decision { .. } => {
					outgoing.clone().count() == OUTCOMES.len() && OUTCOMES.iter().all(|outcome| outgoing.clone().any(|edge| edge.on == *outcome))
				}
				_ => outgoing.count() == 0,
			};
			if !complete {
				return Err(FlowError::Shape);
			}
			node.validate()?;
		}
		// One entry and no cycle: steps are removed once nothing leads to them any more, and all must go.
		let mut ready: Vec<&str> = incoming.iter().filter(|(_, count)| **count == 0).map(|(id, _)| *id).collect();
		if ready.len() != 1 {
			return Err(FlowError::Shape);
		}
		let mut removed = 0;
		while let Some(id) = ready.pop() {
			removed += 1;
			for edge in self.edges.iter().filter(|edge| edge.from == id) {
				let count = incoming.get_mut(edge.to.as_str()).ok_or(FlowError::Shape)?;
				*count -= 1;
				if *count == 0 {
					ready.push(edge.to.as_str());
				}
			}
		}
		if removed == self.nodes.len() { Ok(()) } else { Err(FlowError::Shape) }
	}
}

impl FlowNode {
	fn validate(&self) -> Result<(), FlowError> {
		let Self::Decision {
			policy,
			threshold,
			timeout_ms,
			context_messages,
			..
		} = self
		else {
			return Ok(());
		};
		if !(0.0..=1.0).contains(threshold) {
			return Err(FlowError::ThresholdRange);
		}
		if !(100..=30_000).contains(timeout_ms) {
			return Err(FlowError::TimeoutRange);
		}
		if policy.description.trim().is_empty() || policy.categories.iter().any(|category| category.trim().eq_ignore_ascii_case(NONE_CATEGORY)) {
			return Err(FlowError::InvalidPolicy);
		}
		if *context_messages > MAX_CONTEXT_MESSAGES {
			return Err(FlowError::ContextRange);
		}
		Ok(())
	}
}
