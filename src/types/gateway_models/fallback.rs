//! Fallback: a gateway model request goes to its targets in turn until one answers, with retries, a cooldown per
//! target and a timeout to the first chunk; budget is reserved per attempt and only the attempt that answers is billed.

use super::GatewayModelChoice;
use super::pins::{GatewayRoutePin, pin_key};
use crate::types::conversation::MessageHash;
use crate::types::guard::{GuardMiddleware, ROUTED_FROM_METADATA_KEY, budget_subject, subject_of};
use crate::types::rag::{model_kind, model_ref};
use crate::types::{BACKGROUND_METADATA_KEY, BUDGET_RESERVATION_METADATA_KEY, BudgetAdmission, JobState, TokenEstimate};
use arc_swap::ArcSwap;
use async_trait::async_trait;
use futures_util::StreamExt;
use omniference::adapters::AdapterError;
use omniference::middleware::{ChatStream, Middleware, RequestHandler};
use omniference::stream::StreamEvent;
use omniference::types::ChatRequestIR;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, OnceLock};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// Request metadata key carrying a [`GatewayPlan`] as JSON.
pub const GATEWAY_PLAN_METADATA_KEY: &str = "oxide_gateway_plan";
/// How long a target that failed is tried only after the others.
pub const TARGET_COOLDOWN: Duration = Duration::from_secs(30);

static COOLDOWNS: LazyLock<ArcSwap<HashMap<(Uuid, Uuid), Instant>>> = LazyLock::new(ArcSwap::default);

/// What admission hands [`GatewayFallbackMiddleware`] to try a gateway model's other targets.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GatewayPlan {
	#[serde(flatten)]
	pub choice: GatewayModelChoice,
	/// The admitted token estimate as input and output tokens, reserved again for other targets.
	pub estimate: (u64, u64),
	/// The service tier the admitted estimate was priced at.
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub service_tier: Option<String>,
}

impl GatewayPlan {
	/// The plan as the value of [`GATEWAY_PLAN_METADATA_KEY`].
	#[must_use]
	pub fn encode(&self) -> String {
		serde_json::to_string(self).unwrap_or_default()
	}
}

tokio::task_local! {
	static SERVED: Arc<OnceLock<ServedTarget>>;
}

/// The target that answered a gateway request, when it is not the one the request was admitted for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServedTarget {
	pub model_id: Uuid,
	pub provider_name: String,
	pub engine_model_id: String,
	/// Whether a warning budget was exhausted for this target's reservation.
	pub budget_warn: bool,
}

/// Runs `future` (a gateway skin handler) and returns what it answered with the target that served it, when the
/// fallback middleware moved the request to another target than the admitted one.
pub async fn with_served_target<F: Future>(future: F) -> (F::Output, Option<ServedTarget>) {
	let served = Arc::new(OnceLock::new());
	let output = SERVED.scope(Arc::clone(&served), future).await;
	(output, served.get().cloned())
}

/// Whether the target `model_id` of the gateway model `gateway_id` failed within the last [`TARGET_COOLDOWN`] on this
/// instance. Cooldowns are kept per gateway model, since its timeout decides what counts as failed.
#[must_use]
pub fn cooling_down(gateway_id: &Uuid, model_id: &Uuid) -> bool {
	COOLDOWNS.load().get(&(*gateway_id, *model_id)).is_some_and(|until| *until > Instant::now())
}

/// Marks the target `model_id` of the gateway model `gateway_id` as failed for [`TARGET_COOLDOWN`] on this instance.
pub fn cool_down(gateway_id: Uuid, model_id: Uuid) {
	let now = Instant::now();
	COOLDOWNS.rcu(|map| {
		let mut next: HashMap<(Uuid, Uuid), Instant> = map.iter().filter(|(_, until)| **until > now).map(|(key, until)| (*key, *until)).collect();
		next.insert((gateway_id, model_id), now + TARGET_COOLDOWN);
		Arc::new(next)
	});
}

