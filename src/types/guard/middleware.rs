use super::events::record;
use super::reroute::reroute;
use crate::i18n::I18n;
use crate::types::rag::KNOWLEDGE_CHAT_METADATA_KEY;
use crate::types::route_pins::RoutePin;
use super::{
	GuardAction, GuardBilling, GuardMode, GuardOnError, GuardRule, GuardRuleResult, GuardSource, GuardStage, GuardSubject, block_message, decide, evaluate, evaluate_gateway,
	guard_prompt,
};
use super::classifier::budget_subject;
use crate::types::chat::runner::agent::prompt_bytes;
use crate::types::chat::runner::prepare::output_estimate;
use crate::types::conversation::message_texts;
use crate::types::models::Model;
use crate::types::Message as ChatMessage;
use crate::types::{BUDGET_RESERVATION_METADATA_KEY, BudgetAdmission, BudgetError, BudgetRequest, JobState, TokenEstimate};
use rust_decimal::Decimal;
use futures_util::StreamExt;
use async_trait::async_trait;
use omniference::adapters::AdapterError;
use omniference::middleware::{ChatStream, Middleware, RequestHandler};
use omniference::types::{ChatRequestIR, ContentPart, Message, Role};
use std::collections::BTreeMap;
use std::future::Future;
use std::sync::{Arc, OnceLock};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

tokio::task_local! {
	static GUARD_ACTION: Arc<OnceLock<&'static str>>;
}

/// Runs `future` (a gateway skin handler) and returns what it answered together with any enforced guard action
/// (`"blocked"` or `"rerouted"`), avoiding a post-response database query on every gateway request.
pub async fn with_guard_action<F: Future>(future: F) -> (F::Output, Option<&'static str>) {
	let action = Arc::new(OnceLock::new());
	let output = GUARD_ACTION.scope(Arc::clone(&action), future).await;
	(output, action.get().copied())
}

pub(crate) fn record_guard_action(action: &'static str) {
	let _ = GUARD_ACTION.try_with(|slot| {
		let _ = slot.set(action);
	});
}

/// The rules that checked something on a request, with what each found.
type Checked = (Vec<GuardRule>, Vec<GuardRuleResult>);

/// Requests that are never checked or rerouted: the checks themselves, and document reading for knowledge uploads,
/// whose text is no prompt.
const UNCHECKED_REQUEST_TYPES: [&str; 3] = ["guard", "guard_test", "rag_ocr"];

/// What the middleware does with a request.
enum Outcome {
	Pass,
	Block(AdapterError),
	/// Send it to `model_id` (`None`: a pinned model that was deleted, so refuse it); `pin` names the chat and rule
	/// when a rule rerouted a web chat that is not pinned there yet.
	Reroute { model_id: Option<Uuid>, pin: Option<(Uuid, Uuid)> },
}

/// Checks every chat request (web chat with its tool steps, `/chat/completions`, `/responses`, `/anthropic/v1/messages`)
/// against the guard rules of its subject, model and preset before it reaches a model. An enforced block rule refuses it
/// with `guard_blocked`; an enforced reroute rule sends it to the rule's model and pins a web chat there, so its later
/// turns, tool steps and title follow. Registered before [`crate::types::ProviderRoutingMiddleware`], which then
/// applies the allowlists of the model the request is actually sent to.
pub struct GuardMiddleware {
	state: Arc<JobState>,
}

impl GuardMiddleware {
	#[must_use]
	pub fn new(state: Arc<JobState>) -> Self {
		Self { state }
	}

