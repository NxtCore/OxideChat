//! Video jobs: `POST /videos` is admitted like any inference request, but its usage is only known once the provider
//! finished the job, so it becomes a [`ProviderJob`] instead of being recorded with the response.

use super::media::{admit, run_with_fallback};
use super::stored::foreign_object;
use crate::types::models::ModelPricing;
use crate::types::{
	GatewayRequestScope, GatewayRoute, JobState, MediaKind, ObjectKind, PROVIDER_ID_METADATA_KEY, PromptFields, ProviderJob, ProviderObject, RoutingField,
	TokenEstimate, error_response, translation,
};
use axum::extract::{Extension, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use omniference::skins::common::SkinInputError;
use omniference::skins::{OpenAIVideosSkin, SkinContext, SkinRequestMetadata};
use omniference::types::{ImageInput, ModelOperation, VideoInput, VideoJob, VideoRequestIR};
use serde_json::{Map, Value};
use sqlx::types::Json;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

/// Waits before a video job that could not be stored is stored again.
const STORE_RETRIES: [Duration; 4] = [Duration::from_secs(1), Duration::from_secs(5), Duration::from_secs(30), Duration::from_secs(120)];

/// Starts a video job and watches it until its usage is recorded. `form` holds the uploaded image of a form (`Some(None)`
/// without one) and is `None` for a JSON body.
pub async fn run_video(state: &Arc<JobState>, scope: GatewayRequestScope<'_>, mut fields: Map<String, Value>, form: Option<Option<ImageInput>>) -> Response {
	let earlier = fields.get("previous_job_id").and_then(Value::as_str).map(|id| (ObjectKind::Video, id.to_owned()));
	if let Some(refusal) = foreign_object(state, scope.context, earlier.as_slice()).await {
		return refusal;
	}
	let admitted = match admit(state, scope, (GatewayRoute::VIDEOS, MediaKind::Video), &mut fields).await {
		Ok(admitted) => admitted,
		Err(response) => return *response,
	};
	let estimate = admitted.inference.estimate.clone();
	let prompt = PromptFields::of(MediaKind::Video, &fields);
	let payload = move |model: String, routing: Option<RoutingField>| {
		fields.insert("model".to_owned(), Value::String(model.clone()));
		if let Some((name, value)) = routing {
			fields.insert(name.to_owned(), value);
		}
		std::future::ready((model, fields, form))
	};
	let handler = |State(context): State<SkinContext>, metadata: Option<Extension<SkinRequestMetadata>>, (model, fields, form): (String, _, _)| {
		let (state, estimate) = (Arc::clone(state), estimate.clone());
		async move {
			let model = match context.resolve_model_for(&model, ModelOperation::VideoGeneration).await {
				Ok(model) => model,
				Err(response) => return response,
			};
			let mut request = match OpenAIVideosSkin::external_to_ir(fields, form, model) {
				Ok(request) => request,
				Err(SkinInputError::Json(error)) => return context.handle_json_error(error),
				Err(SkinInputError::Invalid(message)) => return error_response(StatusCode::BAD_REQUEST, message, "invalid_request_error", "invalid_request_body"),
			};
			// Vertex would read it with this server's Google access, not the client's.
			if matches!(&request.input, Some(VideoInput::Url(url)) if url.starts_with("gs://")) {
				return error_response(StatusCode::BAD_REQUEST, translation("gateway.errors.video_bucket"), "invalid_request_error", "invalid_request_body");
			}
			request.metadata = metadata.map(|Extension(metadata)| metadata.0).unwrap_or_default();
			// A client that leaves must not lose a job the provider already bills.
			let started = {
				let context = context.clone();
				tokio::spawn(async move { start(&state, &context, request, estimate).await })
			};
			started.await.unwrap_or_else(|error| {
				tracing::error!(%error, "starting a video job panicked");
				error_response(StatusCode::INTERNAL_SERVER_ERROR, translation("gateway.errors.request_conversion"), "server_error", "internal_error")
			})
		}
	};
	run_with_fallback(state, admitted, prompt, payload, handler).await
}

async fn start(state: &Arc<JobState>, context: &SkinContext, request: VideoRequestIR, estimate: TokenEstimate) -> Response {
	let (provider_name, model, metadata) = (request.model.provider.name.clone(), request.model.model_id.clone(), request.metadata.clone());
	let mut created = match context.video(request).await {
		Ok(created) => created,
		Err(error) => return context.handle_inference_error(&error),
	};
	let response = axum::Json(created.raw.clone()).into_response();
	let uuid = |key: &str| metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
	let ids = (uuid(PROVIDER_ID_METADATA_KEY), uuid("oxide_api_key_id"), uuid("oxide_model_id"));
	let (Some(provider_id), Some(api_key_id), Some(model_id)) = ids else {
		tracing::error!(object_id = %created.id, "a video job names no provider, key or model");
		return response;
	};
	let object_id = created.id.clone();
	keep_billed_fields(&mut created);
	let job = ProviderJob {
		model,
		metadata,
		estimated_cost: ModelPricing::charged_estimate(&state.db, &model_id, estimate).await.ok().flatten().unwrap_or_default(),
		created: Some(created),
		relayed: false,
	};
	remember(state, (object_id, provider_id, provider_name), &api_key_id, job).await;
	response
}

/// Leaves of the job as started only what its price is read from: the provider may repeat the prompt, which is not stored.
pub(crate) fn keep_billed_fields(created: &mut VideoJob) {
	const BILLED: [&str; 9] = ["id", "status", "usage", "seconds", "duration", "size", "resolution", "generate_audio", "service_tier"];
	if let Some(job) = created.raw.as_object_mut() {
		job.retain(|name, _| BILLED.contains(&name.as_str()));
	}
}

/// Stores the job, so its owner can read it, and starts to watch it once it is stored: a job without a row is not billed.
async fn remember(state: &Arc<JobState>, (object_id, provider_id, provider_name): (String, Uuid, String), api_key_id: &Uuid, job: ProviderJob) {
	let object = ProviderObject {
		kind: ObjectKind::Video,
		object_id,
		provider_id,
		provider_name,
		job: Some(Json(job)),
		created_at: Utc::now(),
	};
	let (state, api_key_id) = (Arc::clone(state), *api_key_id);
	if store(&state, &object, &api_key_id).await {
		object.watch(state);
		return;
	}
	tokio::spawn(async move {
		for wait in STORE_RETRIES {
			tokio::time::sleep(wait).await;
			if store(&state, &object, &api_key_id).await {
				object.watch(state);
				return;
			}
		}
		tracing::error!(object_id = %object.object_id, provider = %object.provider_name, "gave up on storing a video job; its usage is not recorded");
	});
}

async fn store(state: &JobState, object: &ProviderObject, api_key_id: &Uuid) -> bool {
	let job = object.job.as_ref().map(|Json(job)| job);
	ProviderObject::insert(&state.db, (object.kind, &object.object_id), &object.provider_id, api_key_id, job)
		.await
		.inspect_err(|error| tracing::error!(%error, object_id = %object.object_id, "failed to remember a video job"))
		.is_ok()
}
