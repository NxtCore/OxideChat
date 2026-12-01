use super::events::record;
use super::{
	GuardAction, GuardBilling, GuardRule, GuardRuleResult, GuardSource, GuardStage, GuardSubject, block_message, decide, evaluate, evaluate_gateway,
	guard_prompt,
};
use crate::types::JobState;
use crate::types::conversation::message_texts;
use async_trait::async_trait;
use omniference::adapter::AdapterError;
use omniference::middleware::{ChatStream, Middleware, RequestHandler};
use omniference::types::ChatRequestIR;
use std::collections::BTreeMap;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// The rules that checked something on a request, with what each found.
type Checked = (Vec<GuardRule>, Vec<GuardRuleResult>);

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
		let subject = subject_of(&request.metadata);
		let checked = match source {
			GuardSource::WebChat => self.check_web_chat(request, &subject).await?,
			GuardSource::Gateway => self.check_gateway(request, &subject).await?,
		};
		let Some((rules, results)) = checked else {
			return Ok(None);
		};
		if let Err(error) = record(&self.state.db, &rules, &results, &subject, &request.metadata).await {
			tracing::error!(%error, "failed to record guard events");
		}
		Ok(decide(&results, false)
			.filter(|index| matches!(results[*index].action, Some(GuardAction::Block { .. })))
			.map(|index| blocked(block_message(&rules[index], &results[index]))))
	}

	/// The new user message, checked by every rule.
	async fn check_web_chat(&self, request: &ChatRequestIR, subject: &GuardSubject) -> anyhow::Result<Option<Checked>> {
		let Some(prompt) = guard_prompt(&request.messages) else {
			return Ok(None);
		};
		let rules = GuardRule::active_for(&self.state.db, subject, GuardSource::WebChat, GuardStage::Input).await?;
		if rules.is_empty() {
			return Ok(None);
		}
		let results = evaluate(&self.state, &rules, &prompt, &billing(subject)).await;
		Ok(Some((rules, results)))
	}

	/// Every message the key's earlier requests did not already pass.
	async fn check_gateway(&self, request: &ChatRequestIR, subject: &GuardSubject) -> anyhow::Result<Option<Checked>> {
		let units = message_texts(&request.messages);
		if units.is_empty() {
			return Ok(None);
		}
		let rules = GuardRule::active_for(&self.state.db, subject, GuardSource::Gateway, GuardStage::Input).await?;
		if rules.is_empty() {
			return Ok(None);
		}
		let results = evaluate_gateway(&self.state, &rules, &units, &billing(subject), subject.api_key_id).await;
		Ok(Some(rules.into_iter().zip(results).filter_map(|(rule, result)| Some((rule, result?))).unzip()))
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

/// Live checks are billed to the request's subject as `guard`.
const fn billing(subject: &GuardSubject) -> GuardBilling<'_> {
	GuardBilling {
		subject,
		request_type: "guard",
		event_id: None,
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
