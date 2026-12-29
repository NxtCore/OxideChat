//! Token counting: free and no inference, so it reserves no budget and is not logged, but the prompt reaches the
//! provider and is therefore checked by the guard rules like the request it stands for.

use super::send_skin;
use crate::ai;
use crate::types::guard::GUARD_HEADER;
use crate::types::{
	GUARD_BLOCKED, GatewayAuthContext, GatewayInference, GatewayModelAccessError, GatewayProviderModel, GatewayRequestScope, GatewayRoute, GatewayRun, JobState,
	RequestLogContext, error_response, model_access_error_response, request_metadata, translation,
};
use crate::utils::gateway_limits;
use axum::extract::{Extension, State};
use axum::http::{HeaderValue, StatusCode};
use axum::response::Response;
use omniference::adapters::InferenceError;
use omniference::server::SkinAwareJson;
use omniference::skins::{OpenAIErrorHandler, SkinContext, SkinErrorHandler, SkinRequestMetadata};
use omniference::types::{Message, ModelRef};
use serde_json::{Map, Value};
use std::future::Future;

/// The messages of a request body for the guard; `None` when it cannot be read, which the skin then answers.
type MessagesOf = fn(Value, ModelRef) -> Option<Vec<Message>>;

/// Counts the input tokens of a chat request with the counter of the provider that would run it.
///
/// A gateway model is counted for the first target the key may use: another target's count would be a different number.
pub async fn run_count<F, Fut>(
	state: &JobState,
	(context, log): (&GatewayAuthContext, RequestLogContext),
	route: GatewayRoute,
	mut body: Map<String, Value>,
	(messages, handler): (MessagesOf, F),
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
		};
		let inference = match resolve(state, &scope, route, &requested).await {
			Ok(inference) => inference,
			Err(error) => return model_access_error_response(error, &requested),
		};
		inference.apply_preset_prompt(&mut body);
		body.insert("model".to_owned(), Value::String(inference.engine_model_id.clone()));
		let body = Value::Object(body);
		let run = GatewayRun { scope, reservation_id };
		let messages = async { messages(body.clone(), ai::resolve_model(&inference.engine_model_id).await?) };
		if let Some(refusal) = guard_refusal(&request_metadata(&run, &inference), messages).await {
			return refusal;
		}
		let (response, _) = send_skin(&inference, &run, SkinAwareJson(body), handler).await;
		inference.finish(response, &scope)
	})
	.await
}

async fn resolve(state: &JobState, scope: &GatewayRequestScope<'_>, route: GatewayRoute, requested: &str) -> Result<GatewayInference, GatewayModelAccessError> {
	let mut inference =
		GatewayProviderModel::resolve_inference_with_pin_cached(scope.db, &state.gateway_cache, scope.context, requested, scope.log.session.as_ref()).await?;
	if inference.preset.is_some() && !route.accepts_presets() {
		return Err(GatewayModelAccessError::NotFound);
	}
	while inference.gateway.is_some() && !ai::knows_model(&inference.engine_model_id).await {
		if !GatewayProviderModel::next_gateway_target(scope.db, scope.context, &mut inference).await? {
			return Err(GatewayModelAccessError::NotFound);
		}
	}
	Ok(inference)
}

/// The guard rules' refusal of a prompt that does not pass the middleware chain. `messages` is only awaited when rules
/// may apply; without messages there is nothing to check.
pub(crate) async fn guard_refusal(metadata: &SkinRequestMetadata, messages: impl Future<Output = Option<Vec<Message>>>) -> Option<Response> {
	let guard = ai::guard()?;
	if !guard.has_gateway_rules(&metadata.0) {
		return None;
	}
	let refusal = guard.check_messages(&messages.await?, &metadata.0).await.err()?;
	let mut response = OpenAIErrorHandler.handle_inference_error(&InferenceError::from(refusal));
	response.headers_mut().insert(GUARD_HEADER, HeaderValue::from_static(GUARD_BLOCKED));
	Some(response)
}
