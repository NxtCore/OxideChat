use super::{ObjectKind, ProviderJob, ProviderObject, is_finished};
use crate::types::chat::runner::prepare::output_estimate;
use crate::i18n::I18n;
use crate::types::gateway::estimate::inspect_map;
use crate::types::models::{Model, ModelPricing};
use crate::types::{JobState, PROVIDER_ID_METADATA_KEY, TokenEstimate};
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
		let Some(body) = request.openai_responses_request.as_deref() else { return Ok(None) };
		let provider = &request.model.provider;
		let uuid = |key: &str| request.metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
		let background = body["background"] == true;
		let (Some(api_key_id), Some(provider_id)) = (uuid("oxide_api_key_id"), uuid(PROVIDER_ID_METADATA_KEY)) else {
			return Ok(None);
		};
		if background && provider.route(Protocol::StoredResponses).is_none() {
			return Err(AdapterError::Invalid(I18n::get().translate("gateway.errors.background_unsupported", &None)));
		}
		if body["store"] == false && !background {
			return Ok(None);
		}
		let job = match uuid("oxide_model_id") {
			Some(model_id) if background => Some(self.job(request, model_id).await),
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
		}))
	}

	async fn job(&self, request: &ChatRequestIR, model_id: Uuid) -> ProviderJob {
		let pool = &self.state.db;
		let estimated_cost = match Model::find_by_id(pool, &model_id).await {
			Ok(Some(model)) => ModelPricing::charged_estimate(pool, &model_id, job_estimate(request, &model)).await.ok().flatten(),
			_ => None,
		};
		ProviderJob {
			model: request.model.model_id.clone(),
			metadata: request.metadata.clone(),
			estimated_cost: estimated_cost.unwrap_or_default(),
			created: None,
			relayed: true,
		}
	}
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
}

impl PendingResponse {
	async fn observe(&mut self, event: &StreamEvent) {
		let (response, streamed) = match event {
			StreamEvent::OpenAIResponsesResponse { response } => (response, false),
			StreamEvent::OpenAIResponsesEvent { data, .. } => (&data["response"], true),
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
		// A client may ask for the response as soon as it has the whole of it.
		if let Some(stored) = self.stored.take() {
			let _ = stored.await;
		}
		// The stream of a failed response ends in an error without its usage, so that one is left to be polled.
		let recorded = !streamed || matches!(response["status"].as_str(), Some("completed" | "incomplete"));
		if recorded && self.job.take().is_some() {
			self.close_job().await;
		}
	}

	/// Stores whose the response is. A background response is stored before the client learns its ID, others at the
	/// latest before the reply ends.
	async fn remember(&mut self) {
		let Some(object) = self.object(self.job.clone()) else { return };
		if self.job.is_some() {
			object.store_once(Arc::clone(&self.state), self.api_key_id).await;
		} else {
			self.stored = Some(object.keep(Arc::clone(&self.state), self.api_key_id));
		}
	}

	/// Closes the job of a response whose usage the reply records; when it could not be stored, its owner is stored now.
	async fn close_job(&self) {
		let Some(object) = self.object(None) else { return };
		match object.take_job(&self.state.db).await {
			Ok(Some(_)) => {}
			Ok(None) => drop(object.keep(Arc::clone(&self.state), self.api_key_id)),
			Err(error) => tracing::error!(%error, object_id = %object.object_id, "failed to close a background response"),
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
		if let Some(job) = self.job.take()
			&& let Some(object) = self.object(Some(ProviderJob { relayed: false, ..job }))
		{
			drop(object.keep(Arc::clone(&self.state), self.api_key_id));
		}
	}
}

#[async_trait]
impl Middleware for StoredResponsesMiddleware {
	async fn handle(&self, request: ChatRequestIR, cancel: CancellationToken, next: &dyn RequestHandler) -> anyhow::Result<ChatStream> {
		let pending = self.pending(&request).await?;
		let mut stream = next.handle(request, cancel).await?;
		let Some(mut pending) = pending else { return Ok(stream) };
		let observed = async_stream::stream! {
			while let Some(event) = stream.next().await {
				pending.observe(&event).await;
				yield event;
			}
		};
		Ok(Box::new(Box::pin(observed)))
	}
}