	/// What happens to the request: an enforced rule's block or reroute, else a web chat's pin.
	async fn check(&self, messages: &[Message], metadata: &BTreeMap<String, String>) -> anyhow::Result<Outcome> {
		let request_type = metadata.get("oxide_request_type").map_or("gateway", String::as_str);
		if UNCHECKED_REQUEST_TYPES.contains(&request_type) {
			return Ok(Outcome::Pass);
		}
		let chat_id = metadata.get(KNOWLEDGE_CHAT_METADATA_KEY).and_then(|value| Uuid::parse_str(value).ok());
		let pin = self.pinned(chat_id.as_ref()).await?;
		if request_type == "title" {
			return Ok(pin);
		}
		let source = if request_type.starts_with("gateway") {
			GuardSource::Gateway
		} else {
			GuardSource::WebChat
		};
		let subject = subject_of(metadata);
		let billing = billing(&subject, chat_id, metadata);
		let checked = match source {
			GuardSource::WebChat => self.check_web_chat(messages, &subject, &billing).await?,
			GuardSource::Gateway => self.check_gateway(messages, &subject, &billing).await?,
		};
		let Some((rules, results)) = checked else {
			return Ok(pin);
		};
		if let Err(error) = record(&self.state.db, &rules, &results, &subject, metadata).await {
			tracing::error!(%error, "failed to record guard events");
		}
		Ok(outcome(&rules, &results, chat_id, pin))
	}

	/// Checks the prompt of an image request, which does not pass through the middleware. A rule that would reroute it
	/// refuses it, since reroute targets are chat models.
	///
	/// # Errors
	///
	/// Returns the refusal to answer with, also when the check could not run.
	pub async fn check_image_prompt(&self, prompt: &str, metadata: &BTreeMap<String, String>) -> Result<(), AdapterError> {
		match prompt_message(prompt) {
			Some(message) => self.check_messages(&[message], metadata).await,
			None => Ok(()),
		}
	}

	/// Checks text the Office add-in read from the open document, before it joins the chat. A reroute rule pins the chat to
	/// its model, which then gets the text with the next step.
	///
	/// # Errors
	///
	/// Returns the refusal to give the chat's model instead of the text, also when the check could not run.
	pub async fn check_document(&self, text: &str, metadata: &BTreeMap<String, String>) -> Result<(), String> {
		let Some(message) = prompt_message(text) else {
			return Ok(());
		};
		match self.check(&[message], metadata).await {
			Ok(Outcome::Pass | Outcome::Reroute { pin: None, .. }) => Ok(()),
			Ok(Outcome::Block(AdapterError::Forbidden { message, .. })) => Err(message),
			Ok(Outcome::Reroute {
				model_id: Some(model_id),
				pin: Some((chat_id, rule_id)),
			}) => self
				.pin(&chat_id, &model_id, &rule_id)
				.await
				.map_err(|_| I18n::get().translate("guard.reroute_unavailable", &None)),
			Ok(Outcome::Block(_) | Outcome::Reroute { .. }) => Err(I18n::get().translate("guard.document_unchecked", &None)),
			Err(error) => {
				tracing::error!(%error, "guard check of a document failed");
				Err(I18n::get().translate("guard.document_unchecked", &None))
			}
		}
	}

	/// Checks messages that reach a provider without passing the middleware chain, such as a token count. A rule that
	/// would block or reroute them refuses the request: a caller has no other model to send them to.
	///
	/// # Errors
	///
	/// Returns the refusal to answer with, also when the check could not run.
	pub async fn check_messages(&self, messages: &[Message], metadata: &BTreeMap<String, String>) -> Result<(), AdapterError> {
		let refusal = match self.check(messages, metadata).await {
			Ok(Outcome::Pass) => return Ok(()),
			Ok(Outcome::Block(error)) => error,
			Ok(Outcome::Reroute { .. }) => blocked(I18n::get().translate("guard.reroute_unavailable", &None)),
			Err(error) => {
				tracing::error!(%error, "guard check of a request outside the middleware chain failed");
				return Err(AdapterError::Internal("guard check failed".to_string()));
			}
		};
		record_guard_action(crate::types::GUARD_BLOCKED);
		Err(refusal)
	}

	/// Refuses a request whose prompt cannot be read, although its provider may read it, when an enforced rule does not
	/// let through what it could not check.
	///
	/// # Errors
	///
	/// Returns the refusal to answer with, also when the rules could not be loaded.
	pub async fn refuse_unreadable(&self, metadata: &BTreeMap<String, String>) -> Result<(), AdapterError> {
		let rules = self.gateway_rules(&subject_of(metadata)).await.map_err(|error| {
			tracing::error!(%error, "failed to load the guard rules of an unreadable prompt");
			AdapterError::Internal("guard check failed".to_string())
		})?;
		if !rules.iter().any(|rule| rule.mode == GuardMode::Enforce && rule.check().map_or(true, |check| check.on_error != GuardOnError::Allow)) {
			return Ok(());
		}
		record_guard_action(crate::types::GUARD_BLOCKED);
		Err(AdapterError::Forbidden {
			code: "guard_unreadable_prompt".to_string(),
			message: I18n::get().translate("gateway.errors.guard_unreadable", &None),
		})
	}