/// What happens after a failed attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailureAction {
	/// The target failed (connection, timeout, 429, 5xx): cool it down and try the next one.
	Retry,
	/// The target may not take this request (a local refusal, or an adapter that cannot represent it, such as a
	/// reasoning budget the Responses API has no field for; the skin already refused malformed requests): try the next
	/// one, without a cooldown, and leave it out of later rounds.
	Skip,
	/// The provider refused our credentials (401, 403): cool the target down, try the next one and leave it out of
	/// later rounds, since retrying it cannot help.
	Exclude,
	/// The request itself was refused (400, 413, 422): answer with it.
	Stop,
}

/// What to do after an upstream status or error code; a status wins over the code.
#[must_use]
pub fn status_action(status: Option<u16>, code: &str) -> FailureAction {
	let status = status.or_else(|| code.parse().ok()).or(match code {
		"invalid_request_error" | "invalid_prompt" | "context_length_exceeded" | "string_above_max_length" | "invalid_value" => Some(400),
		"authentication_error" | "permission_error" => Some(401),
		"request_too_large" => Some(413),
		_ => None,
	});
	match status {
		Some(400 | 413 | 422) => FailureAction::Stop,
		Some(401 | 403) => FailureAction::Exclude,
		_ => FailureAction::Retry,
	}
}

/// What to do after an attempt failed before its stream started.
#[must_use]
pub fn error_action(error: &anyhow::Error) -> FailureAction {
	match error.downcast_ref::<AdapterError>() {
		Some(AdapterError::Provider { http_status, code, .. }) => status_action(*http_status, code),
		Some(AdapterError::Invalid(_)) => FailureAction::Skip,
		Some(AdapterError::Forbidden { .. }) => FailureAction::Skip,
		_ => FailureAction::Retry,
	}
}

/// The order to try `targets` in (the admitted one first): the pinned target first, then every target not cooling
/// down, then those that are. A cooldown beats a pin: a pinned target that is cooling down goes after the warm ones.
#[must_use]
pub fn attempt_order(targets: &[Uuid], pinned: Option<Uuid>, cooling: impl Fn(&Uuid) -> bool) -> Vec<Uuid> {
	let pinned = pinned.filter(|id| targets.contains(id));
	let order = pinned.into_iter().chain(targets.iter().copied().filter(|id| Some(*id) != pinned));
	let (warm, cold): (Vec<Uuid>, Vec<Uuid>) = order.partition(|id| !cooling(id));
	warm.into_iter().chain(cold).collect()
}

/// The attempts of one gateway model request: its targets in [`attempt_order`], once per round, without the targets
/// left out on the way. Chat and non-chat fallback both walk the targets through it, so they skip, cool down and
/// leave out targets by the same rules.
#[derive(Debug)]
pub struct TargetWalk {
	gateway_id: Uuid,
	order: Vec<Uuid>,
	attempts: usize,
	excluded: Vec<Uuid>,
	next: usize,
}

impl TargetWalk {
	#[must_use]
	pub fn new(gateway_id: Uuid, targets: &[Uuid], pinned: Option<Uuid>, rounds: usize) -> Self {
		let order = attempt_order(targets, pinned, |id| cooling_down(&gateway_id, id));
		Self {
			gateway_id,
			attempts: order.len() * rounds.max(1),
			order,
			excluded: Vec::new(),
			next: 0,
		}
	}

	/// The next target to try, and whether it is the request's first attempt.
	pub fn next_target(&mut self) -> Option<(Uuid, bool)> {
		while self.next < self.attempts {
			let index = self.next;
			self.next += 1;
			let model_id = self.order[index % self.order.len()];
			if !self.excluded.contains(&model_id) {
				return Some((model_id, index == 0));
			}
		}
		None
	}

	/// Leaves `model_id` out of the rest of the walk.
	pub fn exclude(&mut self, model_id: Uuid) {
		self.excluded.push(model_id);
	}

	/// Acts on `action` after `model_id` failed; `true` when the request is answered with that failure.
	pub fn failed(&mut self, model_id: Uuid, action: FailureAction) -> bool {
		match action {
			FailureAction::Stop => return true,
			FailureAction::Retry => cool_down(self.gateway_id, model_id),
			FailureAction::Exclude => {
				cool_down(self.gateway_id, model_id);
				self.exclude(model_id);
			}
			FailureAction::Skip => self.exclude(model_id),
		}
		false
	}
}

