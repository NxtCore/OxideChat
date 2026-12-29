use crate::i18n::I18n;
use crate::types::{
	API_KEY_ID_HEADER, BUDGET_RESERVATION_METADATA_KEY, GatewayAdmission, GatewayAuthContext, GatewayAuthError, GatewayCredential, GatewayEstimate, GatewayInference,
	GatewayLimitError, GatewayModelAccessError, GatewayProviderModel, GatewayRequestScope, GatewayRoute, GatewayRun, JobState, PRESET_METADATA_KEY,
	PROVIDER_ID_METADATA_KEY, PROVIDER_KIND_METADATA_KEY, PUBLIC_MODEL_METADATA_KEY, REQUEST_ID_METADATA_KEY, RESERVATION_METADATA_KEY, RequestLog, RequestLogContext,
	RequestLogErrorCategory, RequestLogFailure, RequestLogOwner, RequestLogTrace, STARTED_AT_METADATA_KEY, STREAMING_METADATA_KEY, BACKGROUND_METADATA_KEY, TEAM_ID_HEADER,
};
use crate::utils::gateway_limits::{self, limit_error_response};
use axum::extract::Request;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use omniference::skins::{OpenAIErrorHandler, SkinErrorHandler, SkinRequestMetadata, openai_error_response};
use std::collections::BTreeMap;
use uuid::Uuid;

/// Value of the guard header for a request a guard rule refused.
pub(crate) const GUARD_BLOCKED: &str = "blocked";

pub(crate) async fn authenticate_owned(state: &JobState, headers: &HeaderMap, scope: &str) -> Result<GatewayAuthContext, Box<(Response, Option<RequestLogOwner>)>> {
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
	let context = GatewayCredential::authenticate_with_owner_cached(&state.db, &state.gateway_cache, token)
		.await
		.map_err(|failure| {
			let response = match failure.error {
				GatewayAuthError::Invalid => error_response(
					StatusCode::UNAUTHORIZED,
					translation("gateway.errors.api_key_incorrect"),
					"authentication_error",
					"invalid_api_key",
				),
				GatewayAuthError::Unavailable => error_response(
					StatusCode::INTERNAL_SERVER_ERROR,
					translation("gateway.errors.auth_unavailable"),
					"server_error",
					"gateway_auth_unavailable",
				),
			};
			(response, failure.owner)
		})?;
	require_scope(context, scope)
}

fn require_scope(context: GatewayAuthContext, scope: &str) -> Result<GatewayAuthContext, Box<(Response, Option<RequestLogOwner>)>> {
	if context.allows(scope) {
		return Ok(context);
	}
	let response = error_response(
		StatusCode::FORBIDDEN,
		translation("gateway.errors.insufficient_scope"),
		"permission_error",
		"insufficient_scope",
	);
	Err(Box::new((response, Some(context.owner()))))
}

/// Validates that `key_id` is an active `inference:write` key owned by the authenticated session user.
pub(crate) async fn authenticate_playground_owned(
	state: &JobState,
	user_id: &Uuid,
	key_id: &Uuid,
) -> Result<GatewayAuthContext, Box<(Response, Option<RequestLogOwner>)>> {
	let context = GatewayCredential::authenticate_for_user_cached(&state.db, &state.gateway_cache, user_id, key_id)
		.await
		.map_err(|failure| {
			let owner = failure.owner;
			let response = match (failure.error, owner.is_some()) {
				(GatewayAuthError::Invalid, true) => error_response(
					StatusCode::FORBIDDEN,
					translation("gateway.errors.key_unusable"),
					"permission_error",
					"api_key_unusable",
				),
				(GatewayAuthError::Invalid, false) => error_response(
					StatusCode::FORBIDDEN,
					translation("gateway.errors.api_key_incorrect"),
					"permission_error",
					"invalid_api_key",
				),
				(GatewayAuthError::Unavailable, _) => error_response(
					StatusCode::INTERNAL_SERVER_ERROR,
					translation("gateway.errors.auth_unavailable"),
					"server_error",
					"gateway_auth_unavailable",
				),
			};
			(response, owner)
		})?;
	require_scope(context, crate::types::INFERENCE_WRITE_SCOPE)
}

