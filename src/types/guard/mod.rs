//! Guardrails: rules that check prompts before they reach a model and block or only log them.
//!
//! [`GuardMiddleware`] runs every chat request through [`evaluate`] (web chat) or [`evaluate_gateway`] (gateway) and
//! refuses blocked ones with `guard_blocked`; the admin test endpoint runs the same evaluation without acting on it.

mod classifier;
mod evaluate;
mod events;
mod gateway;
mod middleware;
mod reroute;
mod rule;
mod settings;
mod testing;

pub use classifier::Billing as GuardBilling;
#[cfg(test)]
pub use classifier::{Strategy, chat_verdict, decision_question, decision_verdict, framed, instructions, newest_part, piece_budget, split_prompt, strategy_of};
#[cfg(test)]
pub use evaluate::test_support;
pub use evaluate::*;
#[cfg(test)]
pub use events::GuardRuleListItem;
pub use events::{GuardEvent, GuardEventQuery};
#[cfg(test)]
pub use gateway::bundle;
pub use gateway::{GuardVerdict, evaluate_gateway};
pub use middleware::GuardMiddleware;
pub use reroute::ROUTED_FROM_METADATA_KEY;
pub use rule::*;
pub use settings::*;
pub use testing::*;

/// Response header that tells a gateway client a guard rule acted on its request (`blocked`).
pub const GUARD_HEADER: &str = "x-oxide-guard";

/// Metadata key that tags a check request with the event it is recorded under, so its cost can be joined to it.
pub const GUARD_EVENT_METADATA_KEY: &str = "oxide_guard_event_id";

/// Why a rule could not be saved or tested; `reason()` is translated as `guard.error.<reason>`.
#[derive(Debug, thiserror::Error)]
pub enum GuardError {
	#[error("invalid name")]
	InvalidName,
	#[error(transparent)]
	Flow(#[from] crate::types::flow::FlowError),
	#[error("the rule applies to no source")]
	InvalidSource,
	#[error("the check model is missing, disabled, or neither a chat nor a decision model")]
	ModelUnavailable,
	#[error("not found")]
	NotFound,
	#[error("too many test checks")]
	RateLimited,
	#[error("events must be kept between 1 and 3650 days")]
	RetentionRange,
	#[error("a reroute target must be an enabled chat model")]
	RouteModelUnavailable,
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

impl GuardError {
	#[must_use]
	pub const fn reason(&self) -> &'static str {
		match self {
			Self::InvalidName => "invalid_name",
			Self::Flow(error) => error.reason(),
			Self::InvalidSource => "invalid_source",
			Self::ModelUnavailable => "model_unavailable",
			Self::NotFound => "not_found",
			Self::RateLimited => "rate_limited",
			Self::RetentionRange => "retention_range",
			Self::RouteModelUnavailable => "route_model_unavailable",
			Self::Database(_) => "database",
		}
	}
}