/// Whether an event leaves the attempt undecided: request IDs, metadata, costs and the raw opening or error events a
/// provider sends before any content, including empty text blocks and chunks that only carry a role.
fn before_content(event: &StreamEvent) -> bool {
	match event {
		StreamEvent::UpstreamRequestId { .. } | StreamEvent::OpenAIMetadata { .. } | StreamEvent::Cost { .. } | StreamEvent::Tokens { .. } => true,
		StreamEvent::AnthropicEvent { event, data } | StreamEvent::OpenAIResponsesEvent { event, data } => opening(event.as_deref(), data),
		StreamEvent::OpenAIChatCompletionChunk { chunk } => empty_chunk(chunk),
		_ => false,
	}
}

/// A raw Anthropic or Responses event that opens the answer without content in it.
fn opening(event: Option<&str>, data: &Value) -> bool {
	match event.or_else(|| data.get("type").and_then(Value::as_str)) {
		Some("message_start" | "ping" | "error" | "response.created" | "response.in_progress" | "response.failed" | "response.content_part.added") => true,
		Some("content_block_start") => {
			let block = data.get("content_block");
			matches!(kind(block), Some("text" | "thinking")) && ["text", "thinking"].iter().all(|key| block.and_then(|block| block.get(key)).is_none_or(empty))
		}
		Some("response.output_item.added") => matches!(kind(data.get("item")), Some("message" | "reasoning")),
		_ => false,
	}
}

/// A Chat Completions chunk with no content, tool call or finish reason in any choice, such as the first one that
/// only names the role.
fn empty_chunk(chunk: &Value) -> bool {
	chunk.get("choices").and_then(Value::as_array).is_some_and(|choices| {
		choices.iter().all(|choice| {
			choice.get("finish_reason").is_none_or(Value::is_null)
				&& choice
					.get("delta")
					.and_then(Value::as_object)
					.is_none_or(|delta| delta.iter().all(|(key, value)| key == "role" || empty(value)))
		})
	})
}

fn kind(value: Option<&Value>) -> Option<&str> {
	value.and_then(|value| value.get("type")).and_then(Value::as_str)
}

fn empty(value: &Value) -> bool {
	value.is_null() || value.as_str() == Some("") || value.as_array().is_some_and(Vec::is_empty)
}

/// A failed attempt: an error before the stream, or the events of a stream that failed before its first content.
enum Failure {
	Error(anyhow::Error),
	Events { code: String, events: Vec<StreamEvent> },
}

impl Failure {
	fn action(&self) -> FailureAction {
		match self {
			Self::Error(error) => error_action(error),
			Self::Events { code, .. } => status_action(None, code),
		}
	}

	/// Whether the provider named a response and did not say that it failed, so one in the background runs on.
	fn may_run_on(&self) -> bool {
		let Self::Events { events, .. } = self else { return false };
		let responses = || events.iter().filter_map(|event| if let StreamEvent::OpenAIResponsesEvent { data, .. } = event { data.get("response") } else { None });
		responses().any(|response| response["id"].is_string()) && !responses().any(|response| response["status"] == "failed")
	}

	fn into_result(self) -> anyhow::Result<ChatStream> {
		match self {
			Self::Error(error) => Err(error),
			Self::Events { events, .. } => Ok(Box::new(futures_util::stream::iter(events))),
		}
	}
}

/// Sends one attempt and waits for its first content, within `timeout` when one is set; a stream that ends before
/// any content failed.
async fn attempt(next: &dyn RequestHandler, request: ChatRequestIR, cancel: CancellationToken, timeout: Option<Duration>) -> Result<ChatStream, Failure> {
	let started = async {
		let mut stream = next.handle(request, cancel).await.map_err(Failure::Error)?;
		let mut held = Vec::new();
		while let Some(event) = stream.next().await {
			if let StreamEvent::Error { code, .. } = &event {
				let code = code.clone();
				held.push(event);
				return Err(Failure::Events { code, events: held });
			}
			let undecided = before_content(&event);
			held.push(event);
			if !undecided {
				return Ok(Box::new(futures_util::stream::iter(held).chain(stream)) as ChatStream);
			}
		}
		Err(Failure::Events {
			code: "empty_response".to_string(),
			events: held,
		})
	};
	match timeout {
		Some(timeout) => tokio::time::timeout(timeout, started)
			.await
			.unwrap_or_else(|_| Err(Failure::Error(AdapterError::Timeout.into()))),
		None => started.await,
	}
}

