//! Non-chat gateway inference: embeddings, rerank, decisions, images and audio.

use super::{finish_skin, send_skin};
use crate::types::guard::with_guard_action;
use crate::types::{
	AdmittedInference, GatewayForm, GatewayInference, GatewayRequestScope, GatewayRoute, ImageFields, JobState, MediaFallback, MediaKind, RoutingField,
	admit_inference, error_response, reject_model_access, translation,
};
use crate::utils::gateway_limits;
use axum::extract::{Extension, State, multipart::Multipart, multipart::MultipartRejection};
use axum::http::StatusCode;
use axum::response::Response;
use omniference::adapters::AdapterError;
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
	let image = ImageFields::of(kind, &body);
	let body = move |model: String, routing: Option<RoutingField>| {
		body.insert("model".to_owned(), Value::String(model));
		if let Some((name, value)) = routing {
			body.insert(name.to_owned(), value);
		}
		std::future::ready(SkinAwareJson(body))
	};
	run_with_fallback(state, admitted, image, body, handler).await
}

/// Runs a multipart non-chat request through its Omniference skin handler; `files` names the
/// parts that are uploads rather than text fields. A form repeats a field for every item of a list and carries an object
/// as text.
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
	let image = ImageFields::of(kind, &fields);
	let form = &form;
	let body = |model: String, routing: Option<RoutingField>| async move {
		let (name, values) = routing.map_or(("", Vec::new()), |(name, value)| match value {
			Value::Array(items) => (name, items.iter().filter_map(|item| item.as_str().map(str::to_owned)).collect()),
			value => (name, vec![value.to_string()]),
		});
		let mut replaced = vec![("model", model.as_str())];
		replaced.extend(values.iter().map(|value| (name, value.as_str())));
		form.multipart_with(&replaced).await
	};
	run_with_fallback(state, admitted, image, body, handler).await
}

fn refused(error: AdapterError) -> Response {
	match error {
		AdapterError::Forbidden { code, message } => error_response(StatusCode::FORBIDDEN, message, "permission_error", code),
		_ => error_response(
			StatusCode::INTERNAL_SERVER_ERROR,
			translation("gateway.errors.model_resolve"),
			"server_error",
			"internal_error",
		),
	}
}

/// Runs a non-chat request through [`MediaFallback`] and finalizes its skin response and rate-limit reservation. The
/// guard's refusal of an image prompt is final; a target that may not take the request is only left out.
pub(crate) async fn run_with_fallback<B, BFut, F, Fut>(
	state: &JobState,
	admitted: AdmittedInference<'_>,
	image: Option<ImageFields>,
	body: impl FnOnce(String, Option<RoutingField>) -> BFut + Clone + Send + Sync,
	handler: F,
) -> Response
where
	B: Send,
	BFut: Future<Output = B> + Send,
	F: Fn(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, B) -> Fut + Send + Sync,
	Fut: Future<Output = Response> + Send,
{
	let AdmittedInference { mut inference, run, admission } = admitted;
	if let Some(image) = &image {
		let (checked, enforced) = with_guard_action(image.check(&run, &inference)).await;
		if let Err(error) = checked {
			let response = finish_skin(inference, &run, refused(error), enforced).await;
			return gateway_limits::complete(state, admission, response);
		}
	}
	let admitted = inference.model_id;
	let attempt = async |inference: &GatewayInference| {
		let routing = match &image {
			Some(image) => image.admit(state, &run, inference, &admitted).await.map_err(|error| Box::new(refused(error)))?,
			None => None,
		};
		let payload = body.clone()(inference.engine_model_id.clone(), routing).await;
		Ok::<Response, Box<Response>>(send_skin(inference, &run, payload, &handler).await.0)
	};
	let Some(mut fallback) = MediaFallback::start(&inference) else {
		let (answer, enforced) = with_guard_action(attempt(&inference)).await;
		let response = finish_skin(inference, &run, answer.unwrap_or_else(|refusal| *refusal), enforced).await;
		return gateway_limits::complete(state, admission, response);
	};
	let mut enforced = None;
	while let Some(model_id) = fallback.next_target(state, &run, &mut inference).await {
		let (answer, action) = with_guard_action(attempt(&inference)).await;
		enforced = action;
		match answer {
			Ok(response) => {
				if fallback.record(model_id, &inference, response) {
					break;
				}
			}
			Err(refusal) => fallback.refuse(model_id, &inference, *refusal),
		}
	}
	let response = match fallback.finish(&mut inference) {
		Ok(response) => finish_skin(inference, &run, response, enforced).await,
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
	let estimate = |inference: &mut GatewayInference| inference.media_estimate(&context.policy, kind, fields, &mut cached_stats);
	admit_inference(state, scope, route, &requested, estimate).await
}
