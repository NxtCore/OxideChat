use super::jobs::{Unfinished, Watched};
use super::{ObjectKind, ProviderJob, ProviderObject, is_finished};
use crate::types::chat::runner::prepare::output_estimate;
use crate::i18n::I18n;
use crate::types::gateway::estimate::inspect_map;
use crate::types::models::{Model, ModelPricing};
use crate::types::{BACKGROUND_METADATA_KEY, BudgetAdmission, JobState, PROVIDER_ID_METADATA_KEY, TokenEstimate};
use async_trait::async_trait;
use chrono::Utc;
use futures_util::StreamExt;
use omniference::adapters::AdapterError;
use omniference::middleware::{ChatStream, Middleware, RequestHandler};
use omniference::stream::StreamEvent;
use omniference::types::{ChatRequestIR, Protocol};
use serde_json::Value;
use sqlx::types::Json;
use std::sync::Arc;
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// Remembers whose every response a gateway request has a provider store, and records the usage of those that run on in
/// the background. Registered last, so it sees the target that is really asked.
pub struct StoredResponsesMiddleware {
	state: Arc<JobState>,
}

impl StoredResponsesMiddleware {
	#[must_use]
	pub fn new(state: Arc<JobState>) -> Self {
		Self { state }
	}

	/// What to remember about the response of `request`; `None` when no key will ask for it again.
	///
	/// # Errors
	///
	/// Refuses a background response of a provider that cannot be asked how it ended, since it would never be billed.
	async fn pending(&self, request: &ChatRequestIR) -> Result<Option<PendingResponse>, AdapterError> {
		let Some(body) = request.openai_responses_request.as_deref() else {
			// A target that does not speak Responses would answer in the foreground.
			let background = request.metadata.contains_key(BACKGROUND_METADATA_KEY);
			return if background { Err(background_unsupported()) } else { Ok(None) };
		};
		let provider = &request.model.provider;
		let uuid = |key: &str| request.metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
		let background = body["background"] == true;
		let (Some(api_key_id), Some(provider_id)) = (uuid("oxide_api_key_id"), uuid(PROVIDER_ID_METADATA_KEY)) else {
			return Ok(None);
		};
		if background && (provider.route(Protocol::StoredResponses).is_none() || !provider.endpoint.speaks(Protocol::Responses)) {
			return Err(background_unsupported());
		}
		if body["store"] == false && !background {
			return Ok(None);
		}
		let job = match uuid("oxide_model_id") {
			Some(model_id) if background => Some(self.job(request, model_id).await.map_err(|error| {
				tracing::error!(%error, "failed to price a background response");
				AdapterError::Internal(I18n::get().translate("gateway.errors.model_resolve", &None))
			})?),
			_ => None,
		};
		Ok(Some(PendingResponse {
			state: Arc::clone(&self.state),
			provider_id,
			provider_name: provider.name.clone(),
			api_key_id,
			job,
			object_id: None,
			stored: None,
			held: None,
			watched: None,
			finished: false,
			withheld: Vec::new(),
			recorded: false,
		}))
	}

	async fn job(&self, request: &ChatRequestIR, model_id: Uuid) -> Result<ProviderJob, sqlx::Error> {
		let pool = &self.state.db;
		let estimated_cost = match Model::find_with_limits(pool, &model_id).await? {
			Some(model) => ModelPricing::charged_estimate(pool, &model_id, job_estimate(request, &model)).await?,
			None => None,
		};
		Ok(ProviderJob {
			model: request.model.model_id.clone(),
			metadata: ProviderJob::kept_metadata(&request.metadata),
			estimated_cost: estimated_cost.unwrap_or_default(),
			created: None,
			relayed: true,
		})
	}
}

fn background_unsupported() -> AdapterError {
	AdapterError::Invalid(I18n::get().translate("gateway.errors.background_unsupported", &None))
}

/// The bounds the request itself was admitted with: input the body only names, such as an earlier response or a file,
/// may fill the model's context.
fn job_estimate(request: &ChatRequestIR, model: &Model) -> TokenEstimate {
	let body = request.openai_responses_request.as_deref().and_then(Value::as_object);
	let stats = body.map(inspect_map);
	let input = match (stats, model.context_length) {
		(Some(stats), Some(context)) if stats.has_external_input => u64::try_from(context).unwrap_or_default(),
		(Some(stats), _) => TokenEstimate::input_for_bytes(stats.bytes),
		(None, _) => 0,
	};
	let output = request.sampling.max_tokens.map_or_else(|| output_estimate(model), u64::from);
	let tier = body.and_then(|body| body.get("service_tier")?.as_str()).map(str::to_owned);
	TokenEstimate::text(input, output).on_tier(tier)
}

/// A response whose ID is not known yet, or a background response that has not finished in this stream. Dropping it, at
/// the end of the stream or when the client leaves, starts to watch what still runs.
struct PendingResponse {
	state: Arc<JobState>,
	provider_id: Uuid,
	provider_name: String,
	api_key_id: Uuid,
	/// Set while a background response runs.
	job: Option<ProviderJob>,
	object_id: Option<String>,
	/// Resolves once it was tried to store a response that does not run in the background.
	stored: Option<oneshot::Receiver<()>>,
	/// The job's own hold on the budgets, taken before the reply ends and with it the request's reservation.
	held: Option<BudgetAdmission>,
	/// Keeps [`super::resume_jobs`] from polling the job while it is streamed.
	watched: Option<Watched>,
	/// Whether the reply showed the response with a final status.
	finished: bool,
	/// Usage and cost named before that: placeholders of a response that only started, unless a final status follows.
	/// [`Unfinished`] keeps the cost middleware, which is behind this one, from recording them.
	withheld: Vec<StreamEvent>,
	/// Whether the usage was handed on, which the cost middleware records however the reply ends.
	recorded: bool,
}

