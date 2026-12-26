//! Video jobs: `POST /videos` is admitted like any inference request, but its usage is only known once the provider
//! finished the job, so it becomes a [`ProviderJob`] instead of being recorded with the response.

use super::media::{admit, run_with_fallback};
use crate::ai;
use crate::types::models::ModelPricing;
use crate::types::{
	GatewayForm, GatewayRequestScope, GatewayRoute, JobState, MediaKind, ObjectKind, PROVIDER_ID_METADATA_KEY, ProviderJob, ProviderObject, TokenEstimate,
};
use axum::body::{Body, to_bytes};
use axum::extract::{Extension, Request, State};
use axum::http::{HeaderValue, header::CONTENT_TYPE};
use axum::response::Response;
use chrono::Utc;
use omniference::skins::{OpenAIVideosSkin, SkinContext, SkinRequestMetadata};
use serde_json::{Map, Value};
use sqlx::types::Json;
use std::collections::BTreeMap;
use std::sync::Arc;
use uuid::Uuid;

/// Parts of a video form that are uploads.
pub const VIDEO_FILES: [&str; 1] = ["input_reference"];
const JOB_BODY_LIMIT: usize = 1024 * 1024;

/// What the client sent.
pub enum VideoBody {
	Json(Map<String, Value>),
	Form(GatewayForm),
}

impl VideoBody {
	fn fields(&self) -> Map<String, Value> {
		match self {
			Self::Json(body) => body.clone(),
			Self::Form(form) => form.fields(&VIDEO_FILES),
		}
	}

	fn request(&self, model: &str) -> Request {
		let body = match self {
			Self::Form(form) => return form.encode(Some(model)),
			Self::Json(body) => body,
		};
		let mut body = body.clone();
		body.insert("model".to_owned(), Value::String(model.to_owned()));
		let mut request = Request::new(Body::from(Value::Object(body).to_string()));
		request.headers_mut().insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
		request
	}
}

/// Starts a video job and watches it until its usage is recorded.
pub async fn run_video(state: &Arc<JobState>, scope: GatewayRequestScope<'_>, body: VideoBody) -> Response {
	let mut fields = body.fields();
	let admitted = match admit(state, scope, (GatewayRoute::VIDEOS, MediaKind::Video), &mut fields).await {
		Ok(admitted) => admitted,
		Err(response) => return *response,
	};
	let estimate = admitted.inference.estimate.clone();
	let (body, estimate) = (&body, &estimate);
	let payload = |model: String| async move { (body.request(&model), model) };
	let handler = |context: State<SkinContext>, metadata: Option<Extension<SkinRequestMetadata>>, (request, model): (Request, String)| async move {
		let job_metadata = metadata.as_ref().map(|Extension(metadata)| metadata.0.clone()).unwrap_or_default();
		let response = OpenAIVideosSkin::handle_create(context, metadata, request).await;
		if !response.status().is_success() {
			return response;
		}
		remember(state, response, (model, job_metadata, estimate.clone())).await
	};
	run_with_fallback(state, admitted, payload, handler).await
}

/// Stores the job the response names, so its owner can read it, and starts to watch it.
async fn remember(state: &Arc<JobState>, response: Response, (model, metadata, estimate): (String, BTreeMap<String, String>, TokenEstimate)) -> Response {
	let (parts, body) = response.into_parts();
	let bytes = to_bytes(body, JOB_BODY_LIMIT).await.unwrap_or_default();
	let created: Value = serde_json::from_slice(&bytes).unwrap_or_default();
	let uuid = |key: &str| metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
	let ids = (created["id"].as_str(), uuid(PROVIDER_ID_METADATA_KEY), uuid("oxide_api_key_id"), uuid("oxide_model_id"));
	if let (Some(object_id), Some(provider_id), Some(api_key_id), Some(model_id)) = ids
		&& let Some(target) = ai::resolve_model(&model).await
	{
		let estimated_cost = ModelPricing::charged_estimate(&state.db, &model_id, estimate).await.ok().flatten().unwrap_or_default();
		let object_id = object_id.to_owned();
		let job = ProviderJob {
			model: target.model_id,
			metadata,
			estimated_cost,
			created,
		};
		if let Err(error) = ProviderObject::insert(&state.db, (ObjectKind::Video, &object_id), &provider_id, &api_key_id, Some(&job)).await {
			tracing::error!(%error, %object_id, "failed to remember a video job");
		}
		let object = ProviderObject {
			kind: ObjectKind::Video,
			object_id,
			provider_id,
			provider_name: target.provider.name,
			job: Some(Json(job)),
			created_at: Utc::now(),
		};
		object.watch(Arc::clone(state));
	}
	Response::from_parts(parts, Body::from(bytes))
}