	/// [`Self::check_target`] for a request outside the middleware chain.
	///
	/// # Errors
	///
	/// Returns the refusal to answer with when no other target takes the request.
	pub async fn check_prompt_target(&self, messages: &[Message], metadata: &BTreeMap<String, String>) -> Result<(), AdapterError> {
		self.check_target(messages, metadata).await.inspect_err(|_| record_guard_action(crate::types::GUARD_BLOCKED))
	}

	/// A web chat's pin as a reroute; nothing for other requests.
	async fn pinned(&self, chat_id: Option<&Uuid>) -> anyhow::Result<Outcome> {
		let pinned = match chat_id {
			Some(chat_id) => RoutePin::guard_for_chat(&self.state.db, chat_id).await?,
			None => None,
		};
		Ok(pinned.map_or(Outcome::Pass, |pin| Outcome::Reroute { model_id: pin.model_id, pin: None }))
	}

	/// Whether a gateway model's fallback target may take the request with these `messages`, whose `metadata` already names it: checks only rules assigned
	/// to the new target model (subject-level rules already ran on the admitted target). An enforced block or reroute
	/// refuses the target; an unexecuted reroute is not recorded as an enforced event so a later target's 200 response
	/// is never marked `x-oxide-guard: rerouted`.
	///
	/// # Errors
	///
	/// Returns the refusal to answer with when no other target takes the request.
	pub async fn check_target(&self, messages: &[Message], metadata: &BTreeMap<String, String>) -> Result<(), AdapterError> {
		let unavailable = || blocked(I18n::get().translate("guard.reroute_unavailable", &None));
		match self.evaluate_target(messages, metadata).await {
			Ok(Outcome::Pass) => Ok(()),
			Ok(Outcome::Block(error)) => Err(error),
			Ok(Outcome::Reroute { .. }) => Err(unavailable()),
			Err(error) => {
				tracing::error!(%error, "guard check of a gateway model fallback target failed");
				Err(unavailable())
			}
		}
	}

	/// Whether gateway rules may apply to the subject of `metadata`, so callers skip building messages when none do.
	#[must_use]
	pub fn has_gateway_rules(&self, metadata: &BTreeMap<String, String>) -> bool {
		!self.state.gateway_cache.guards_are_empty(GuardSource::Gateway, GuardStage::Input, &subject_of(metadata))
	}

	async fn evaluate_target(&self, messages: &[Message], metadata: &BTreeMap<String, String>) -> anyhow::Result<Outcome> {
		let request_type = metadata.get("oxide_request_type").map_or("gateway", String::as_str);
		if UNCHECKED_REQUEST_TYPES.contains(&request_type) {
			return Ok(Outcome::Pass);
		}
		let subject = subject_of(metadata);
		let (Some(model_id), units) = (subject.model_id, message_texts(messages)) else {
			return Ok(Outcome::Pass);
		};
		if units.is_empty() {
			return Ok(Outcome::Pass);
		}
		let rules = GuardRule::active_for_model(&self.state.db, &model_id, GuardSource::Gateway, GuardStage::Input).await?;
		if rules.is_empty() {
			return Ok(Outcome::Pass);
		}
		let billing = billing(&subject, None, metadata);
		let results = evaluate_gateway(&self.state, &rules, &units, &billing, subject.api_key_id).await;
		let (rules, results): Checked = rules.into_iter().zip(results).filter_map(|(rule, result)| Some((rule, result?))).unzip();
		let decision = outcome(&rules, &results, None, Outcome::Pass);
		if !matches!(decision, Outcome::Reroute { .. })
			&& let Err(error) = record(&self.state.db, &rules, &results, &subject, metadata).await
		{
			tracing::error!(%error, "failed to record guard events");
		}
		Ok(decision)
	}

