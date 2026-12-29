//! Non-chat gateway inference: embeddings, rerank, decisions, images, audio and text completions.

use super::{finish_skin, send_skin};
use crate::types::gateway::estimate::respells;
use crate::types::guard::with_guard_action;
use crate::types::{
	AdmittedInference, GatewayForm, GatewayInference, GatewayRequestScope, GatewayRoute, JobState, MediaFallback, MediaKind, PromptFields, RoutingField,
	admit_inference, error_response, reject_model_access, translation,
};
use crate::utils::gateway_limits;
use axum::body::{Body, to_bytes};
use axum::extract::{Extension, State, multipart::Multipart, multipart::MultipartRejection};
use axum::http::{StatusCode, header::CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use futures_util::StreamExt;
use omniference::adapters::AdapterError;
use omniference::server::SkinAwareJson;
use omniference::skins::common::SkinInputError;
use omniference::skins::{OpenAIImagesSkin, SkinContext, SkinRequestMetadata};
use omniference::types::{ImageOperation, ModelOperation};
use serde_json::{Map, Value};
use std::future::Future;

/// Most bytes read of a refusal; Omniference caps upstream error bodies well below it.
const MAX_ERROR_BYTES: usize = 1024 * 1024;

/// Runs a JSON non-chat request through its Omniference skin handler.
pub async fn run_json<F, Fut>(state: &JobState, scope: GatewayRequestScope<'_>, (route, kind): (GatewayRoute, MediaKind), mut body: Map<String, Value>, handler: F) -> Response
where
	F: Fn(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, SkinAwareJson<Map<String, Value>>) -> Fut + Send + Sync,
	Fut: Future<Output = Response> + Send,
{
	// A lenient server would let them override the model that was admitted and the usage a stream is asked for.
	body.retain(|name, _| !respells(name, &["model", "stream", "stream_options"]));
	if let Some(Value::Object(options)) = body.get_mut("stream_options") {
		options.retain(|name, _| !respells(name, &["include_usage"]));
	}
	let admitted = match admit(state, scope, (route, kind), &mut body).await {
		Ok(admitted) => admitted,
		Err(response) => return *response,
	};
	let prompt = PromptFields::of(kind, &body);
	let body = move |model: String, routing: Option<RoutingField>| {
		body.insert("model".to_owned(), Value::String(model));
		if let Some((name, value)) = routing {
			body.insert(name.to_owned(), value);
		}
		std::future::ready(SkinAwareJson(body))
	};
	run_with_fallback(state, admitted, prompt, body, handler).await
}

pub(crate) async fn run_image_edit(state: &JobState, scope: GatewayRequestScope<'_>, form: GatewayForm) -> Response {
	const FILES: [&str; 3] = ["image", "image[]", "mask"];
	let (images, _) = form.files(&FILES);
	let kind = MediaKind::Image { images };
	let mut fields = form.fields(&FILES);
	if fields.get("prompt").is_some_and(|prompt| !prompt.is_string()) {
		return error_response(
			StatusCode::BAD_REQUEST,
			translation("images.error.invalid"),
			"invalid_request_error",
			"invalid_request_body",
		);
	}
	let admitted = match admit(state, scope, (GatewayRoute::IMAGE_EDITS, kind), &mut fields).await {
		Ok(admitted) => admitted,
		Err(response) => return *response,
	};
	let prompt = PromptFields::of(kind, &fields);
	let body = move |model: String, routing: Option<RoutingField>| {
		fields.insert("model".to_owned(), Value::String(model.clone()));
		if let Some((name, value)) = routing {
			fields.insert(name.to_owned(), value);
		}
		std::future::ready((model, fields, form))
	};
	run_with_fallback(state, admitted, prompt, body, send_image_edit).await
}

async fn send_image_edit(
	State(ctx): State<SkinContext>,
	metadata: Option<Extension<SkinRequestMetadata>>,
	(model, fields, form): (String, Map<String, Value>, GatewayForm),
) -> Response {
	let model = match ctx.resolve_model_for(&model, ModelOperation::ImageEditing).await {
		Ok(model) => model,
		Err(response) => return response,
	};
	let (images, mask) = form.image_inputs();
	let mut request = match OpenAIImagesSkin::external_to_ir(fields, images, mask, ImageOperation::Edit, model) {
		Ok(request) => request,
		Err(SkinInputError::Json(error)) => return ctx.handle_json_error(error),
		Err(SkinInputError::Invalid(message)) => return error_response(StatusCode::BAD_REQUEST, message, "invalid_request_error", "invalid_request_body"),
	};
	let svg = request
		.options
		.output_format
		.as_deref()
		.is_some_and(|format| matches!(format.to_ascii_lowercase().trim_start_matches("image/"), "svg" | "svg+xml"));
	if let Some(Extension(SkinRequestMetadata(values))) = metadata {
		request.metadata = values;
	}
	let id = request.metadata.entry("request_id".to_owned()).or_insert_with(|| uuid::Uuid::new_v4().to_string());
	request.request_id = Some(id.clone());
	match ctx.image(request).await {
		Ok(response) if svg && response.raw.is_none() && !response.images.iter().any(omniference::types::ImageOutput::is_svg) => {
			error_response(StatusCode::BAD_GATEWAY, translation("images.error.svg_missing"), "api_error", "svg_missing")
		}
		Ok(response) => axum::Json(OpenAIImagesSkin::render(response)).into_response(),
		Err(error) => ctx.handle_inference_error(&error),
	}
}

/// Runs a multipart audio request through its Omniference skin handler.
pub async fn run_form<F, Fut>(
	state: &JobState,
	scope: GatewayRequestScope<'_>,
	(route, kind): (GatewayRoute, MediaKind),
	(form, files): (GatewayForm, &[&str]),
	handler: F,
) -> Response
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
	let body = |model: String, _| async move { form.multipart_with(&[("model", model.as_str())]).await };
	run_with_fallback(state, admitted, None, body, handler).await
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
/// guard's refusal of a prompt is final; a target that may not take the request is only left out.
pub(crate) async fn run_with_fallback<B, BFut, F, Fut, Build>(
	state: &JobState,
	admitted: AdmittedInference<'_>,
	prompt: Option<PromptFields>,
	body: Build,
	handler: F,
) -> Response
where
	B: Send,
	Build: FnOnce(String, Option<RoutingField>) -> BFut + Clone + Send + Sync,
	BFut: Future<Output = B> + Send,
	F: Fn(State<SkinContext>, Option<Extension<SkinRequestMetadata>>, B) -> Fut + Send + Sync,
	Fut: Future<Output = Response> + Send,
{
	let AdmittedInference { mut inference, run, admission } = admitted;
	if let Some(prompt) = &prompt {
		let (checked, enforced) = with_guard_action(prompt.check(&run, &inference)).await;
		if let Err(error) = checked {
			let response = finish_skin(inference, &run, refused(error), enforced).await;
			return gateway_limits::complete(state, admission, response);
		}
	}
	let admitted = inference.model_id;
	let attempt = async |inference: &GatewayInference, build: Build| {
		let routing = match &prompt {
			Some(prompt) => prompt.admit(state, &run, inference, &admitted).await.map_err(|error| Box::new(refused(error)))?,
			None => None,
		};
		let payload = build(inference.engine_model_id.clone(), routing).await;
		own_refusal(opening_error(send_skin(inference, &run, payload, &handler).await.0).await).await
	};
	let Some(mut fallback) = MediaFallback::start(&inference) else {
		let (answer, enforced) = with_guard_action(attempt(&inference, body)).await;
		let response = finish_skin(inference, &run, answer.unwrap_or_else(|refusal| *refusal), enforced).await;
		return gateway_limits::complete(state, admission, response);
	};
	let mut enforced = None;
	while let Some(model_id) = fallback.next_target(state, &run, &mut inference).await {
		let (answer, action) = with_guard_action(attempt(&inference, body.clone())).await;
		match answer {
			Ok(response) => {
				enforced = action;
				if fallback.record(model_id, &inference, response) {
					break;
				}
			}
			Err(refusal) => {
				if fallback.refuse(model_id, &inference, *refusal) {
					enforced = action;
				}
			}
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

/// A stream whose first event is an error as the error response it would have been without streaming, so that the attempt
/// counts as failed; any other response unchanged.
pub(crate) async fn opening_error(response: Response) -> Response {
	let streams = response.headers().get(CONTENT_TYPE).is_some_and(|kind| kind.as_bytes().starts_with(b"text/event-stream"));
	if !streams || !response.status().is_success() {
		return response;
	}
	let (parts, body) = response.into_parts();
	let mut rest = body.into_data_stream();
	let (mut chunks, mut start) = (Vec::new(), Vec::new());
	let mut first = None;
	while first.is_none() && start.len() < MAX_ERROR_BYTES {
		let Some(chunk) = rest.next().await else { break };
		if let Ok(bytes) = &chunk {
			start.extend_from_slice(bytes);
			first = first_event(&start);
		}
		let broken = chunk.is_err();
		chunks.push(chunk);
		if broken {
			break;
		}
	}
	match first.flatten().filter(|event| !event["error"].is_null()) {
		Some(event) => (error_status(&event["error"]), axum::Json(event)).into_response(),
		None => Response::from_parts(parts, Body::from_stream(futures_util::stream::iter(chunks).chain(rest))),
	}
}

/// The first complete `data` line of an event stream; `Some(None)` when it is no JSON.
fn first_event(start: &[u8]) -> Option<Option<Value>> {
	let complete = start.iter().rposition(|byte| *byte == b'\n')?;
	let data = start[..complete].split(|byte| *byte == b'\n').find_map(|line| line.strip_prefix(b"data:"))?;
	Some(serde_json::from_slice(data).ok())
}

/// The HTTP status an error in a stream names, else that of a failed upstream.
fn error_status(error: &Value) -> StatusCode {
	let number = |value: &Value| value.as_u64().or_else(|| value.as_str()?.parse().ok());
	let named = ["code", "status"].into_iter().find_map(|name| number(&error[name]));
	named
		.and_then(|code| StatusCode::from_u16(u16::try_from(code).ok()?).ok())
		.filter(|status| status.is_client_error() || status.is_server_error())
		.unwrap_or(StatusCode::BAD_GATEWAY)
}

/// Tells a refusal of Omniference itself, whose target cannot honour the request although another may, from an answer:
/// its 400 has a type and code no upstream error is given.
///
/// # Errors
///
/// Returns such a refusal.
pub(crate) async fn own_refusal(response: Response) -> Result<Response, Box<Response>> {
	if response.status() != StatusCode::BAD_REQUEST {
		return Ok(response);
	}
	let (parts, body) = response.into_parts();
	let bytes = to_bytes(body, MAX_ERROR_BYTES).await.unwrap_or_default();
	let own = serde_json::from_slice::<Value>(&bytes).is_ok_and(|body| body["error"]["code"] == "invalid_request" && body["error"]["type"] == "inference_error");
	let response = Response::from_parts(parts, Body::from(bytes));
	if own { Err(Box::new(response)) } else { Ok(response) }
}

pub(super) async fn admit<'a>(state: &JobState, scope: GatewayRequestScope<'a>, (route, kind): (GatewayRoute, MediaKind), fields: &mut Map<String, Value>) -> Result<AdmittedInference<'a>, Box<Response>> {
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
	let estimate = |inference: &mut GatewayInference| match kind {
		MediaKind::Completion => inference.completion_estimate(&context.policy, fields, &mut cached_stats),
		_ => inference.media_estimate(&context.policy, kind, fields, &mut cached_stats),
	};
	admit_inference(state, scope, route, &requested, estimate).await
}