/// A gateway model request as the admission left it.
struct Plan {
	gateway_id: Uuid,
	api_key_id: Option<Uuid>,
	admitted: Uuid,
	/// The admitted target's budget reservation, released once another attempt reserves its own.
	reservation: Option<Uuid>,
	targets: Vec<Uuid>,
	rounds: usize,
	timeout: Option<Duration>,
	estimate: TokenEstimate,
}

impl Plan {
	/// The plan of a gateway model request the guard did not reroute; `None` for every other request.
	fn of(request: &ChatRequestIR) -> Option<Self> {
		let metadata = &request.metadata;
		let encoded = metadata.get(GATEWAY_PLAN_METADATA_KEY)?;
		if metadata.contains_key(ROUTED_FROM_METADATA_KEY) {
			return None;
		}
		let uuid = |key: &str| metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
		let (plan, admitted) = match (serde_json::from_str::<GatewayPlan>(encoded), uuid("oxide_model_id")) {
			(Ok(plan), Some(admitted)) => (plan, admitted),
			(plan, _) => {
				tracing::error!(error = ?plan.err(), "a gateway model request has an unreadable fallback plan; sending it without fallback");
				return None;
			}
		};
		let GatewayPlan { choice, estimate: (input, output), service_tier } = plan;
		Some(Self {
			gateway_id: choice.id,
			api_key_id: uuid("oxide_api_key_id"),
			admitted,
			reservation: uuid(BUDGET_RESERVATION_METADATA_KEY),
			targets: std::iter::once(admitted).chain(choice.fallbacks).collect(),
			rounds: usize::try_from(choice.retries).unwrap_or(0) + 1,
			timeout: choice
				.first_chunk_timeout_ms
				.and_then(|ms| u64::try_from(ms).ok())
				// A background response runs on, billed, when its connection is given up.
				.filter(|_| request.stream && !metadata.contains_key(BACKGROUND_METADATA_KEY))
				.map(Duration::from_millis),
			estimate: TokenEstimate::text(input, output).on_tier(service_tier),
		})
	}
}

/// Tries a gateway model's targets in turn (see the module docs). Registered after [`crate::types::GuardMiddleware`],
/// so a prompt is checked once and a guard reroute wins, and before [`crate::types::ProviderRoutingMiddleware`], which
/// applies the allowlists of every target tried. Does nothing for requests without a gateway model.
pub struct GatewayFallbackMiddleware {
	state: Arc<JobState>,
	guard: GuardMiddleware,
}

/// Why an attempt was not sent.
enum Skipped {
	/// The target can no longer be used or cannot read the request.
	Unavailable,
	/// The budget refused the target.
	Budget,
	/// A guard rule of the target refused the request.
	Refused(AdapterError),
}

impl GatewayFallbackMiddleware {
	#[must_use]
	pub fn new(state: Arc<JobState>) -> Self {
		Self {
			guard: GuardMiddleware::new(Arc::clone(&state)),
			state,
		}
	}

	async fn pinned(&self, plan: &Plan, key: Option<&MessageHash>) -> Option<Uuid> {
		let (api_key_id, key) = (plan.api_key_id.filter(|_| plan.targets.len() > 1)?, key?);
		GatewayRoutePin::find(&self.state.db, &api_key_id, &plan.gateway_id, key)
			.await
			.inspect_err(|error| tracing::warn!(%error, "failed to read a gateway model pin"))
			.ok()
			.flatten()
	}

	/// Pins the conversation to `model_id`. A pin that moves is written before the answer starts, so the next turn
	/// finds it; an unchanged pin is only marked as used, in the background and only while it still names `model_id`,
	/// so a late renewal never moves back a pin a later turn has moved.
	async fn renew_pin(&self, plan: &Plan, key: Option<MessageHash>, model_id: Uuid, pinned: Option<Uuid>) {
		let (Some(api_key_id), Some(key), true) = (plan.api_key_id, key, plan.targets.len() > 1) else { return };
		if pinned != Some(model_id) {
			if let Err(error) = GatewayRoutePin::renew(&self.state.db, &api_key_id, &plan.gateway_id, &key, &model_id).await {
				tracing::warn!(%error, "failed to pin a gateway model conversation");
			}
			return;
		}
		let (state, gateway_id) = (Arc::clone(&self.state), plan.gateway_id);
		tokio::spawn(async move {
			if let Err(error) = GatewayRoutePin::touch(&state.db, &api_key_id, &gateway_id, &key, &model_id).await {
				tracing::warn!(%error, "failed to renew a gateway model pin");
			}
		});
	}