	/// Sends the request to the rule's or the pin's model, and pins a web chat that a rule rerouted. A pin whose model
	/// is gone or can no longer be used refuses the request instead of sending it back to its first model, and so does
	/// a pin that cannot be stored, since the chat's next turn would go back there. The returned admission must live
	/// until the request ends.
	async fn reroute(&self, request: &mut ChatRequestIR, model_id: Option<Uuid>, pin: Option<(Uuid, Uuid)>) -> Result<BudgetAdmission, AdapterError> {
		let unavailable = || blocked(I18n::get().translate("guard.reroute_unavailable", &None));
		let model_id = model_id.ok_or_else(unavailable)?;
		let model = reroute(&self.state.db, request, &model_id).await.map_err(|error| {
			tracing::error!(%error, %model_id, "guard reroute failed");
			unavailable()
		})?;
		if let Some((chat_id, rule_id)) = pin {
			self.pin(&chat_id, &model_id, &rule_id).await.map_err(|_| unavailable())?;
		}
		self.reserve(request, &model).await
	}

	/// Reserves the rerouted request on its subject's budget for the model it now goes to, through the same ledger as
	/// every request. The reservation it came with was priced for the first model, or skipped when that one is free,
	/// and is refunded once its holder drops it, since the cost record now settles this one.
	async fn reserve(&self, request: &mut ChatRequestIR, model: &Model) -> Result<BudgetAdmission, AdapterError> {
		let Some(subject) = budget_subject(&subject_of(&request.metadata)) else {
			return Ok(BudgetAdmission::default());
		};
		let output = request.sampling.max_tokens.map_or_else(|| output_estimate(model), u64::from);
		let estimate = TokenEstimate::text(TokenEstimate::input_for_bytes(prompt_bytes(&request.messages)), output);
		let request_budget = BudgetRequest {
			subject,
			estimated_cost: Decimal::ZERO,
			within: request.metadata.get(BUDGET_RESERVATION_METADATA_KEY).and_then(|value| Uuid::parse_str(value).ok()),
		};
		let admission = self.state.budget_ledger.reserve_for_model_within(&self.state.db, request_budget, &model.id, estimate).await.map_err(|error| match error {
			BudgetError::Exceeded => AdapterError::Forbidden {
				code: "budget_exceeded".to_string(),
				message: I18n::get().translate("gateway.errors.budget_exceeded", &None),
			},
			error => {
				tracing::error!(%error, "failed to reserve a rerouted request");
				blocked(I18n::get().translate("guard.reroute_unavailable", &None))
			}
		})?;
		match &admission.reservation {
			Some(reservation) => request.metadata.insert(BUDGET_RESERVATION_METADATA_KEY.to_string(), reservation.id.to_string()),
			None => request.metadata.remove(BUDGET_RESERVATION_METADATA_KEY),
		};
		Ok(admission)
	}

	async fn pin(&self, chat_id: &Uuid, model_id: &Uuid, rule_id: &Uuid) -> Result<(), sqlx::Error> {
		RoutePin::pin_chat(&self.state.db, chat_id, model_id, Some(rule_id).filter(|id| !id.is_nil()))
			.await
			.inspect_err(|error| tracing::error!(%error, %chat_id, "failed to pin a rerouted chat"))
	}

	/// The new user message and what the chat stored without a check, checked by every rule.
	async fn check_web_chat(&self, messages: &[Message], subject: &GuardSubject, billing: &GuardBilling<'_>) -> anyhow::Result<Option<Checked>> {
		let Some(prompt) = guard_prompt(messages) else {
			return Ok(None);
		};
		let rules = GuardRule::active_for(&self.state.db, subject, GuardSource::WebChat, GuardStage::Input).await?;
		if rules.is_empty() {
			return Ok(None);
		}
		let stored = match &billing.chat_id {
			Some(chat_id) => ChatMessage::guard_unchecked(&self.state.db, chat_id).await?,
			None => Vec::new(),
		};
		let prompt = prompt.with_unchecked(stored.iter().map(|(_, text)| text.as_str()));
		let results = evaluate(&self.state, &rules, &prompt, billing).await;
		if !stored.is_empty() && matches!(outcome(&rules, &results, billing.chat_id, Outcome::Pass), Outcome::Pass) {
			let ids: Vec<Uuid> = stored.into_iter().map(|(id, _)| id).collect();
			ChatMessage::mark_guard_checked(&self.state.db, &ids).await?;
		}
		Ok(Some((rules, results)))
	}

