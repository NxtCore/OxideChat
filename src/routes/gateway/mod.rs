use crate::ai;
use crate::i18n::I18n;
use crate::types::guard::{GUARD_HEADER, GuardEvent};

const GUARD_BLOCKED: &str = "blocked";
use crate::utils::gateway_limits::{self, limit_error_response};
use crate::types::{
	API_KEY_ID_HEADER, BUDGET_RESERVATION_METADATA_KEY, GatewayAdmission, GatewayAuthContext, GatewayEstimate, GatewayInference, GatewayLimitError, GatewayProviderModel, GatewayModelAccessError, GatewayRequestScope, GatewayRoute,
	GatewayRun, INFERENCE_READ_SCOPE, PRESET_METADATA_KEY, INFERENCE_WRITE_SCOPE, JobState, PUBLIC_MODEL_METADATA_KEY, REQUEST_ID_METADATA_KEY, RESERVATION_METADATA_KEY, RequestLog, RequestLogContext,
	RequestLogErrorCategory, RequestLogFailure, RequestLogOwner, RequestLogTrace, STARTED_AT_METADATA_KEY, STREAMING_METADATA_KEY, TEAM_ID_HEADER,
};
use axum::extract::{Extension, Request, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use omniference::server::SkinAwareJson;
use omniference::skins::{OpenAIChatSkin, OpenAIErrorHandler, OpenAIResponsesSkin, SkinContext, SkinErrorHandler, SkinRequestMetadata, openai_error_response};
use omniference::types::MODEL_TYPES;
use omniference::types::providers::OpenAIModelsResponse;
use omniference::types::providers::openai::{OpenAIChatRequest, OpenAIResponsesRequestPayload};
use std::collections::BTreeMap;
use std::future::Future;
use std::sync::Arc;
use uuid::Uuid;

async fn authenticate_owned(state: &JobState, headers: &HeaderMap, scope: &str) -> Result<GatewayAuthContext, Box<(Response, Option<RequestLogOwner>)>> {
	let Some(value) = headers.get(header::AUTHORIZATION).and_then(|value| value.to_str().ok()) else {
		return Err(Box::new((
			error_response(
				StatusCode::UNAUTHORIZED,
				translation("gateway.errors.auth_missing"),
				"authentication_error",
				"invalid_api_key",
			),
			None,
		)));
	};
	let Some((scheme, token)) = value.split_once(' ') else {
		return Err(Box::new((invalid_bearer_response(), None)));
	};
	if !scheme.eq_ignore_ascii_case("bearer") || token.is_empty() {
		return Err(Box::new((invalid_bearer_response(), None)));
	}
	let context = crate::types::GatewayCredential::authenticate_with_owner(&state.db, token)
		.await
		.map_err(|failure| {
			let response = match failure.error {
				crate::types::GatewayAuthError::Invalid => error_response(
					StatusCode::UNAUTHORIZED,
					translation("gateway.errors.api_key_incorrect"),
					"authentication_error",
					"invalid_api_key",
				),
				crate::types::GatewayAuthError::Unavailable => error_response(
					StatusCode::INTERNAL_SERVER_ERROR,
					translation("gateway.errors.auth_unavailable"),
					"server_error",
					"gateway_auth_unavailable",
				),
			};
			(response, failure.owner)
		})?;
	if !context.allows(scope) {
		let response = error_response(
			StatusCode::FORBIDDEN,
			translation("gateway.errors.insufficient_scope"),
			"permission_error",
			"insufficient_scope",
		);
		return Err(Box::new((response, Some(context.owner()))));
	}
	Ok(context)
}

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
pub async fn run_skin<B, F, Fut>(inference: GatewayInference, run: GatewayRun<'_>, body: B, handler: F) -> Response
where
	F: FnOnce(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, B) -> Fut,
	Fut: Future<Output = Response>,
{
	let metadata = request_metadata(&run, &inference);
	let skin_context = SkinContext::with_service(ai::get().service().clone());
	let mut response = handler(State(skin_context), Some(Extension(metadata)), body).await;
	let guard_action = guard_action(&run.scope, response.status()).await;
	if let Some(action) = guard_action {
		response.headers_mut().insert(GUARD_HEADER, HeaderValue::from_static(action));
	}
	let blocked = guard_action == Some(GUARD_BLOCKED);
	log_upstream_failure(&run.scope, &inference, response.status(), blocked).await;
	inference.finish(response, &run.scope)
}

/// What a guard rule did to the request, from the events it records before acting: `blocked` for a refusal (also a
/// reroute whose model could not take it), `rerouted` for an answer from another model.
async fn guard_action(scope: &GatewayRequestScope<'_>, status: StatusCode) -> Option<&'static str> {
	let (actions, value): (&[&str], _) = match status {
		StatusCode::FORBIDDEN => (&["block", "reroute"], GUARD_BLOCKED),
		status if status.is_success() => (&["reroute"], "rerouted"),
		_ => return None,
	};
	match GuardEvent::enforced(scope.db, &scope.log.request_id, actions).await {
		Ok(true) => Some(value),
		Ok(false) => None,
		Err(error) => {
			tracing::error!(%error, "failed to look up guard events");
			None
		}
	}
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

/// Records every failed upstream response, including passed-through client errors and guard blocks, as a request log row.
async fn log_upstream_failure(scope: &GatewayRequestScope<'_>, inference: &GatewayInference, status: StatusCode, blocked: bool) {
	if !status.is_client_error() && !status.is_server_error() {
		return;
	}
	let context = scope.context;
	if !blocked {
		tracing::error!(status = status.as_u16(), key_id = %context.key_id, team_id = %context.team_id, usage_type = scope.usage_type, "gateway inference request failed upstream");
	}
	let failure = RequestLogFailure {
		category: if blocked { RequestLogErrorCategory::Guard } else { RequestLogErrorCategory::Upstream },
		status_code: Some(i32::from(status.as_u16())),
	};
	RequestLog::log_failure(scope.db, &scope.inference_trace(inference), failure).await;
}

/// Answers a model, budget or policy storage refusal and logs it for the key's owner.
pub async fn reject_model_access(scope: &GatewayRequestScope<'_>, inference: Option<&GatewayInference>, error: GatewayModelAccessError, requested_id: &str) -> Response {
	let category = match &error {
		GatewayModelAccessError::NotFound => RequestLogErrorCategory::ModelAccess,
		GatewayModelAccessError::BudgetExceeded | GatewayModelAccessError::BudgetUnavailable => RequestLogErrorCategory::Budget,
		GatewayModelAccessError::Database(_) => RequestLogErrorCategory::Internal,
	};
	let response = model_access_error_response(error, requested_id);
	let trace = inference.map_or_else(|| scope.trace(requested_id, None, None), |inference| scope.inference_trace(inference));
	let failure = RequestLogFailure {
		category,
		status_code: Some(i32::from(response.status().as_u16())),
	};
	RequestLog::log_failure(scope.db, &trace, failure).await;
	response
}

/// Answers a limiter refusal and logs it for the key's owner.
pub async fn reject_limited(scope: &GatewayRequestScope<'_>, inference: &GatewayInference, error: GatewayLimitError) -> Response {
	let category = match &error {
		GatewayLimitError::Rejected { .. } | GatewayLimitError::Overloaded => RequestLogErrorCategory::RateLimit,
		GatewayLimitError::Unavailable | GatewayLimitError::Misconfigured => RequestLogErrorCategory::Internal,
	};
	let response = limit_error_response(error);
	let failure = RequestLogFailure {
		category,
		status_code: Some(i32::from(response.status().as_u16())),
	};
	RequestLog::log_failure(scope.db, &scope.inference_trace(inference), failure).await;
	response
}

/// A resolved, budgeted and admitted inference request, ready to run.
pub struct AdmittedInference<'a> {
	pub inference: GatewayInference,
	pub run: GatewayRun<'a>,
	pub admission: GatewayAdmission,
}

/// Resolves the model, reserves budget and passes the rate limiter, in that order.
///
/// Presets are chat models, so only routes that accept them resolve one.
/// `estimate` receives the resolved model and returns the request's token bounds.
/// Every refusal is logged and returned as the response to send.
pub async fn admit_inference<'a>(
	state: &JobState,
	scope: GatewayRequestScope<'a>,
	route: GatewayRoute,
	requested: &str,
	estimate: impl FnOnce(&mut GatewayInference) -> GatewayEstimate,
) -> Result<AdmittedInference<'a>, Box<Response>> {
	let mut inference = match GatewayProviderModel::resolve_inference(scope.db, scope.context, requested).await {
		Ok(inference) => inference,
		Err(error) => return Err(Box::new(reject_model_access(&scope, None, error, requested).await)),
	};
	if inference.preset.is_some() && !route.accepts_presets() {
		return Err(Box::new(reject_model_access(&scope, None, GatewayModelAccessError::NotFound, requested).await));
	}
	let estimate = estimate(&mut inference);
	if let Err(error) = GatewayProviderModel::reserve_budget(scope.db, &state.budget_ledger, scope.context, &mut inference, estimate.tokens()).await {
		return Err(Box::new(reject_model_access(&scope, Some(&inference), error, requested).await));
	}
	let admission = match gateway_limits::admit(state, scope.context, route, estimate.limiter_tokens()).await {
		Ok(admission) => admission,
		Err(error) => return Err(Box::new(reject_limited(&scope, &inference, error).await)),
	};
	let run = GatewayRun {
		scope,
		reservation_id: admission.reservation.id,
	};
	Ok(AdmittedInference { inference, run, admission })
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

/// Rate limits authentication attempts before any Argon2 verification runs.
///
/// Every request counts against its client IP. A bearer-token key prefix is refused only after
/// too many failed authentications, so guessing a key's secret is slowed down while requests
/// with the right secret are not capped here.
async fn pre_auth_rate_limited(ip: String, prefix: Option<&str>) -> Option<Response> {
	let limiter = crate::utils::rate_limit::global();
	let window = crate::utils::rate_limit::RATE_LIMIT_WINDOW;
	let ip_allowed = limiter.allow(&format!("gateway:ip:{ip}"), crate::utils::rate_limit::gateway_ip_limit(), window).await;
	let key_allowed = match prefix {
		Some(prefix) => limiter.has_room(&format!("gateway:key:{prefix}"), crate::utils::rate_limit::gateway_key_limit(), window).await,
		None => true,
	};
	if ip_allowed && key_allowed {
		return None;
	}
	let mut response = error_response(
		StatusCode::TOO_MANY_REQUESTS,
		translation("gateway.errors.rate_limited"),
		"rate_limit_error",
		"rate_limit_exceeded",
	);
	if let Ok(value) = HeaderValue::from_str(&window.as_secs().to_string()) {
		response.headers_mut().insert(header::RETRY_AFTER, value);
	}
	Some(response)
}

/// Counts a failed authentication against the key prefix it named.
async fn record_failed_authentication(prefix: Option<&str>) {
	if let Some(prefix) = prefix {
		let limiter = crate::utils::rate_limit::global();
		let _ = limiter
			.allow(&format!("gateway:key:{prefix}"), crate::utils::rate_limit::gateway_key_limit(), crate::utils::rate_limit::RATE_LIMIT_WINDOW)
			.await;
	}
}

/// Extracts the `oxc_<key-id>` prefix of a bearer token, used as a rate-limit key.
#[must_use]
pub(crate) fn bearer_token_prefix(request: &Request) -> Option<String> {
	let value = request.headers().get(header::AUTHORIZATION)?.to_str().ok()?;
	let (_, token) = value.split_once(' ')?;
	let remainder = token.strip_prefix("oxc_")?;
	let key_id = remainder.split('_').next()?;
	(!key_id.is_empty()).then(|| format!("oxc_{key_id}"))
}

async fn log_auth_rejection(state: &JobState, (log, route): (RequestLogContext, GatewayRoute), owner: RequestLogOwner, status: StatusCode) {
	let trace = RequestLogTrace {
		context: log,
		owner,
		request_type: route.usage_type,
		public_model_id: "",
		model_id: None,
		provider: None,
		streaming: false,
		preset_id: None,
		gateway_model_id: None,
	};
	let failure = RequestLogFailure {
		category: RequestLogErrorCategory::Auth,
		status_code: Some(i32::from(status.as_u16())),
	};
	RequestLog::log_failure(&state.db, &trace, failure).await;
}

/// Axum middleware assigning a unique request identifier response header and log context.
pub async fn add_request_id(mut request: Request, next: Next) -> Response {
	let context = RequestLogContext::start();
	request.extensions_mut().insert(context);
	let response = next.run(request).await;
	add_request_id_header(response, context.request_id)
}

/// Builds an OpenAI-compatible JSON error response.
#[must_use]
pub fn error_response(status: StatusCode, message: impl Into<String>, kind: impl Into<String>, code: impl Into<String>) -> Response {
	(status, axum::Json(openai_error_response(message, kind, code))).into_response()
}

/// Converts model-policy failures into OpenAI-compatible responses.
#[must_use]
pub fn model_access_error_response(error: GatewayModelAccessError, requested_id: &str) -> Response {
	match error {
		GatewayModelAccessError::NotFound => OpenAIErrorHandler.handle_model_not_found(requested_id),
		GatewayModelAccessError::BudgetExceeded => error_response(
			StatusCode::TOO_MANY_REQUESTS,
			translation("gateway.errors.budget_exceeded"),
			"insufficient_quota",
			"budget_exceeded",
		),
		GatewayModelAccessError::BudgetUnavailable => error_response(
			StatusCode::SERVICE_UNAVAILABLE,
			translation("gateway.errors.budget_unavailable"),
			"server_error",
			"gateway_budget_unavailable",
		),
		GatewayModelAccessError::Database(error) => {
			tracing::error!(%error, model_id = requested_id, "failed to evaluate gateway model and budget policy");
			error_response(
				StatusCode::INTERNAL_SERVER_ERROR,
				translation("gateway.errors.model_resolve"),
				"server_error",
				"internal_error",
			)
		}
	}
}

/// Returns a translation using the configured server language.
#[must_use]
pub fn translation(key: &str) -> String {
	I18n::get().translate(key, &None)
}

fn invalid_bearer_response() -> Response {
	error_response(
		StatusCode::UNAUTHORIZED,
		translation("gateway.errors.auth_invalid"),
		"authentication_error",
		"invalid_api_key",
	)
}

fn request_metadata(run: &GatewayRun<'_>, inference: &GatewayInference) -> SkinRequestMetadata {
	let scope = &run.scope;
	let mut metadata = BTreeMap::new();
	metadata.insert(RESERVATION_METADATA_KEY.to_string(), run.reservation_id.to_string());
	if let Some(budget_id) = inference.budget_reservation_id() {
		metadata.insert(BUDGET_RESERVATION_METADATA_KEY.to_string(), budget_id.to_string());
	}
	if let Some(user_id) = scope.context.user_id {
		metadata.insert("oxide_user_id".to_string(), user_id.to_string());
	}
	metadata.insert("oxide_api_key_id".to_string(), scope.context.key_id.to_string());
	metadata.insert("oxide_model_id".to_string(), inference.model_id.to_string());
	metadata.insert(PUBLIC_MODEL_METADATA_KEY.to_string(), inference.public_model_id.clone());
	if let Some(preset) = &inference.preset {
		metadata.insert(PRESET_METADATA_KEY.to_string(), preset.id.to_string());
	}
	if let Some(gateway_model_id) = inference.gateway_model_id {
		metadata.insert(crate::types::GATEWAY_MODEL_METADATA_KEY.to_string(), gateway_model_id.to_string());
	}
	metadata.insert("oxide_team_id".to_string(), scope.context.team_id.to_string());
	metadata.insert("oxide_request_type".to_string(), scope.usage_type.to_string());
	metadata.insert(REQUEST_ID_METADATA_KEY.to_string(), scope.log.request_id.to_string());
	metadata.insert(STREAMING_METADATA_KEY.to_string(), scope.streaming.to_string());
	metadata.insert(STARTED_AT_METADATA_KEY.to_string(), scope.log.started_at.timestamp_millis().to_string());
	SkinRequestMetadata(metadata)
}

#[must_use]
fn add_request_id_header(mut response: Response, request_id: Uuid) -> Response {
	let (name, value) = omniference::skins::openai_request_id_header(&request_id.to_string());
	if let Ok(value) = HeaderValue::from_str(&value) {
		response.headers_mut().insert(name, value);
	}
	response
}

#[must_use]
fn gateway_context_headers(context: &GatewayAuthContext) -> HeaderMap {
	let mut headers = HeaderMap::with_capacity(2);
	if let Ok(value) = HeaderValue::from_str(&context.key_id.to_string()) {
		headers.insert(API_KEY_ID_HEADER, value);
	}
	if let Ok(value) = HeaderValue::from_str(&context.team_id.to_string()) {
		headers.insert(TEAM_ID_HEADER, value);
	}
	headers
}
