//! Fallback: a gateway model request goes to its targets in turn until one answers, with retries, a cooldown per
//! target and a timeout to the first chunk; budget is reserved per attempt and only the attempt that answers is billed.

use super::pins::{GatewayRoutePin, pin_key};
use crate::types::conversation::MessageHash;
use crate::types::guard::{ROUTED_FROM_METADATA_KEY, budget_subject, subject_of};
use crate::types::rag::{model_kind, model_ref};
use crate::types::{BUDGET_RESERVATION_METADATA_KEY, BudgetAdmission, JobState, TokenEstimate};
use arc_swap::ArcSwap;
use async_trait::async_trait;
use futures_util::StreamExt;
use omniference::adapter::AdapterError;
use omniference::middleware::{ChatStream, Middleware, RequestHandler};
use omniference::stream::StreamEvent;
use omniference::types::ChatRequestIR;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, OnceLock};
use std::time::{Duration, Instant};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// Request metadata key carrying the other targets the key's team may use, comma separated, in the order to try them.
pub const GATEWAY_FALLBACKS_METADATA_KEY: &str = "oxide_gateway_fallbacks";
/// Request metadata key carrying how many more rounds over the targets a failed request may make.
pub const GATEWAY_RETRIES_METADATA_KEY: &str = "oxide_gateway_retries";
/// Request metadata key carrying the time to the first chunk of a streamed request, in milliseconds.
pub const GATEWAY_TIMEOUT_METADATA_KEY: &str = "oxide_gateway_first_chunk_timeout_ms";
/// Request metadata key carrying the admitted token estimate as `input,output`, reserved again for other targets.
pub const GATEWAY_ESTIMATE_METADATA_KEY: &str = "oxide_gateway_estimate";
/// How long a target that failed is tried only after the others.
pub const TARGET_COOLDOWN: Duration = Duration::from_secs(30);

static COOLDOWNS: LazyLock<ArcSwap<HashMap<Uuid, Instant>>> = LazyLock::new(ArcSwap::default);

tokio::task_local! {
	static SERVED: Arc<OnceLock<ServedTarget>>;
}

/// The target that answered a gateway request, when it is not the one the request was admitted for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ServedTarget {
	pub model_id: Uuid,
	pub provider_name: String,
	pub engine_model_id: String,
}

/// Runs `future` (a gateway skin handler) and returns what it answered with the target that served it, when the
/// fallback middleware moved the request to another target than the admitted one.
pub async fn with_served_target<F: Future>(future: F) -> (F::Output, Option<ServedTarget>) {
	let served = Arc::new(OnceLock::new());
	let output = SERVED.scope(Arc::clone(&served), future).await;
	(output, served.get().cloned())
}

/// Whether `model_id` failed within the last [`TARGET_COOLDOWN`] on this instance.
#[must_use]
pub fn cooling_down(model_id: &Uuid) -> bool {
	COOLDOWNS.load().get(model_id).is_some_and(|until| *until > Instant::now())
}

/// Marks `model_id` as failed for [`TARGET_COOLDOWN`] on this instance.
pub fn cool_down(model_id: Uuid) {
	let now = Instant::now();
	COOLDOWNS.rcu(|map| {
		let mut next: HashMap<Uuid, Instant> = map.iter().filter(|(_, until)| **until > now).map(|(id, until)| (*id, *until)).collect();
		next.insert(model_id, now + TARGET_COOLDOWN);
		Arc::new(next)
	});
}

/// What happens after a failed attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FailureAction {
	/// The target failed (connection, timeout, 429, 5xx): cool it down and try the next one.
	Retry,
	/// The target may not take this request (a local refusal): try the next one, without a cooldown, and leave it out
	/// of later rounds.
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
		Some(AdapterError::Invalid(_)) => FailureAction::Stop,
		Some(AdapterError::Forbidden { .. }) => FailureAction::Skip,
		_ => FailureAction::Retry,
	}
}