	async fn gateway_rules(&self, subject: &GuardSubject) -> Result<Vec<GuardRule>, sqlx::Error> {
		if self.state.gateway_cache.guards_are_empty(GuardSource::Gateway, GuardStage::Input, subject) {
			return Ok(Vec::new());
		}
		let epoch = crate::types::gateway::cache::guards_epoch();
		let rules = GuardRule::active_for(&self.state.db, subject, GuardSource::Gateway, GuardStage::Input).await?;
		if rules.is_empty() {
			self.state.gateway_cache.set_guards_empty(GuardSource::Gateway, GuardStage::Input, subject, epoch);
		}
		Ok(rules)
	}

	/// Every message the key's earlier requests did not already pass.
	async fn check_gateway(&self, messages: &[Message], subject: &GuardSubject, billing: &GuardBilling<'_>) -> anyhow::Result<Option<Checked>> {
		let rules = self.gateway_rules(subject).await?;
		if rules.is_empty() {
			return Ok(None);
		}
		let units = message_texts(messages);
		if units.is_empty() {
			return Ok(None);
		}
		let results = evaluate_gateway(&self.state, &rules, &units, billing, subject.api_key_id).await;
		Ok(Some(rules.into_iter().zip(results).filter_map(|(rule, result)| Some((rule, result?))).unzip()))
	}
}

/// A prompt as the user message the rules read; `None` when there is nothing to check.
#[must_use]
pub fn prompt_message(prompt: &str) -> Option<Message> {
	(!prompt.trim().is_empty()).then(|| Message {
		role: Role::User,
		parts: vec![ContentPart::Text(prompt.to_owned())],
		name: None,
		is_error: None,
	})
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

/// The winning enforced rule's block or reroute, else `otherwise` (a web chat's pin, or passing).
fn outcome(rules: &[GuardRule], results: &[GuardRuleResult], chat_id: Option<Uuid>, otherwise: Outcome) -> Outcome {
	match decide(results, false).map(|index| (index, results[index].action.as_ref())) {
		Some((index, Some(GuardAction::Block { .. }))) => Outcome::Block(blocked(block_message(&rules[index], &results[index]))),
		Some((index, Some(GuardAction::Reroute { model_id }))) => Outcome::Reroute {
			model_id: Some(*model_id),
			pin: chat_id.map(|chat_id| (chat_id, rules[index].id)),
		},
		_ => otherwise,
	}
}

/// Live checks are billed to the request's subject as `guard`.
fn billing<'a>(subject: &'a GuardSubject, chat_id: Option<Uuid>, metadata: &BTreeMap<String, String>) -> GuardBilling<'a> {
	GuardBilling {
		subject,
		request_type: "guard",
		event_id: None,
		chat_id,
		within: metadata.get(BUDGET_RESERVATION_METADATA_KEY).and_then(|value| Uuid::parse_str(value).ok()),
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
	async fn handle(&self, mut request: ChatRequestIR, cancel: CancellationToken, next: &dyn RequestHandler) -> anyhow::Result<ChatStream> {
		let admission = match self.check(&request.messages, &request.metadata).await? {
			Outcome::Pass => return next.handle(request, cancel).await,
			Outcome::Block(error) => {
				record_guard_action(crate::types::GUARD_BLOCKED);
				return Err(error.into());
			}
			Outcome::Reroute { .. } if request.metadata.get("oxide_request_type").is_some_and(|kind| kind == "arena") => {
				record_guard_action(crate::types::GUARD_BLOCKED);
				return Err(blocked(I18n::get().translate("guard.reroute_arena", &None)).into());
			}
			Outcome::Reroute { model_id, pin } => match self.reroute(&mut request, model_id, pin).await {
				Ok(admission) => {
					record_guard_action("rerouted");
					admission
				}
				Err(error) => {
					record_guard_action(crate::types::GUARD_BLOCKED);
					return Err(error.into());
				}
			},
		};
		let stream = next.handle(request, cancel).await?;
		Ok(Box::new(stream.map(move |event| {
			let _held = &admission;
			event
		})))
	}
}
