use crate::ai;
use crate::types::guard::{GUARD_HEADER, with_guard_action};
use crate::types::{
	GUARD_BLOCKED, GatewayAuthContext, GatewayInference, GatewayProviderModel, GatewayRoute, GatewayRun, INFERENCE_READ_SCOPE, INFERENCE_WRITE_SCOPE, JobState,
	RequestLog, RequestLogContext, RequestLogErrorCategory, RequestLogFailure, add_request_id_header, authenticate_owned, bearer_token_prefix, error_response,
	gateway_context_headers, log_auth_rejection, log_upstream_failure, pre_auth_rate_limited, record_failed_authentication, request_metadata, translation,
	ServedTarget, with_served_target,
};
use axum::extract::{Extension, Request, State};
use axum::http::{HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use omniference::server::SkinAwareJson;
use omniference::skins::{OpenAIChatSkin, OpenAIResponsesSkin, SkinContext, SkinRequestMetadata};
use omniference::types::MODEL_TYPES;
use omniference::types::providers::OpenAIModelsResponse;
use omniference::types::providers::openai::{OpenAIChatRequest, OpenAIResponsesRequestPayload};
use std::future::Future;
use std::sync::Arc;

pub mod anthropic;
pub mod media;

/// Lists the models visible to an authorized gateway API key, only those of `model_type` when set.
pub async fn run_models(state: &JobState, context: &GatewayAuthContext, model_type: Option<&str>) -> Response {
	if model_type.is_some_and(|model_type| !MODEL_TYPES.contains(&model_type)) {
		return error_response(StatusCode::BAD_REQUEST, translation("gateway.errors.invalid_type"), "invalid_request_error", "invalid_type");
	}
	match GatewayProviderModel::list_for_context(&state.db, context).await {
		Ok(mut models) => {
			if let Some(model_type) = model_type {
				models.retain(|model| model.model_type.as_deref() == Some(model_type));
			}
			axum::Json(OpenAIModelsResponse {
				object: Some("list".to_string()),
				data: models,
			})
			.into_response()
		}
		Err(error) => {
			tracing::error!(%error, "failed to list gateway models");
			error_response(
				StatusCode::INTERNAL_SERVER_ERROR,
				translation("gateway.errors.list_models"),
				"server_error",
				"internal_error",
			)
		}
	}
}

/// Runs an authorized `OpenAI` chat request.
pub async fn run_chat(request: OpenAIChatRequest, inference: GatewayInference, run: GatewayRun<'_>) -> Response {
	run_skin(inference, run, SkinAwareJson(request), OpenAIChatSkin::handle_chat).await
}

/// Runs an authorized request through an Omniference skin handler with the request's `oxide_*`
/// metadata, logs an upstream failure and ties the budget reservation to the response body.
pub async fn run_skin<B, F, Fut>(mut inference: GatewayInference, run: GatewayRun<'_>, body: B, handler: F) -> Response
where
	F: FnOnce(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, B) -> Fut,
	Fut: Future<Output = Response>,
{
	let ((response, served), enforced) = with_guard_action(send_skin(&inference, &run, body, handler)).await;
	if let Some(served) = served {
		inference.serve_from(served);
	}
	finish_skin(inference, &run, response, enforced).await
}

/// Sends one attempt through a skin handler; returns its answer and the target that served it, when the fallback
/// middleware moved it to another one.
pub(crate) async fn send_skin<B, F, Fut>(inference: &GatewayInference, run: &GatewayRun<'_>, body: B, handler: F) -> (Response, Option<ServedTarget>)
where
	F: FnOnce(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, B) -> Fut,
	Fut: Future<Output = Response>,
{
	let metadata = request_metadata(run, inference);
	let skin_context = SkinContext::with_service(ai::get().service().clone());
	with_served_target(handler(State(skin_context), Some(Extension(metadata)), body)).await
}

/// Marks a guard's answer, logs an upstream failure and ties the budget reservation to the response body.
pub(crate) async fn finish_skin(inference: GatewayInference, run: &GatewayRun<'_>, mut response: Response, enforced: Option<&'static str>) -> Response {
	let status = response.status();
	let guard_action = match (status, enforced) {
		(StatusCode::FORBIDDEN, Some(GUARD_BLOCKED)) => Some(GUARD_BLOCKED),
		(s, Some("rerouted")) if s.is_success() => Some("rerouted"),
		_ => None,
	};
	if let Some(action) = guard_action {
		response.headers_mut().insert(GUARD_HEADER, HeaderValue::from_static(action));
	}
	let blocked = guard_action == Some(GUARD_BLOCKED);
	log_upstream_failure(&run.scope, &inference, status, blocked).await;
	inference.finish(response, &run.scope)
}

/// Runs an authorized `OpenAI` responses request.
pub async fn run_responses(request: OpenAIResponsesRequestPayload, inference: GatewayInference, run: GatewayRun<'_>) -> Response {
	let raw_request = match serde_json::to_value(request) {
		Ok(raw_request) => raw_request,
		Err(error) => {
			tracing::error!(%error, "failed to convert OpenAI responses request");
			let response = error_response(
				StatusCode::INTERNAL_SERVER_ERROR,
				translation("gateway.errors.request_conversion"),
				"server_error",
				"internal_error",
			);
			let failure = RequestLogFailure {
				category: RequestLogErrorCategory::Internal,
				status_code: Some(i32::from(response.status().as_u16())),
			};
			RequestLog::log_failure(run.scope.db, &run.scope.inference_trace(&inference), failure).await;
			return response;
		}
	};
	run_skin(inference, run, SkinAwareJson(raw_request), OpenAIResponsesSkin::handle_responses).await
}

/// Axum middleware requiring gateway model-read permission.
pub async fn authenticate_read(State(state): State<Arc<JobState>>, request: Request, next: Next) -> Response {
	authenticate_request(&state, request, next, INFERENCE_READ_SCOPE).await
}

/// Axum middleware requiring gateway inference-write permission.
pub async fn authenticate_write(State(state): State<Arc<JobState>>, request: Request, next: Next) -> Response {
	authenticate_request(&state, request, next, INFERENCE_WRITE_SCOPE).await
}

async fn authenticate_request(state: &JobState, mut request: Request, next: Next, scope: &str) -> Response {
	let ip = crate::middleware::client_ip(&request);
	let prefix = bearer_token_prefix(&request);
	if let Some(response) = pre_auth_rate_limited(ip, prefix.as_deref()).await {
		return response;
	}
	let context = match authenticate_owned(state, request.headers(), scope).await {
		Ok(context) => context,
		Err(rejection) => {
			let (response, owner) = *rejection;
			if response.status() == StatusCode::UNAUTHORIZED {
				record_failed_authentication(prefix.as_deref()).await;
			}
			let log = request.extensions().get::<RequestLogContext>().copied();
			if let (Some(owner), Some(log)) = (owner.filter(|_| scope == INFERENCE_WRITE_SCOPE), log) {
				let route = GatewayRoute::for_path(request.uri().path());
				log_auth_rejection(state, (log, route), owner, response.status()).await;
			}
			return response;
		}
	};
	let headers = gateway_context_headers(&context);
	request.extensions_mut().insert(context);
	let mut response = next.run(request).await;
	response.headers_mut().extend(headers);
	response
}

/// Axum middleware assigning a unique request identifier response header and log context.
pub async fn add_request_id(mut request: Request, next: Next) -> Response {
	let context = RequestLogContext {
		session: crate::types::session_hash(request.headers()),
		..RequestLogContext::start()
	};
	request.extensions_mut().insert(context);
	let response = next.run(request).await;
	add_request_id_header(response, context.request_id)
}
