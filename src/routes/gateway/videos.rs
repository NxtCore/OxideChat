//! Video jobs: `POST /videos` is admitted like any inference request, but its usage is only known once the provider
//! finished the job, so it becomes a [`ProviderJob`] instead of being recorded with the response.

use super::media::{admit, run_with_fallback};
use super::stored::unknown_object;
use crate::types::gateway::estimate::{ambiguous_video_field, read_audio_flag, uncounted_video_field};
use crate::types::models::ModelPricing;
use crate::types::{
	GatewayAuthContext, GatewayRequestScope, GatewayRoute, JobState, MayHaveStarted, MediaKind, ObjectKind, PROVIDER_ID_METADATA_KEY, PromptFields, ProviderJob, ProviderObject, RoutingField,
	TokenEstimate, error_response, spawn_store, translation,
};
use crate::utils::gateway_limits;
use axum::extract::{Extension, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use omniference::adapters::InferenceError;
use omniference::skins::common::SkinInputError;
use omniference::skins::{OpenAIVideosSkin, SkinContext, SkinRequestMetadata};
use omniference::types::{ImageInput, ModelOperation, VideoInput, VideoJob, VideoRequestIR};
use rust_decimal::{Decimal, prelude::ToPrimitive};
use serde_json::{Map, Value};
use sqlx::types::Json;
use std::sync::Arc;
use tokio::sync::oneshot;
use uuid::Uuid;

/// Starts a video job and watches it until its usage is recorded. `form` holds the uploaded image of a form (`Some(None)`
/// without one) and is `None` for a JSON body.
pub async fn run_video(state: &Arc<JobState>, mut scope: GatewayRequestScope<'_>, mut fields: Map<String, Value>, form: Option<Option<ImageInput>>) -> Response {
	if let Some(field) = ambiguous_video_field(&fields) {
		let message = translation("gateway.errors.video_ambiguous").replace("{field}", field);
		return error_response(StatusCode::BAD_REQUEST, message, "invalid_request_error", "invalid_request_body");
	}
	if let Some(field) = uncounted_video_field(&fields) {
		let message = translation("gateway.errors.video_uncounted").replace("{field}", &field);
		return error_response(StatusCode::BAD_REQUEST, message, "invalid_request_error", "invalid_request_body");
	}
	read_audio_flag(&mut fields, form.is_some());
	let earlier = match find_earlier(state, scope.context, fields.get("previous_job_id")).await {
		Ok(earlier) => earlier,
		Err(refusal) => return *refusal,
	};
	scope.responses.keeper = earlier.as_ref().map(|video| video.provider_id);
	let admitted = match admit(state, scope, (GatewayRoute::VIDEOS, MediaKind::Video), &mut fields).await {
		Ok(admitted) => admitted,
		Err(response) => return *response,
	};
	// Another provider may have a video of someone else under the ID.
	if let Some(earlier) = earlier.filter(|video| video.provider_id != admitted.inference.provider_id) {
		return gateway_limits::complete(state, admitted.admission, unknown_object(&earlier.object_id));
	}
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
			let (_waiting, client_left) = oneshot::channel();
			let started = {
				let context = context.clone();
				spawn_store(async move { start(&state, &context, request, estimate, client_left).await })
			};
			started.await.unwrap_or_else(|error| {
				tracing::error!(%error, "starting a video job panicked");
				error_response(StatusCode::INTERNAL_SERVER_ERROR, translation("gateway.errors.request_conversion"), "server_error", "internal_error")
			})
		}
	};
	run_with_fallback(state, admitted, prompt, payload, handler).await
}

/// The video a request continues. One that is not the key's own is refused; every key shares the provider's API key, so
/// the provider would not.
async fn find_earlier(state: &JobState, context: &GatewayAuthContext, earlier: Option<&Value>) -> Result<Option<ProviderObject>, Box<Response>> {
	let id = match earlier {
		None | Some(Value::Null) => return Ok(None),
		Some(Value::String(id)) => id,
		Some(_) => {
			let message = translation("gateway.errors.video_previous");
			return Err(Box::new(error_response(StatusCode::BAD_REQUEST, message, "invalid_request_error", "invalid_request_body")));
		}
	};
	match ProviderObject::find_for_key(&state.db, context, ObjectKind::Video, id).await {
		Ok(Some(video)) => Ok(Some(video)),
		Ok(None) => Err(Box::new(unknown_object(id))),
		Err(error) => {
			tracing::error!(%error, "failed to look up the video a request continues");
			Err(Box::new(error_response(StatusCode::INTERNAL_SERVER_ERROR, translation("gateway.errors.stored_lookup"), "server_error", "internal_error")))
		}
	}
}