/// The order to try `targets` in (the admitted one first): the pinned target first, then every target not cooling
/// down, then those that are.
#[must_use]
pub fn attempt_order(targets: &[Uuid], pinned: Option<Uuid>, cooling: impl Fn(&Uuid) -> bool) -> Vec<Uuid> {
	let pinned = pinned.filter(|id| targets.contains(id));
	let order = pinned.into_iter().chain(targets.iter().copied().filter(|id| Some(*id) != pinned));
	let (warm, cold): (Vec<Uuid>, Vec<Uuid>) = order.partition(|id| !cooling(id));
	warm.into_iter().chain(cold).collect()
}

/// Whether an event leaves the attempt undecided: request IDs, metadata, costs and the raw opening or error events a
/// provider sends before any content.
fn before_content(event: &StreamEvent) -> bool {
	let named = |event: Option<&String>, data: &serde_json::Value| {
		let name = event.map(String::as_str).or_else(|| data.get("type").and_then(serde_json::Value::as_str));
		matches!(
			name,
			Some("message_start" | "ping" | "error" | "response.created" | "response.in_progress" | "response.failed")
		)
	};
	match event {
		StreamEvent::UpstreamRequestId { .. } | StreamEvent::OpenAIMetadata { .. } | StreamEvent::Cost { .. } | StreamEvent::Tokens { .. } => true,
		StreamEvent::AnthropicEvent { event, data } | StreamEvent::OpenAIResponsesEvent { event, data } => named(event.as_ref(), data),
		_ => false,
	}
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

	fn into_result(self) -> anyhow::Result<ChatStream> {
		match self {
			Self::Error(error) => Err(error),
			Self::Events { events, .. } => Ok(Box::new(futures_util::stream::iter(events))),
		}
	}
}

/// Sends one attempt and waits for its first content, within `timeout` when one is set.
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
				break;
			}
		}
		Ok(Box::new(futures_util::stream::iter(held).chain(stream)) as ChatStream)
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
	targets: Vec<Uuid>,
	rounds: usize,
	timeout: Option<Duration>,
	estimate: TokenEstimate,
}

impl Plan {
	/// The plan of a gateway model request the guard did not reroute; `None` for every other request.
	fn of(request: &ChatRequestIR) -> Option<Self> {
		let metadata = &request.metadata;
		if metadata.contains_key(ROUTED_FROM_METADATA_KEY) {
			return None;
		}
		let uuid = |key: &str| metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
		let fallbacks = metadata.get(GATEWAY_FALLBACKS_METADATA_KEY)?;
		let admitted = uuid("oxide_model_id")?;
		let targets = std::iter::once(admitted)
			.chain(fallbacks.split(',').filter_map(|id| Uuid::parse_str(id).ok()))
			.collect();
		let (input, output) = metadata.get(GATEWAY_ESTIMATE_METADATA_KEY).and_then(|value| value.split_once(','))?;
		Some(Self {
			gateway_id: uuid(super::GATEWAY_MODEL_METADATA_KEY)?,
			api_key_id: uuid("oxide_api_key_id"),
			admitted,
			targets,
			rounds: metadata.get(GATEWAY_RETRIES_METADATA_KEY).and_then(|value| value.parse::<usize>().ok()).unwrap_or(0) + 1,
			timeout: metadata
				.get(GATEWAY_TIMEOUT_METADATA_KEY)
				.and_then(|value| value.parse().ok())
				.filter(|_| request.stream)
				.map(Duration::from_millis),
			estimate: TokenEstimate::text(input.parse().unwrap_or(0), output.parse().unwrap_or(0)),
		})
	}
}

/// Tries a gateway model's targets in turn (see the module docs). Registered after [`crate::types::GuardMiddleware`],
/// so a prompt is checked once and a guard reroute wins, and before [`crate::types::ProviderRoutingMiddleware`], which
/// applies the allowlists of every target tried. Does nothing for requests without a gateway model.
pub struct GatewayFallbackMiddleware {
	state: Arc<JobState>,
}

