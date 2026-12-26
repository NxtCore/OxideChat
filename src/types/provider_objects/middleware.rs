use super::{ObjectKind, ProviderJob, ProviderObject, is_finished};
use crate::types::chat::runner::agent::prompt_bytes;
use crate::types::chat::runner::prepare::output_estimate;
use crate::types::models::{Model, ModelPricing};
use crate::types::{JobState, PROVIDER_ID_METADATA_KEY, TokenEstimate};
use async_trait::async_trait;
use chrono::Utc;
use futures_util::StreamExt;
use omniference::middleware::{ChatStream, Middleware, RequestHandler};
use omniference::stream::StreamEvent;
use omniference::types::{ChatRequestIR, Protocol};
use serde_json::Value;
use sqlx::types::Json;
use std::sync::Arc;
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
	async fn pending(&self, request: &ChatRequestIR) -> Option<PendingResponse> {
		let body = request.openai_responses_request.as_deref()?;
		let provider = &request.model.provider;
		if body["store"] == false || provider.route(Protocol::StoredResponses).is_none() {
			return None;
		}
		let uuid = |key: &str| request.metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
		let (api_key_id, provider_id) = (uuid("oxide_api_key_id")?, uuid(PROVIDER_ID_METADATA_KEY)?);
		let job = if body["background"] == true { Some(self.job(request, uuid("oxide_model_id")?).await) } else { None };
		Some(PendingResponse {
			state: Arc::clone(&self.state),
			provider_id,
			provider_name: provider.name.clone(),
			api_key_id,
			job,
			object_id: None,
		})
	}

	async fn job(&self, request: &ChatRequestIR, model_id: Uuid) -> ProviderJob {
		let pool = &self.state.db;
		let estimated_cost = match Model::find_by_id(pool, &model_id).await {
			Ok(Some(model)) => {
				let output = request.sampling.max_tokens.map_or_else(|| output_estimate(&model), u64::from);
				let tokens = TokenEstimate::text(TokenEstimate::input_for_bytes(prompt_bytes(&request.messages)), output);
				ModelPricing::charged_estimate(pool, &model_id, tokens).await.ok().flatten()
			}
			_ => None,
		};
		ProviderJob {
			model: request.model.model_id.clone(),
			metadata: request.metadata.clone(),
			estimated_cost: estimated_cost.unwrap_or_default(),
			created: Value::Null,
		}
	}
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
			self.remember(id.to_owned()).await;
		}
		if self.object_id.is_some() && self.job.is_some() && response["status"].is_string() && is_finished(response) {
			self.job = None;
			if let Some(object) = self.object(None)
				&& let Err(error) = object.take_job(&self.state.db).await
			{
				tracing::error!(%error, object_id = %object.object_id, "failed to close a background response");
			}
		}
	}

	/// A background response is stored before the client learns its ID; for others the reply does not wait.
	async fn remember(&self, object_id: String) {
		let (state, provider_id, api_key_id, job) = (Arc::clone(&self.state), self.provider_id, self.api_key_id, self.job.clone());
		let background = job.is_some();
		let store = async move {
			let object = (ObjectKind::Response, object_id.as_str());
			if let Err(error) = ProviderObject::insert(&state.db, object, &provider_id, &api_key_id, job.as_ref()).await {
				tracing::error!(%error, %object_id, "failed to remember a stored response");
			}
		};
		if background {
			store.await;
		} else {
			tokio::spawn(store);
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
			&& let Some(object) = self.object(Some(job))
		{
			object.watch(Arc::clone(&self.state));
		}
	}
}

#[async_trait]
impl Middleware for StoredResponsesMiddleware {
	async fn handle(&self, request: ChatRequestIR, cancel: CancellationToken, next: &dyn RequestHandler) -> anyhow::Result<ChatStream> {
		let pending = self.pending(&request).await;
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