impl PendingResponse {
	async fn observe(&mut self, event: &StreamEvent) {
		let response = match event {
			StreamEvent::OpenAIResponsesResponse { response } => response,
			StreamEvent::OpenAIResponsesEvent { data, .. } => &data["response"],
			_ => return,
		};
		if self.object_id.is_none()
			&& let Some(id) = response["id"].as_str().filter(|id| !id.is_empty())
		{
			self.object_id = Some(id.to_owned());
			self.remember().await;
		}
		if self.object_id.is_none() || !is_finished(ObjectKind::Response, response) {
			return;
		}
		self.finished = true;
		// A client may ask for the response as soon as it has the whole of it.
		if let Some(stored) = self.stored.take() {
			let _ = stored.await;
		}
	}

	/// What to hand on of a job's reply after `event`. Without usage in it, the job is left to be polled: a failed
	/// response streams none, and neither does one that could not be read.
	async fn pass_on(&mut self, event: StreamEvent) -> Vec<StreamEvent> {
		match &event {
			StreamEvent::Tokens { .. } | StreamEvent::Cost { .. } if !self.finished => {
				self.withheld.push(event);
				return Vec::new();
			}
			// A client may stop reading here.
			StreamEvent::Done | StreamEvent::Error { .. } => self.hold().await,
			StreamEvent::OpenAIResponsesResponse { response } if !is_finished(ObjectKind::Response, response) => self.hold().await,
			_ => {}
		}
		let mut events = vec![event];
		if self.finished {
			events.append(&mut self.withheld);
		}
		self.recorded |= events.iter().any(|event| matches!(event, StreamEvent::Tokens { .. } | StreamEvent::Cost { .. }));
		events
	}

	async fn hold(&mut self) {
		if let Some(job) = self.job.as_ref().filter(|_| !self.recorded && self.held.is_none()) {
			self.held = Some(job.hold(&self.state).await);
		}
	}

	/// Stores whose the response is. A background response is stored before the client learns its ID, others at the
	/// latest before the reply ends.
	async fn remember(&mut self) {
		let Some(object) = self.object(self.job.clone()) else { return };
		if self.job.is_some() {
			self.watched = Watched::start(object.key());
			object.store_once(Arc::clone(&self.state), self.api_key_id).await;
		} else {
			self.stored = Some(object.keep(Arc::clone(&self.state), self.api_key_id, None, true));
		}
	}

	fn object(&self, job: Option<ProviderJob>) -> Option<ProviderObject> {
		Some(ProviderObject {
			kind: ObjectKind::Response,
			object_id: self.object_id.clone()?,
			provider_id: self.provider_id,
			provider_name: self.provider_name.clone(),
			job: job.map(Json),
			created_at: Utc::now(),
		})
	}
}

impl Drop for PendingResponse {
	fn drop(&mut self) {
		let Some(job) = self.job.take() else { return };
		let (state, held) = (Arc::clone(&self.state), self.held.take());
		drop(self.watched.take());
		if self.recorded || (self.finished && !self.withheld.is_empty()) {
			if let Some(object) = self.object(None) {
				object.close(state, self.api_key_id);
			}
		} else if let Some(object) = self.object(Some(ProviderJob { relayed: false, ..job })) {
			drop(object.keep(state, self.api_key_id, held, false));
		}
	}
}

/// The reply and what keeps its placeholders unrecorded, which must outlive it: the cost middleware records when dropped.
struct Relay {
	stream: ChatStream,
	unfinished: Option<Unfinished>,
}

impl Relay {
	async fn next(&mut self, pending: &mut PendingResponse) -> Option<StreamEvent> {
		let event = self.stream.next().await?;
		pending.observe(&event).await;
		if pending.finished {
			self.unfinished = None;
		}
		Some(event)
	}
}

#[async_trait]
impl Middleware for StoredResponsesMiddleware {
	async fn handle(&self, mut request: ChatRequestIR, cancel: CancellationToken, next: &dyn RequestHandler) -> anyhow::Result<ChatStream> {
		let pending = self.pending(&request).await?;
		let unfinished = pending.as_ref().and_then(|pending| pending.job.as_ref()).map(|_| Unfinished::start(&mut request.metadata));
		let stream = next.handle(request, cancel).await?;
		let Some(mut pending) = pending else { return Ok(stream) };
		let mut relay = Relay { stream, unfinished };
		// The route goes on without the client until the provider named a background response, so it is not lost.
		let mut early = Vec::new();
		while pending.job.is_some() && pending.object_id.is_none() {
			let Some(event) = relay.next(&mut pending).await else { break };
			let failed = matches!(event, StreamEvent::Error { .. });
			early.push(event);
			if failed {
				break;
			}
		}
		let observed = async_stream::stream! {
			for event in early {
				for event in pending.pass_on(event).await {
					yield event;
				}
			}
			while let Some(event) = relay.next(&mut pending).await {
				if pending.job.is_none() {
					yield event;
					continue;
				}
				for event in pending.pass_on(event).await {
					yield event;
				}
			}
			pending.hold().await;
		};
		Ok(Box::new(Box::pin(observed)))
	}
}