impl GatewayFallbackMiddleware {
	#[must_use]
	pub fn new(state: Arc<JobState>) -> Self {
		Self { state }
	}

	async fn pinned(&self, plan: &Plan, key: Option<&MessageHash>) -> Option<Uuid> {
		let (api_key_id, key) = (plan.api_key_id?, key?);
		GatewayRoutePin::find(&self.state.db, &api_key_id, &plan.gateway_id, key)
			.await
			.inspect_err(|error| tracing::warn!(%error, "failed to read a gateway model pin"))
			.ok()
			.flatten()
	}

	async fn renew_pin(&self, plan: &Plan, key: Option<&MessageHash>, model_id: &Uuid) {
		let (Some(api_key_id), Some(key)) = (plan.api_key_id, key) else { return };
		if let Err(error) = GatewayRoutePin::renew(&self.state.db, &api_key_id, &plan.gateway_id, key, model_id).await {
			tracing::warn!(%error, "failed to pin a gateway model conversation");
		}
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
		Some(ServedTarget {
			model_id: *model_id,
			provider_name: kind.provider.name,
			engine_model_id: kind.model.model_id,
		})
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

	/// The attempt's request for `model_id` with its budget admission and the target it switched to; `None` to skip it.
	async fn prepare(&self, request: &ChatRequestIR, plan: &Plan, model_id: &Uuid) -> Option<(ChatRequestIR, BudgetAdmission, Option<ServedTarget>)> {
		let mut attempt = request.clone();
		if *model_id == plan.admitted {
			return Some((attempt, BudgetAdmission::default(), None));
		}
		let served = self.switch(&mut attempt, model_id).await?;
		let admission = self.reserve(&mut attempt, model_id, plan.estimate).await?;
		Some((attempt, admission, Some(served)))
	}
}

#[async_trait]
impl Middleware for GatewayFallbackMiddleware {
	async fn handle(&self, request: ChatRequestIR, cancel: CancellationToken, next: &dyn RequestHandler) -> anyhow::Result<ChatStream> {
		let Some(plan) = Plan::of(&request) else {
			return next.handle(request, cancel).await;
		};
		let key = pin_key(&request);
		let pinned = self.pinned(&plan, key.as_ref()).await;
		let order = attempt_order(&plan.targets, pinned, cooling_down);
		if order.len() == 1 && plan.rounds == 1 && plan.timeout.is_none() && order[0] == plan.admitted {
			let stream = next.handle(request, cancel).await?;
			self.renew_pin(&plan, key.as_ref(), &plan.admitted).await;
			return Ok(stream);
		}
		let mut last: Option<Failure> = None;
		let mut excluded = Vec::new();
		for model_id in std::iter::repeat_n(&order, plan.rounds).flatten() {
			if excluded.contains(model_id) {
				continue;
			}
			let Some((attempt_request, admission, served)) = self.prepare(&request, &plan, model_id).await else {
				continue;
			};
			let attempt_cancel = cancel.child_token();
			match attempt(next, attempt_request, attempt_cancel.clone(), plan.timeout).await {
				Ok(stream) => {
					self.renew_pin(&plan, key.as_ref(), model_id).await;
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
					match failure.action() {
						FailureAction::Stop => return failure.into_result(),
						FailureAction::Retry => cool_down(*model_id),
						FailureAction::Exclude => {
							cool_down(*model_id);
							excluded.push(*model_id);
						}
						FailureAction::Skip => excluded.push(*model_id),
					}
					last = Some(failure);
				}
			}
		}
		match last {
			Some(failure) => failure.into_result(),
			None => Err(AdapterError::Forbidden {
				code: "budget_exceeded".to_string(),
				message: crate::i18n::I18n::get().translate("gateway.errors.budget_exceeded", &None),
			}
			.into()),
		}
	}
}