	/// Points `request` at `model_id`, keeping the client's body when the target's provider speaks its protocol.
	/// `None` when the target can no longer be used, or cannot read a body the request has no other form of.
	async fn switch(&self, request: &mut ChatRequestIR, model_id: &Uuid) -> Option<ServedTarget> {
		let kind = model_kind(&self.state.db, model_id).await.ok().filter(|kind| kind.model_type == "chat")?;
		let target = model_ref(&kind.model, &kind.provider).await.ok()?;
		if let Some(protocol) = request.wire_protocol()
			&& !target.provider.endpoint.speaks(protocol)
		{
			if request.messages.is_empty() {
				return None;
			}
			request.openai_chat_request = None;
			request.openai_responses_request = None;
			request.anthropic_messages_request = None;
		}
		if !request.model.provider.name.eq_ignore_ascii_case(&target.provider.name) {
			request.provider_routing = None;
		}
		request.model = target;
		request.metadata.insert("oxide_model_id".to_string(), model_id.to_string());
		request.metadata.insert(crate::types::PROVIDER_ID_METADATA_KEY.to_string(), kind.provider.id.to_string());
		request.metadata.remove(crate::types::PROVIDER_KIND_METADATA_KEY);
		Some(ServedTarget {
			model_id: *model_id,
			provider_name: kind.provider.name,
			engine_model_id: kind.model.model_id,
			budget_warn: false,
		})
	}

	/// Sends a request with nothing to fall back to and hands its stream on at once, so the client gets its keep-alives.
	/// A failure before the first content still cools the target down by the rules of [`attempt`], for the other keys
	/// of the gateway model that have a target to fall back to.
	async fn pass_through(next: &dyn RequestHandler, request: ChatRequestIR, cancel: CancellationToken, (gateway_id, model_id): (Uuid, Uuid)) -> anyhow::Result<ChatStream> {
		let failed = move |action: FailureAction| {
			if matches!(action, FailureAction::Retry | FailureAction::Exclude) {
				cool_down(gateway_id, model_id);
			}
		};
		let stream = next.handle(request, cancel).await.inspect_err(|error| failed(error_action(error)))?;
		let decided = Arc::new(std::sync::atomic::AtomicBool::new(false));
		let watched = Arc::clone(&decided);
		let observed = stream.inspect(move |event| {
			if watched.load(std::sync::atomic::Ordering::Relaxed) {
				return;
			}
			if let StreamEvent::Error { code, .. } = event {
				watched.store(true, std::sync::atomic::Ordering::Relaxed);
				failed(status_action(None, code));
			} else if !before_content(event) {
				watched.store(true, std::sync::atomic::Ordering::Relaxed);
			}
		});
		let ended = futures_util::stream::poll_fn(move |_| {
			if !decided.swap(true, std::sync::atomic::Ordering::Relaxed) {
				failed(FailureAction::Retry);
			}
			std::task::Poll::Ready(None)
		});
		Ok(Box::new(observed.chain(ended)))
	}

	/// Reserves the attempt on its subject's budget for `model_id`; `None` when the budget refuses it.
	async fn reserve(&self, request: &mut ChatRequestIR, model_id: &Uuid, estimate: TokenEstimate) -> Option<BudgetAdmission> {
		let Some(subject) = budget_subject(&subject_of(&request.metadata)) else {
			return Some(BudgetAdmission::default());
		};
		let admission = self
			.state
			.budget_ledger
			.reserve_for_model(&self.state.db, subject, model_id, estimate)
			.await
			.inspect_err(|error| tracing::debug!(%error, %model_id, "gateway model target skipped by budget"))
			.ok()?;
		match &admission.reservation {
			Some(reservation) => request.metadata.insert(BUDGET_RESERVATION_METADATA_KEY.to_string(), reservation.id.to_string()),
			None => request.metadata.remove(BUDGET_RESERVATION_METADATA_KEY),
		};
		Some(admission)
	}

