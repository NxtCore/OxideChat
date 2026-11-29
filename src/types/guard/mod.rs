//! Guardrails: rules that check prompts before they reach a model and block or only log them.
//!
//! [`GuardMiddleware`] runs every chat request (web chat and gateway) through [`evaluate`] and refuses blocked ones
//! with `guard_blocked`; the admin test endpoint runs the same evaluation without acting on it.

mod classifier;
mod evaluate;
mod events;
mod middleware;
mod rule;
mod testing;

pub use classifier::Billing as GuardBilling;
#[cfg(test)]
pub use classifier::{Strategy, chat_verdict, decision_verdict, fit_prompt, instructions};
#[cfg(test)]
pub use evaluate::test_support;
pub use evaluate::*;
pub use middleware::GuardMiddleware;
pub use rule::*;
pub use testing::*;

/// Why a rule could not be saved or tested; `reason()` is translated as `guard.error.<reason>`.
#[derive(Debug, thiserror::Error)]
pub enum GuardError {
	#[error("invalid name")]
	InvalidName,
	#[error("the rule has no trigger")]
	NoTrigger,
	#[error("the threshold is outside 0..=1")]
	ThresholdRange,
	#[error("the timeout is outside 100..=30000 ms")]
	TimeoutRange,
	#[error("the policy has no description")]
	InvalidPolicy,
	#[error("the rule applies to no source")]
	InvalidSource,
	#[error("the check model is missing, disabled, or neither a chat nor a decision model")]
	ModelUnavailable,
	#[error("not found")]
	NotFound,
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

impl GuardError {
	#[must_use]
	pub const fn reason(&self) -> &'static str {
		match self {
			Self::InvalidName => "invalid_name",
			Self::NoTrigger => "no_trigger",
			Self::ThresholdRange => "threshold_range",
			Self::TimeoutRange => "timeout_range",
			Self::InvalidPolicy => "invalid_policy",
			Self::InvalidSource => "invalid_source",
			Self::ModelUnavailable => "model_unavailable",
			Self::NotFound => "not_found",
			Self::Database(_) => "database",
		}
	}
}
