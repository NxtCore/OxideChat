use super::events::record;
use super::{GuardAction, GuardBilling, GuardRule, GuardSource, GuardStage, GuardSubject, block_message, decide, evaluate, guard_prompt};
use crate::types::JobState;
use async_trait::async_trait;
use omniference::adapter::AdapterError;
use omniference::middleware::{ChatStream, Middleware, RequestHandler};
use omniference::types::ChatRequestIR;
use std::collections::BTreeMap;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// Requests that are never checked: the checks themselves and chat titles.
const UNCHECKED_REQUEST_TYPES: [&str; 3] = ["guard", "guard_test", "title"];

/// Checks every chat request (web chat with its tool steps, `/chat/completions`, `/responses`, `/anthropic/v1/messages`)
/// against the guard rules of its subject, model and preset before it reaches a model, and refuses it with `guard_blocked` when an enforced
/// block rule matches. Registered before [`crate::types::ProviderRoutingMiddleware`].
pub struct GuardMiddleware {
	state: Arc<JobState>,
}

impl GuardMiddleware {
	#[must_use]
	pub fn new(state: Arc<JobState>) -> Self {
		Self { state }
	}

	/// The block error when an enforced rule refuses the request.
	async fn check(&self, request: &ChatRequestIR) -> anyhow::Result<Option<AdapterError>> {
		let request_type = request.metadata.get("oxide_request_type").map_or("gateway", String::as_str);
		if UNCHECKED_REQUEST_TYPES.contains(&request_type) {
			return Ok(None);
		}
		let source = if request_type.starts_with("gateway") {
			GuardSource::Gateway
		} else {
			GuardSource::WebChat
		};
		let Some(prompt) = guard_prompt(&request.messages, source) else {
			return Ok(None);
		};
		let subject = subject_of(&request.metadata);
		let pool = &self.state.db;
		let rules = GuardRule::active_for(pool, &subject, source, GuardStage::Input).await?;
		if rules.is_empty() {
			return Ok(None);
		}
		let billing = GuardBilling {
			subject: &subject,
			request_type: "guard",
			event_id: None,
		};
		let results = evaluate(&self.state, &rules, &prompt, &billing).await;
		if let Err(error) = record(pool, &rules, &results, &subject, &request.metadata).await {
			tracing::error!(%error, "failed to record guard events");
		}
		Ok(decide(&results, false)
			.filter(|index| matches!(results[*index].action, Some(GuardAction::Block { .. })))
			.map(|index| blocked(block_message(&rules[index], &results[index]))))
	}
}

/// The subject from the request's `oxide_*` metadata.
#[must_use]
pub fn subject_of(metadata: &BTreeMap<String, String>) -> GuardSubject {
	let uuid = |key: &str| metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
	GuardSubject {
		user_id: uuid("oxide_user_id"),
		team_id: uuid("oxide_team_id"),
		api_key_id: uuid("oxide_api_key_id"),
		model_id: uuid("oxide_model_id"),
		preset_id: uuid(crate::types::presets::PRESET_METADATA_KEY),
	}
}

/// A refused request: an HTTP 403 `guard_blocked`, like `knowledge_model_not_allowed`.
fn blocked(message: String) -> AdapterError {
	AdapterError::Forbidden {
		code: "guard_blocked".to_string(),
		message,
	}
}

#[async_trait]
impl Middleware for GuardMiddleware {
	async fn handle(&self, request: ChatRequestIR, cancel: CancellationToken, next: &dyn RequestHandler) -> anyhow::Result<ChatStream> {
		if let Some(error) = self.check(&request).await? {
			return Err(error.into());
		}
		next.handle(request, cancel).await
	}
}