	/// The attempt's request for `model_id` with its budget admission and the target it switched to. The first attempt
	/// at the admitted target runs on the admission's reservation; every other attempt is checked by its target's guard
	/// rules and reserves on its own, after the admitted reservation is released unless usage was reported for it.
	async fn prepare(&self, request: &ChatRequestIR, plan: &Plan, model_id: &Uuid, first: bool) -> Result<(ChatRequestIR, BudgetAdmission, Option<ServedTarget>), Skipped> {
		let mut attempt = request.clone();
		if first && *model_id == plan.admitted {
			return Ok((attempt, BudgetAdmission::default(), None));
		}
		let mut served = self.switch(&mut attempt, model_id).await.ok_or(Skipped::Unavailable)?;
		if *model_id != plan.admitted {
			self.guard.check_target(&attempt.messages, &attempt.metadata).await.map_err(Skipped::Refused)?;
		}
		if let Some(reservation) = plan.reservation {
			self.state.budget_ledger.release(reservation);
		}
		let admission = self.reserve(&mut attempt, model_id, plan.estimate.clone()).await.ok_or(Skipped::Budget)?;
		served.budget_warn = admission.warn;
		Ok((attempt, admission, Some(served)))
	}
}

#[async_trait]
impl Middleware for GatewayFallbackMiddleware {
	async fn handle(&self, request: ChatRequestIR, cancel: CancellationToken, next: &dyn RequestHandler) -> anyhow::Result<ChatStream> {
		let Some(plan) = Plan::of(&request) else {
			return next.handle(request, cancel).await;
		};
		if plan.targets.len() == 1 && plan.rounds == 1 && plan.timeout.is_none() {
			return Self::pass_through(next, request, cancel, (plan.gateway_id, plan.admitted)).await;
		}
		let key = pin_key(&request);
		let pinned = self.pinned(&plan, key.as_ref()).await;
		let mut walk = TargetWalk::new(plan.gateway_id, &plan.targets, pinned, plan.rounds);
		let mut last: Option<Failure> = None;
		let mut guard_refused = false;
		let mut budget_refused = false;
		while let Some((model_id, first)) = walk.next_target() {
			let (attempt_request, admission, served) = match self.prepare(&request, &plan, &model_id, first).await {
				Ok(prepared) => prepared,
				Err(Skipped::Unavailable) => continue,
				Err(Skipped::Budget) => {
					budget_refused = true;
					continue;
				}
				Err(Skipped::Refused(error)) => {
					walk.exclude(model_id);
					last = Some(Failure::Error(error.into()));
					guard_refused = true;
					continue;
				}
			};
			let attempt_cancel = cancel.child_token();
			match attempt(next, attempt_request, attempt_cancel.clone(), plan.timeout).await {
				Ok(stream) => {
					self.renew_pin(&plan, key, model_id, pinned).await;
					if let Some(served) = served {
						let _ = SERVED.try_with(|cell| cell.set(served));
					}
					return Ok(Box::new(stream.map(move |event| {
						let _held = &admission;
						event
					})));
				}
				Err(failure) => {
					attempt_cancel.cancel();
					let runs_on = request.metadata.contains_key(BACKGROUND_METADATA_KEY) && failure.may_run_on();
					if walk.failed(model_id, failure.action()) || runs_on {
						return failure.into_result();
					}
					last = Some(failure);
					guard_refused = false;
				}
			}
		}
		let translate = |key: &str| crate::i18n::I18n::get().translate(key, &None);
		if guard_refused {
			crate::types::guard::record_guard_action(crate::types::GUARD_BLOCKED);
		}
		match last {
			Some(failure) => failure.into_result(),
			None if budget_refused => Err(AdapterError::Forbidden {
				code: "budget_exceeded".to_string(),
				message: translate("gateway.errors.budget_exceeded"),
			}
			.into()),
			None => Err(AdapterError::Provider {
				code: "gateway_model_unavailable".to_string(),
				message: translate("gateway.errors.gateway_model_unavailable"),
				http_status: Some(503),
				error_type: Some("server_error".to_string()),
				param: None,
				hints: Box::default(),
			}
			.into()),
		}
	}
}
