//! Token counting: no inference, so it reserves no budget and is not logged, but the prompt reaches the
//! provider and is therefore checked by the guard rules like the request it stands for.

use super::send_skin;
use crate::ai;
use crate::types::conversation::MessageHash;
use crate::types::gateway_models::pin_key;
use crate::types::guard::GUARD_HEADER;
use crate::types::provider_routing::refuse_restricted_upstream;
use crate::types::{
	GUARD_BLOCKED, GatewayAuthContext, GatewayInference, GatewayModelAccessError, GatewayProviderModel, GatewayRequestScope, ResponsesScope, GatewayRoute, GatewayRun, JobState,
	RequestLogContext, cache_key_hash, error_response, model_access_error_response, request_metadata, translation,
};
use crate::utils::gateway_limits;
use axum::extract::{Extension, State};
use axum::http::{HeaderValue, StatusCode};
use axum::response::Response;
use omniference::adapters::InferenceError;
use omniference::server::SkinAwareJson;
use omniference::skins::{OpenAIErrorHandler, SkinContext, SkinErrorHandler, SkinRequestMetadata};
use omniference::types::{ChatRequestIR, Message, ModelRef};
use serde_json::{Map, Value};
use std::future::Future;
use uuid::Uuid;

/// The chat request a body stands for, which the guard and the pin read; `None` when it cannot be read.
type ReadRequest = fn(Value, ModelRef) -> Option<ChatRequestIR>;

/// Counts the input tokens of a chat request with the counter of the provider that would run it.
///
/// A gateway model is counted for the target the request itself would start with, its conversation's pin included:
/// another target's count would be a different number.
pub async fn run_count<F, Fut>(
	state: &JobState,
	(context, log, keeper): (&GatewayAuthContext, RequestLogContext, Option<Uuid>),
	route: GatewayRoute,
	mut body: Map<String, Value>,
	(read, handler): (ReadRequest, F),
) -> Response
where
	F: FnOnce(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, SkinAwareJson<Value>) -> Fut,
	Fut: Future<Output = Response>,
{
	let Some(requested) = body.get("model").and_then(Value::as_str).map(str::to_owned) else {
		return error_response(StatusCode::BAD_REQUEST, translation("gateway.errors.model_missing"), "invalid_request_error", "missing_required_parameter");
	};
	gateway_limits::run_limited(state, context, route, Ok(0), |reservation_id| async move {
		let scope = GatewayRequestScope {
			db: &state.db,
			context,
			log,
			usage_type: route.usage_type,
			streaming: false,
			responses: ResponsesScope { keeper, background: false },
		};
		let inference = match resolve(state, &scope, route, (&requested, &body), read).await {
			Ok(inference) => inference,
			Err(error) => return model_access_error_response(error, &requested),
		};
		inference.apply_preset_prompt(&mut body);
		// It only names the pin; OpenAI's counter does not know it.
		body.remove("prompt_cache_key");
		body.insert("model".to_owned(), Value::String(inference.engine_model_id.clone()));
		let body = Value::Object(body);
		let run = GatewayRun { scope, reservation_id };
		let metadata = request_metadata(&run, &inference);
		if let Err(refusal) = refuse_restricted_upstream(&state.db, &inference.provider_kind, &metadata.0).await {
			return OpenAIErrorHandler.handle_inference_error(&InferenceError::from(refusal));
		}
		let messages = async { read_for(read, body.clone(), &inference).await.map(|request| request.messages) };
		if let Some(refusal) = guard_refusal(&metadata, messages).await {
			return refusal;
		}
		let (response, _) = send_skin(&inference, &run, SkinAwareJson(body), handler).await;
		inference.finish(response, &scope)
	})
	.await
}

async fn read_for(read: ReadRequest, body: Value, inference: &GatewayInference) -> Option<ChatRequestIR> {
	read(body, ai::resolve_model(&inference.engine_model_id).await?)
}

async fn resolve(
	state: &JobState,
	scope: &GatewayRequestScope<'_>,
	route: GatewayRoute,
	(requested, body): (&str, &Map<String, Value>),
	read: ReadRequest,
) -> Result<GatewayInference, GatewayModelAccessError> {
	let key = cache_key_hash(body.get("prompt_cache_key").and_then(Value::as_str)).or(scope.log.session);
	let mut inference = resolve_known(state, scope, requested, key).await?;
	if inference.preset.is_some() && !route.accepts_presets() {
		return Err(GatewayModelAccessError::NotFound);
	}
	if inference.gateway.is_some()
		&& key.is_none()
		&& let Some(start) = read_for(read, Value::Object(body.clone()), &inference).await.as_ref().and_then(pin_key)
	{
		inference = resolve_known(state, scope, requested, Some(start)).await?;
	}
	Ok(inference)
}

/// Resolves the model, passing over the targets of a gateway model the engine does not know; one it does not know at all
/// is not found, as for the request itself.
async fn resolve_known(state: &JobState, scope: &GatewayRequestScope<'_>, requested: &str, key: Option<MessageHash>) -> Result<GatewayInference, GatewayModelAccessError> {
	let mut inference = GatewayProviderModel::resolve_inference_with_pin_cached(scope.db, &state.gateway_cache, scope.context, requested, key.as_ref()).await?;
	if let Some(provider) = scope.responses.keeper {
		GatewayProviderModel::keep_to_provider(scope.db, scope.context, &mut inference, provider).await?;
	}
	while !ai::knows_model(&inference.engine_model_id).await {
		if inference.gateway.is_none() || !GatewayProviderModel::next_gateway_target(scope.db, scope.context, &mut inference).await? {
			return Err(GatewayModelAccessError::NotFound);
		}
	}
	Ok(inference)
}

/// The guard rules' refusal of a prompt that does not pass the middleware chain. `messages` is only awaited when rules
/// may apply; a prompt they cannot read is refused by an enforced rule, since the provider may read it.
pub(crate) async fn guard_refusal(metadata: &SkinRequestMetadata, messages: impl Future<Output = Option<Vec<Message>>>) -> Option<Response> {
	let guard = ai::guard()?;
	if !guard.has_gateway_rules(&metadata.0) {
		return None;
	}
	let refusal = match messages.await {
		Some(messages) if !messages.is_empty() => guard.check_messages(&messages, &metadata.0).await,
		_ => guard.refuse_unreadable(&metadata.0).await,
	}
	.err()?;
	let mut response = OpenAIErrorHandler.handle_inference_error(&InferenceError::from(refusal));
	response.headers_mut().insert(GUARD_HEADER, HeaderValue::from_static(GUARD_BLOCKED));
	Some(response)
}
