//! Non-chat gateway inference: embeddings, rerank, decisions, images and audio.

use super::{finish_skin, run_skin, send_skin};
use crate::types::{
	AdmittedInference, GatewayForm, GatewayInference, GatewayRequestScope, GatewayRoute, JobState, MediaFallback, MediaKind, admit_inference, error_response,
	reject_model_access, translation,
};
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
	let body = move |model: String| {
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
	let body = |model: String| async move { form.multipart_with_model(&model).await };
	run_with_fallback(state, admitted, body, handler).await
}

/// Runs a non-chat request through [`MediaFallback`] and finalizes its skin response and rate-limit reservation.
pub(crate) async fn run_with_fallback<B, BFut, F, Fut>(
	state: &JobState,
	admitted: AdmittedInference<'_>,
	body: impl FnOnce(String) -> BFut + Clone + Send + Sync,
	handler: F,
) -> Response
where
	B: Send,
	BFut: Future<Output = B> + Send,
	F: Fn(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, B) -> Fut + Send + Sync,
	Fut: Future<Output = Response> + Send,
{
	let AdmittedInference { mut inference, run, admission } = admitted;
	let Some(mut fallback) = MediaFallback::start(&inference) else {
		let payload = body(inference.engine_model_id.clone()).await;
		let response = run_skin(inference, run, payload, handler).await;
		return gateway_limits::complete(state, admission, response);
	};
	while let Some(model_id) = fallback.next_target(state, &run, &mut inference).await {
		let payload = body.clone()(inference.engine_model_id.clone()).await;
		let (response, _) = send_skin(&inference, &run, payload, &handler).await;
		if fallback.record(model_id, &inference, response) {
			break;
		}
	}
	let response = match fallback.finish(&mut inference) {
		Ok(response) => finish_skin(inference, &run, response, None).await,
		Err(error) => {
			let requested = inference.public_model_id.clone();
			reject_model_access(&run.scope, Some(&inference), error, &requested).await
		}
	};
	gateway_limits::complete(state, admission, response)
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
	let mut cached_stats = None;
	let estimate = |inference: &mut GatewayInference| inference.media_estimate_cached(&context.policy, kind, fields, &mut cached_stats);
	admit_inference(state, scope, route, &requested, estimate).await
}