/// Records every failed upstream response, including passed-through client errors and guard blocks, as a request log row.
pub(crate) async fn log_upstream_failure(scope: &GatewayRequestScope<'_>, inference: &GatewayInference, status: StatusCode, blocked: bool) {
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
		GatewayModelAccessError::NotFound | GatewayModelAccessError::Unserved | GatewayModelAccessError::Elsewhere => RequestLogErrorCategory::ModelAccess,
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

/// The requested model, of a gateway model only the targets at the provider that keeps what the request continues.
async fn resolve_target(state: &JobState, scope: &GatewayRequestScope<'_>, requested: &str, pin_key: Option<&crate::types::conversation::MessageHash>) -> Result<GatewayInference, GatewayModelAccessError> {
	let mut inference = GatewayProviderModel::resolve_inference_with_pin_cached(scope.db, &state.gateway_cache, scope.context, requested, pin_key).await?;
	if let Some(provider) = scope.responses.keeper {
		GatewayProviderModel::keep_to_provider(scope.db, scope.context, &mut inference, provider).await?;
	}
	Ok(inference)
}

/// Resolves the model, reserves budget and passes the rate limiter, in that order.
///
/// Presets are chat models, so only routes that accept them resolve one.
/// `estimate` receives the resolved model and returns the request's token bounds; a gateway model request moves on
/// to its next target while the engine cannot resolve the current one or its budget refuses, and is estimated again
/// for each target it reserves on.
/// Every refusal is logged and returned as the response to send.
pub async fn admit_inference<'a>(
	state: &JobState,
	scope: GatewayRequestScope<'a>,
	route: GatewayRoute,
	requested: &str,
	mut estimate: impl FnMut(&mut GatewayInference) -> GatewayEstimate,
) -> Result<AdmittedInference<'a>, Box<Response>> {
	let pin_key = scope.log.cache_key.or(scope.log.session);
	let mut inference = match resolve_target(state, &scope, requested, pin_key.as_ref()).await {
		Ok(inference) => inference,
		Err(error) => return Err(Box::new(reject_model_access(&scope, None, error, requested).await)),
	};
	if inference.preset.is_some() && !route.accepts_presets() {
		return Err(Box::new(reject_model_access(&scope, None, GatewayModelAccessError::NotFound, requested).await));
	}
	let mut refused = None;
	let estimate = loop {
		if inference.gateway.is_some() && !crate::types::serves_route(&inference, route.usage_type).await {
			refused = refused.or(Some(GatewayModelAccessError::Unserved));
		} else if inference.gateway.is_none() || crate::ai::knows_model(&inference.engine_model_id).await {
			let estimate = estimate(&mut inference);
			match GatewayProviderModel::reserve_budget_cached(state, scope.context, &mut inference, estimate.tokens()).await {
				Ok(()) => break estimate,
				Err(GatewayModelAccessError::BudgetExceeded) if inference.gateway.is_some() => refused = Some(GatewayModelAccessError::BudgetExceeded),
				Err(error) => return Err(Box::new(reject_model_access(&scope, Some(&inference), error, requested).await)),
			}
		}
		let error = match GatewayProviderModel::next_gateway_target(scope.db, scope.context, &mut inference).await {
			Ok(true) => continue,
			Ok(false) => refused.take().unwrap_or(GatewayModelAccessError::NotFound),
			Err(error) => GatewayModelAccessError::Database(error),
		};
		return Err(Box::new(reject_model_access(&scope, Some(&inference), error, requested).await));
	};
	inference.estimate = estimate.tokens();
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

