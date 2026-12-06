//! Non-chat gateway inference: embeddings, rerank, decisions, images and audio.

use super::{finish_skin, run_skin, send_skin};
use crate::types::{
	AdmittedInference, FailureAction, GatewayForm, GatewayInference, GatewayModelAccessError, GatewayProviderModel, GatewayRequestScope, GatewayRoute, GatewayRun, JobState,
	MediaKind, admit_inference, attempt_order, cool_down, cooling_down, error_response, reject_model_access, status_action, translation,
};
use omniference::types::Protocol;
use crate::utils::gateway_limits;
use axum::extract::{Extension, State, multipart::Multipart, multipart::MultipartRejection};
use axum::http::StatusCode;
use axum::response::Response;
use omniference::server::SkinAwareJson;
use omniference::skins::{SkinContext, SkinRequestMetadata};
use serde_json::{Map, Value};
use std::future::Future;

/// Runs a JSON non-chat request through its Omniference skin handler.
pub async fn run_json<F, Fut>(state: &JobState, scope: GatewayRequestScope<'_>, (route, kind): (GatewayRoute, MediaKind), mut body: Map<String, Value>, handler: F) -> Response
where
	F: Fn(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, SkinAwareJson<Map<String, Value>>) -> Fut + Send + Sync,
	Fut: Future<Output = Response> + Send,
{
	let admitted = match admit(state, scope, (route, kind), &mut body).await {
		Ok(admitted) => admitted,
		Err(response) => return *response,
	};
	let body = |model: String| {
		let mut body = body.clone();
		body.insert("model".to_owned(), Value::String(model));
		std::future::ready(SkinAwareJson(body))
	};
	run_with_fallback(state, admitted, body, handler).await
}

/// Runs a multipart non-chat request through its Omniference skin handler; `files` names the
/// parts that are uploads rather than text fields.
pub async fn run_form<F, Fut>(state: &JobState, scope: GatewayRequestScope<'_>, (route, kind): (GatewayRoute, MediaKind), (form, files): (GatewayForm, &[&str]), handler: F) -> Response
where
	F: Fn(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, Result<Multipart, MultipartRejection>) -> Fut + Send + Sync,
	Fut: Future<Output = Response> + Send,
{
	let mut fields = form.fields(files);
	let admitted = match admit(state, scope, (route, kind), &mut fields).await {
		Ok(admitted) => admitted,
		Err(response) => return *response,
	};
	let form = &form;
	let body = |model: String| async move {
		let mut form = form.clone();
		form.set_text("model", &model);
		form.multipart().await
	};
	run_with_fallback(state, admitted, body, handler).await
}

/// Sends the request to a gateway model's targets in turn, like the chat fallback middleware: for `retries + 1`
/// rounds, cooling down targets that fail, until one answers or the request itself is refused. Non-chat requests
/// never pass the middleware chain, so the loop runs here; each attempt reserves budget for its own model.
pub(crate) async fn run_with_fallback<B, BFut, F, Fut>(state: &JobState, admitted: AdmittedInference<'_>, body: impl Fn(String) -> BFut + Send + Sync, handler: F) -> Response
where
	B: Send,
	BFut: Future<Output = B> + Send,
	F: Fn(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, B) -> Fut + Send + Sync,
	Fut: Future<Output = Response> + Send,
{
	let AdmittedInference { mut inference, run, admission } = admitted;
	let Some(order) = attempts(&inference) else {
		let body = body(inference.engine_model_id.clone()).await;
		let response = run_skin(inference, run, body, handler).await;
		return gateway_limits::complete(state, admission, response);
	};
	let admitted_id = inference.model_id;
	let mut excluded = Vec::new();
	let mut last = None;
	let mut skipped = None;
	for (index, model_id) in order.iter().enumerate() {
		if excluded.contains(model_id) {
			continue;
		}
		let first = index == 0 && *model_id == admitted_id;
		match ready(state, &run, &mut inference, model_id, first).await {
			Ok(true) => {}
			Ok(false) => {
				excluded.push(*model_id);
				continue;
			}
			Err(error) => {
				skipped = skipped.filter(|_| !matches!(error, GatewayModelAccessError::BudgetExceeded)).or(Some(error));
				continue;
			}
		}
		let (response, _) = send_skin(&inference, &run, body(inference.engine_model_id.clone()).await, &handler).await;
		let status = response.status();
		let action = status_action(Some(status.as_u16()), "");
		if status.is_success() || action == FailureAction::Stop {
			last = Some(response);
			break;
		}
		cool_down(*model_id);
		if action == FailureAction::Exclude {
			excluded.push(*model_id);
		}
		last = Some(response);
	}
	let response = match (last, skipped) {
		(Some(response), _) => response,
		(None, Some(error)) => {
			let requested = inference.public_model_id.clone();
			return gateway_limits::complete(state, admission, reject_model_access(&run.scope, Some(&inference), error, &requested).await);
		}
		(None, None) => send_skin(&inference, &run, body(inference.engine_model_id.clone()).await, &handler).await.0,
	};
	let response = finish_skin(inference, &run, response).await;
	gateway_limits::complete(state, admission, response)
}

/// Points `inference` at `model_id` with its own budget reservation unless it is the `first` attempt at the admitted
/// target, and says whether that target serves the route.
async fn ready(state: &JobState, run: &GatewayRun<'_>, inference: &mut GatewayInference, model_id: &uuid::Uuid, first: bool) -> Result<bool, GatewayModelAccessError> {
	if !first {
		GatewayProviderModel::switch_gateway_target(run.scope.db, &state.budget_ledger, run.scope.context, inference, model_id).await?;
	}
	Ok(serves(inference, run.scope.usage_type).await)
}

/// Whether the provider of `inference`'s target serves the route at all: Omniference refuses one it does not with 400
/// before sending anything, which must move on to the next target rather than answer.
async fn serves(inference: &GatewayInference, usage_type: &str) -> bool {
	let Some(route) = GatewayRoute::INFERENCE.into_iter().find(|route| route.usage_type == usage_type) else {
		return true;
	};
	let Some(protocol) = Protocol::MEDIA.into_iter().find(|protocol| protocol.path().strip_prefix("/v1") == Some(route.path)) else {
		return true;
	};
	crate::ai::get()
		.get_provider(&inference.provider_name)
		.await
		.is_none_or(|provider| provider.route(protocol).is_some())
}

/// The targets to try, the admitted one first unless it is cooling down, once per round; `None` without a gateway
/// model or without anything to fall back to.
fn attempts(inference: &GatewayInference) -> Option<Vec<uuid::Uuid>> {
	let gateway = inference.gateway.as_ref().filter(|gateway| !gateway.fallbacks.is_empty() || gateway.retries > 0)?;
	let targets: Vec<uuid::Uuid> = std::iter::once(inference.model_id).chain(gateway.fallbacks.iter().copied()).collect();
	let order = attempt_order(&targets, None, cooling_down);
	Some(std::iter::repeat_n(order, usize::try_from(gateway.retries).unwrap_or(0) + 1).flatten().collect())
}

async fn admit<'a>(state: &JobState, scope: GatewayRequestScope<'a>, (route, kind): (GatewayRoute, MediaKind), fields: &mut Map<String, Value>) -> Result<AdmittedInference<'a>, Box<Response>> {
	let Some(requested) = fields.get("model").and_then(Value::as_str).map(str::to_owned) else {
		return Err(Box::new(error_response(
			StatusCode::BAD_REQUEST,
			translation("gateway.errors.model_missing"),
			"invalid_request_error",
			"missing_required_parameter",
		)));
	};
	let context = scope.context;
	let estimate = |inference: &mut GatewayInference| inference.media_estimate(&context.policy, kind, fields);
	admit_inference(state, scope, route, &requested, estimate).await
}