/// Starts the job. `client_left` resolves when the request is dropped, and its budget reservation with it: the job then
/// takes its own hold at once instead of when the provider has answered.
async fn start(state: &Arc<JobState>, context: &SkinContext, request: VideoRequestIR, estimate: TokenEstimate, client_left: oneshot::Receiver<()>) -> Response {
	let provider_name = request.model.provider.name.clone();
	let ids = (metadata_uuid(&request, PROVIDER_ID_METADATA_KEY), metadata_uuid(&request, "oxide_api_key_id"));
	let (mut job, assumed) = match job_of(state, &request, estimate).await {
		Ok(priced) => priced,
		Err(refusal) => return *refusal,
	};
	let (created, held) = created_or_held(context.video(request), job.hold(state), client_left).await;
	let mut created = match created {
		Ok(created) => created,
		Err(error) => {
			let mut response = context.handle_inference_error(&error);
			if may_have_started(&error) {
				response.extensions_mut().insert(MayHaveStarted);
			}
			return response;
		}
	};
	let response = axum::Json(created.raw.clone()).into_response();
	let (Some(provider_id), Some(api_key_id)) = ids else {
		tracing::error!(object_id = %created.id, "a video job names no provider or key");
		return response;
	};
	let object_id = created.id.clone();
	keep_billed_fields(&mut created);
	fill_unnamed(&mut created, &assumed);
	job.created = Some(created);
	let held = match held {
		Some(held) => held,
		None => job.hold(state).await,
	};
	let object = ProviderObject {
		kind: ObjectKind::Video,
		object_id,
		provider_id,
		provider_name,
		job: Some(Json(job)),
		created_at: Utc::now(),
	};
	let _ = object.keep(Arc::clone(state), api_key_id, Some(held), true).await;
	response
}

/// Awaits the job, and the hold as well once the client has left.
pub(crate) async fn created_or_held<T, H>(created: impl Future<Output = T>, hold: impl Future<Output = H>, client_left: oneshot::Receiver<()>) -> (T, Option<H>) {
	let mut created = std::pin::pin!(created);
	tokio::select! {
		created = &mut created => return (created, None),
		_ = client_left => {}
	}
	let held = hold.await;
	(created.await, Some(held))
}

async fn job_of(state: &JobState, request: &VideoRequestIR, estimate: TokenEstimate) -> Result<(ProviderJob, Assumed), Box<Response>> {
	let seconds = estimate.units.video.as_ref().map_or(0, |video| video.seconds);
	let (estimated_cost, listed) = match metadata_uuid(request, "oxide_model_id") {
		Some(model_id) => ModelPricing::video_estimate(&state.db, &model_id, estimate).await.map_err(|error| {
			tracing::error!(%error, "failed to price a video job");
			Box::new(error_response(StatusCode::INTERNAL_SERVER_ERROR, translation("gateway.errors.model_resolve"), "server_error", "internal_error"))
		})?,
		None => (Decimal::ZERO, true),
	};
	let assumed = Assumed {
		seconds,
		cost: estimated_cost.to_f64().filter(|_| !listed),
	};
	let job = ProviderJob {
		model: request.model.model_id.clone(),
		metadata: request.metadata.clone(),
		estimated_cost,
		created: None,
		relayed: false,
	};
	Ok((job, assumed))
}

fn metadata_uuid(request: &VideoRequestIR, key: &str) -> Option<Uuid> {
	request.metadata.get(key).and_then(|value| Uuid::parse_str(value).ok())
}

/// Whether the provider may have started the job although it failed to say so. Only its own refusal says that it has not:
/// Omniference does not tell a connection that was never made from one that broke after the request was sent.
pub(crate) fn may_have_started(error: &InferenceError) -> bool {
	match error {
		InferenceError::Provider { http_status, .. } => matches!(http_status, Some(408 | 500 | 502 | 504 | 520..=524)),
		InferenceError::Upstream(_) | InferenceError::Timeout | InferenceError::Cancelled | InferenceError::Internal(_) => true,
		InferenceError::InvalidRequest(_) | InferenceError::Forbidden { .. } => false,
	}
}

/// What a video is billed by when neither the request, the provider nor the price list says: what was reserved for it.
pub(crate) struct Assumed {
	pub seconds: u32,
	/// Set when the price list has rates, but none for this video.
	pub cost: Option<f64>,
}

pub(crate) fn fill_unnamed(created: &mut VideoJob, assumed: &Assumed) {
	let length = |value: &Value| value.as_f64().or_else(|| value.as_str()?.trim().parse().ok()).is_some_and(|seconds| seconds > 0.0);
	if !["seconds", "duration"].iter().any(|name| created.requested.get(*name).is_some_and(length)) {
		created.requested.insert("seconds".to_owned(), Value::from(assumed.seconds));
	}
	if created.provider_cost.is_none_or(|cost| cost <= 0.0) {
		created.provider_cost = assumed.cost;
	}
}

/// Leaves of the job as started only what its price is read from: the provider may repeat the prompt, which is not stored.
pub(crate) fn keep_billed_fields(created: &mut VideoJob) {
	const BILLED: [&str; 9] = ["id", "status", "usage", "seconds", "duration", "size", "resolution", "generate_audio", "service_tier"];
	if let Some(job) = created.raw.as_object_mut() {
		job.retain(|name, _| BILLED.contains(&name.as_str()));
	}
}