/// Rate limits authentication attempts before any Argon2 verification runs.
///
/// Every request counts against its client IP. A bearer-token key prefix is refused only after
/// too many failed authentications, so guessing a key's secret is slowed down while requests
/// with the right secret are not capped here.
pub(crate) async fn pre_auth_rate_limited(ip: String, prefix: Option<&str>) -> Option<Response> {
	let limiter = crate::utils::rate_limit::global();
	let window = crate::utils::rate_limit::RATE_LIMIT_WINDOW;
	let ip_limit = crate::utils::rate_limit::gateway_ip_limit();
	let key_limit = crate::utils::rate_limit::gateway_key_limit();
	let key = prefix.map(|prefix| (prefix, key_limit));
	if limiter.check_gateway((&ip, ip_limit), key, window).await {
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
pub(crate) async fn record_failed_authentication(prefix: Option<&str>) {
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

pub(crate) async fn log_auth_rejection(state: &JobState, (log, route): (RequestLogContext, GatewayRoute), owner: RequestLogOwner, status: StatusCode) {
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
		GatewayModelAccessError::Elsewhere => error_response(
			StatusCode::BAD_REQUEST,
			translation("gateway.errors.stored_elsewhere"),
			"invalid_request_error",
			"object_at_other_provider",
		),
		GatewayModelAccessError::Unserved => error_response(
			StatusCode::SERVICE_UNAVAILABLE,
			translation("gateway.errors.gateway_model_unavailable"),
			"server_error",
			"gateway_model_unavailable",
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

pub(crate) fn invalid_bearer_response() -> Response {
	error_response(
		StatusCode::UNAUTHORIZED,
		translation("gateway.errors.auth_invalid"),
		"authentication_error",
		"invalid_api_key",
	)
}

pub(crate) fn request_metadata(run: &GatewayRun<'_>, inference: &GatewayInference) -> SkinRequestMetadata {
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
	metadata.insert(PROVIDER_ID_METADATA_KEY.to_string(), inference.provider_id.to_string());
	metadata.insert(PROVIDER_KIND_METADATA_KEY.to_string(), provider_kind_str(&inference.provider_kind).to_string());
	metadata.insert(PUBLIC_MODEL_METADATA_KEY.to_string(), inference.public_model_id.clone());
	if let Some(preset) = &inference.preset {
		metadata.insert(PRESET_METADATA_KEY.to_string(), preset.id.to_string());
	}
	if let Some(gateway) = &inference.gateway {
		metadata.extend(gateway_metadata(gateway, inference, scope.log.session));
	}
	metadata.insert("oxide_team_id".to_string(), scope.context.team_id.to_string());
	metadata.insert("oxide_request_type".to_string(), scope.usage_type.to_string());
	metadata.insert(REQUEST_ID_METADATA_KEY.to_string(), scope.log.request_id.to_string());
	if scope.responses.background {
		metadata.insert(BACKGROUND_METADATA_KEY.to_string(), "true".to_string());
	}
	metadata.insert(STREAMING_METADATA_KEY.to_string(), scope.streaming.to_string());
	metadata.insert(STARTED_AT_METADATA_KEY.to_string(), scope.log.started_at.timestamp_millis().to_string());
	SkinRequestMetadata(metadata)
}

#[must_use]
pub(crate) fn add_request_id_header(mut response: Response, request_id: Uuid) -> Response {
	let (name, value) = omniference::skins::openai_request_id_header(&request_id.to_string());
	if let Ok(value) = HeaderValue::from_str(&value) {
		response.headers_mut().insert(name, value);
	}
	response
}

#[must_use]
pub(crate) fn gateway_context_headers(context: &GatewayAuthContext) -> HeaderMap {
	let mut headers = HeaderMap::with_capacity(2);
	if let Ok(value) = HeaderValue::from_str(&context.key_id.to_string()) {
		headers.insert(API_KEY_ID_HEADER, value);
	}
	if let Ok(value) = HeaderValue::from_str(&context.team_id.to_string()) {
		headers.insert(TEAM_ID_HEADER, value);
	}
	headers
}

fn provider_kind_str(kind: &crate::types::providers::ProviderKind) -> &'static str {
	use crate::types::providers::ProviderKind;
	match kind {
		ProviderKind::Openai => "OPENAI",
		ProviderKind::OpenaiCompat => "OPENAI_COMPAT",
		ProviderKind::Openrouter => "OPENROUTER",
		ProviderKind::Anthropic => "ANTHROPIC",
		ProviderKind::Google => "GOOGLE",
		ProviderKind::Custom => "CUSTOM",
		ProviderKind::Cortecs => "CORTECS",
		ProviderKind::Mistral => "MISTRAL",
		ProviderKind::Bedrock => "BEDROCK",
	}
}

/// What [`crate::types::GatewayFallbackMiddleware`] reads to try a gateway model's other targets.
fn gateway_metadata(gateway: &crate::types::GatewayModelChoice, inference: &GatewayInference, session: Option<[u8; 32]>) -> Vec<(String, String)> {
	let plan = crate::types::GatewayPlan {
		choice: gateway.clone(),
		estimate: (inference.estimate.input, inference.estimate.output),
		service_tier: inference.estimate.service_tier.clone(),
	};
	let mut metadata = vec![
		(crate::types::GATEWAY_MODEL_METADATA_KEY.to_string(), gateway.id.to_string()),
		(crate::types::GATEWAY_PLAN_METADATA_KEY.to_string(), plan.encode()),
	];
	if let Some(session) = session {
		metadata.push((
			crate::types::GATEWAY_SESSION_METADATA_KEY.to_string(),
			session.iter().map(|byte| format!("{byte:02x}")).collect(),
		));
	}
	metadata
}
