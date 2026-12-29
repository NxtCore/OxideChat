use crate::routes::gateway::media::{run_form, run_image_edit, run_json};
use crate::routes::gateway::stored::{keeper_of, run_stored};
use crate::routes::gateway::tokens::run_count;
use crate::routes::gateway::videos::run_video;
use crate::routes::gateway::{execute_chat_completion, run_models, run_responses};
use crate::types::{
	GatewayAuthContext, GatewayForm, GatewayFormError, GatewayInference, GatewayModelAccessError, GatewayModelsQuery, GatewayProviderModel, GatewayRequestScope, GatewayRoute, JobState, MediaKind, RequestLogContext,
};
use crate::types::{ResponsesScope, admit_inference, spawn_store, cache_key_hash, continued_objects, error_response, reject_model_access, translation};
use crate::utils::gateway_limits;
use axum::extract::{Extension, FromRequest, Query, Request, State};
use axum::body::Bytes;
use axum::http::{HeaderMap, Method, StatusCode, Uri, header::CONTENT_TYPE};
use axum::response::{IntoResponse, Response};
use omniference::server::SkinAwareJson;
use omniference::skins::{DEFAULT_MODERATION_MODEL, OpenAIAudioSkin, OpenAICompletionsSkin, OpenAIDecisionsSkin, OpenAIEmbeddingsSkin, OpenAIErrorHandler, OpenAIImagesSkin, OpenAIModerationsSkin, OpenAIOcrSkin, OpenAIRerankSkin, OpenAIResponsesSkin, OpenAIStoredSkin, Skin, SkinErrorHandler, SystemOneSkin};
use omniference::types::{ModelRef, Protocol};
use omniference::types::providers::openai::{OpenAIChatRequest, OpenAIResponsesRequestPayload};
use serde_json::{Map, Value};
use std::sync::Arc;

const AUDIO_FILES: [&str; 1] = ["file"];

/// Returns an OpenAI-compatible not-found response.
pub async fn not_found() -> Response {
	OpenAIErrorHandler.handle_not_found()
}

/// Returns an OpenAI-compatible method-not-allowed response.
pub async fn method_not_allowed() -> Response {
	OpenAIErrorHandler.handle_method_not_allowed()
}

/// Lists enabled models accessible to the authenticated gateway API key.
///
/// This route is not logged: a model listing runs no inference, so it has no model, tokens or cost
/// and would only fill the request log with non-inference rows.
pub async fn list_models(State(state): State<Arc<JobState>>, Extension(context): Extension<GatewayAuthContext>, Query(query): Query<GatewayModelsQuery>) -> Response {
	let model_type = query.model_type.as_deref();
	gateway_limits::run_limited(&state, &context, GatewayRoute::MODELS, Ok(0), |_| run_models(&state, &context, model_type)).await
}

/// Runs an authorized OpenAI-compatible chat completion request.
pub async fn chat_completions(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(request): SkinAwareJson<OpenAIChatRequest>,
) -> Response {
	execute_chat_completion(&state, &context, log, request).await
}

/// Runs an authorized OpenAI-compatible responses request. A background one goes on in a task of its own when the client
/// leaves, since its provider runs it either way.
pub async fn responses(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(request): SkinAwareJson<OpenAIResponsesRequestPayload>,
) -> Response {
	if request.background != Some(true) {
		return answer_responses(state, context, log, request).await;
	}
	spawn_store(answer_responses(state, context, log, request)).await.unwrap_or_else(|error| {
		tracing::error!(%error, "starting a background response panicked");
		error_response(StatusCode::INTERNAL_SERVER_ERROR, translation("gateway.errors.request_conversion"), "server_error", "internal_error")
	})
}

async fn answer_responses(state: Arc<JobState>, context: GatewayAuthContext, mut log: RequestLogContext, mut request: OpenAIResponsesRequestPayload) -> Response {
	log.cache_key = cache_key_hash(request.prompt_cache_key.as_deref());
	// vLLM takes the response's ID from it, which would replace a response someone else has there.
	request.extra.remove("request_id");
	let conversation = request.conversation.as_ref().and_then(|conversation| serde_json::to_value(conversation).ok());
	let continued = continued_objects(request.previous_response_id.as_deref(), conversation.as_ref());
	let keeper = match keeper_of(&state, &context, &continued).await {
		Ok(keeper) => keeper,
		Err(refusal) => return *refusal,
	};
	let scope = GatewayRequestScope {
		db: &state.db,
		context: &context,
		log,
		usage_type: GatewayRoute::RESPONSES.usage_type,
		streaming: request.stream.unwrap_or(false),
		responses: ResponsesScope {
			keeper,
			background: request.background == Some(true),
		},
	};
	let Some(requested) = request.model.clone() else {
		return error_response(
			StatusCode::BAD_REQUEST,
			translation("gateway.errors.model_missing"),
			"invalid_request_error",
			"missing_required_parameter",
		);
	};
	let mut cached_stats = None;
	let estimate = |inference: &mut GatewayInference| {
		if inference.preset.is_some() {
			inference.apply_preset_to_responses(&mut request);
			cached_stats = None;
		}
		inference.responses_estimate(&context.policy, &mut request, &mut cached_stats)
	};
	let admitted = match admit_inference(&state, scope, GatewayRoute::RESPONSES, &requested, estimate).await {
		Ok(admitted) => admitted,
		Err(response) => return *response,
	};
	request.model = Some(admitted.inference.engine_model_id.clone());
	let response = run_responses(request, admitted.inference, admitted.run).await;
	gateway_limits::complete(&state, admitted.admission, response)
}

/// Counts the input tokens of a Responses request.
pub async fn input_tokens(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let continued = continued_objects(body.get("previous_response_id").and_then(Value::as_str), body.get("conversation"));
	let keeper = match keeper_of(&state, &context, &continued).await {
		Ok(keeper) => keeper,
		Err(refusal) => return *refusal,
	};
	// A tool the skin does not know would make it give up on the input too.
	let read = |mut body: Value, model: ModelRef| {
		if let Some(fields) = body.as_object_mut() {
			fields.retain(|name, _| !name.starts_with("tool"));
		}
		OpenAIResponsesSkin::prepare_for_provider(&mut body, &model.provider.endpoint);
		OpenAIResponsesSkin::external_to_ir(serde_json::from_value(body).ok()?, model).ok()
	};
	run_count(&state, (&context, log, keeper), GatewayRoute::INPUT_TOKENS, body, (read, OpenAIResponsesSkin::handle_input_tokens)).await
}

/// Starts an authorized video job, from JSON or a form.
pub async fn videos(State(state): State<Arc<JobState>>, Extension(context): Extension<GatewayAuthContext>, Extension(log): Extension<RequestLogContext>, request: Request) -> Response {
	let is_form = request.headers().get(CONTENT_TYPE).is_some_and(|value| value.as_bytes().starts_with(b"multipart/form-data"));
	let (fields, image) = if is_form {
		match GatewayForm::read(request).await.map(|form| form.video_inputs()) {
			Ok(Some((fields, image))) => (fields, Some(image)),
			Ok(None) => return error_response(StatusCode::BAD_REQUEST, translation("gateway.errors.video_file"), "invalid_request_error", "invalid_request_body"),
			Err(error) => return invalid_form(error),
		}
	} else {
		match SkinAwareJson::<Map<String, Value>>::from_request(request, &()).await {
			Ok(SkinAwareJson(body)) => (body, None),
			Err(rejection) => return rejection.into_response(),
		}
	};
	run_video(&state, media_scope(&state, &context, log, GatewayRoute::VIDEOS, false), fields, image).await
}

/// Runs an authorized call on a stored response (read, delete, cancel, input items), the Conversations API or a video job.
pub async fn stored(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	(method, uri, headers): (Method, Uri, HeaderMap),
	body: Bytes,
) -> Response {
	match OpenAIStoredSkin::call(method, &uri, &body) {
		Some(call) => run_stored(&state, (&context, log), &headers, call).await,
		None => error_response(StatusCode::BAD_REQUEST, translation("gateway.errors.invalid_json"), "invalid_request_error", "invalid_request_body"),
	}
}

fn media_scope<'a>(state: &'a JobState, context: &'a GatewayAuthContext, log: RequestLogContext, route: GatewayRoute, streaming: bool) -> GatewayRequestScope<'a> {
	GatewayRequestScope {
		db: &state.db,
		context,
		log,
		usage_type: route.usage_type,
		streaming,
		responses: Default::default(),
	}
}

/// Runs an authorized OpenAI-compatible embeddings request.
pub async fn embeddings(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::EMBEDDINGS;
	let scope = media_scope(&state, &context, log, route, false);
	run_json(&state, scope, (route, MediaKind::Embeddings), body, OpenAIEmbeddingsSkin::handle_embeddings).await
}

/// Runs an authorized rerank request (Jina, Cohere v1 and vLLM shape).
pub async fn rerank(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::RERANK;
	let scope = media_scope(&state, &context, log, route, false);
	run_json(&state, scope, (route, MediaKind::Rerank), body, OpenAIRerankSkin::handle_rerank).await
}

/// Runs an authorized OCR request (Mistral shape).
pub async fn ocr(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::OCR;
	let scope = media_scope(&state, &context, log, route, false);
	run_json(&state, scope, (route, MediaKind::Ocr), body, OpenAIOcrSkin::handle_ocr).await
}

/// Runs an authorized OpenAI-compatible text completion request, with a `suffix` to fill in the middle.
pub async fn completions(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::COMPLETIONS;
	let scope = media_scope(&state, &context, log, route, is_streaming(&body));
	run_json(&state, scope, (route, MediaKind::Completion), body, OpenAICompletionsSkin::handle_completions).await
}

/// Runs an authorized fill-in-the-middle request (Mistral shape).
pub async fn fim_completions(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::FIM;
	let scope = media_scope(&state, &context, log, route, is_streaming(&body));
	run_json(&state, scope, (route, MediaKind::Completion), body, OpenAICompletionsSkin::handle_fim).await
}

/// Runs an authorized moderation request; one that names no model gets `OpenAI`'s default, from whichever provider the
/// key may use it.
pub async fn moderations(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(mut body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::MODERATIONS;
	let scope = media_scope(&state, &context, log, route, false);
	if body.get("model").is_none_or(Value::is_null) {
		let model = match GatewayProviderModel::default_moderations(&state.db, &context).await {
			Ok(models) => crate::ai::first_serving(models, Protocol::Moderations).await,
			Err(error) => return reject_model_access(&scope, None, GatewayModelAccessError::Database(error), DEFAULT_MODERATION_MODEL).await,
		};
		body.insert("model".to_owned(), model.unwrap_or_else(|| DEFAULT_MODERATION_MODEL.to_owned()).into());
	}
	run_json(&state, scope, (route, MediaKind::Moderation), body, OpenAIModerationsSkin::handle_moderations).await
}

/// Runs an authorized moderation of a conversation (Mistral shape).
pub async fn chat_moderations(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::CHAT_MODERATIONS;
	let scope = media_scope(&state, &context, log, route, false);
	run_json(&state, scope, (route, MediaKind::Moderation), body, OpenAIModerationsSkin::handle_chat_moderations).await
}

fn is_streaming(body: &Map<String, Value>) -> bool {
	body.get("stream").and_then(Value::as_bool).unwrap_or(false)
}

/// Runs an authorized OpenAI-compatible decisions request.
pub async fn decisions(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::DECISIONS;
	let scope = media_scope(&state, &context, log, route, false);
	run_json(&state, scope, (route, MediaKind::Decision), body, OpenAIDecisionsSkin::handle_decisions).await
}

/// Runs an authorized System One decision request.
pub async fn systemone(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::SYSTEMONE;
	let scope = media_scope(&state, &context, log, route, false);
	run_json(&state, scope, (route, MediaKind::Decision), body, SystemOneSkin::handle_systemone).await
}

/// Runs an authorized OpenAI-compatible image generation request.
pub async fn image_generations(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::IMAGE_GENERATIONS;
	let scope = media_scope(&state, &context, log, route, false);
	run_json(&state, scope, (route, MediaKind::Image { images: 0 }), body, OpenAIImagesSkin::handle_generations).await
}

/// Runs an authorized OpenAI-compatible text to speech request.
pub async fn speech(
	State(state): State<Arc<JobState>>,
	Extension(context): Extension<GatewayAuthContext>,
	Extension(log): Extension<RequestLogContext>,
	SkinAwareJson(body): SkinAwareJson<Map<String, Value>>,
) -> Response {
	let route = GatewayRoute::SPEECH;
	let streaming = body.get("stream_format").and_then(Value::as_str) == Some("sse");
	let scope = media_scope(&state, &context, log, route, streaming);
	run_json(&state, scope, (route, MediaKind::Speech), body, OpenAIAudioSkin::handle_speech).await
}

/// Runs an authorized OpenAI-compatible multipart image edit request.
pub async fn image_edits(State(state): State<Arc<JobState>>, Extension(context): Extension<GatewayAuthContext>, Extension(log): Extension<RequestLogContext>, request: Request) -> Response {
	let route = GatewayRoute::IMAGE_EDITS;
	let form = match GatewayForm::read(request).await {
		Ok(form) => form,
		Err(error) => return invalid_form(error),
	};
	let scope = media_scope(&state, &context, log, route, false);
	run_image_edit(&state, scope, form).await
}

/// Runs an authorized OpenAI-compatible multipart transcription request.
pub async fn transcriptions(State(state): State<Arc<JobState>>, Extension(context): Extension<GatewayAuthContext>, Extension(log): Extension<RequestLogContext>, request: Request) -> Response {
	transcribe(&state, &context, log, GatewayRoute::TRANSCRIPTIONS, request).await
}

/// Runs an authorized OpenAI-compatible multipart translation request.
pub async fn translations(State(state): State<Arc<JobState>>, Extension(context): Extension<GatewayAuthContext>, Extension(log): Extension<RequestLogContext>, request: Request) -> Response {
	transcribe(&state, &context, log, GatewayRoute::TRANSLATIONS, request).await
}

async fn transcribe(state: &JobState, context: &GatewayAuthContext, log: RequestLogContext, route: GatewayRoute, request: Request) -> Response {
	let form = match GatewayForm::read(request).await {
		Ok(form) => form,
		Err(error) => return invalid_form(error),
	};
	let (_, audio_bytes) = form.files(&AUDIO_FILES);
	let streaming = form.text("stream").is_some_and(|stream| stream.trim() == "true");
	let scope = media_scope(state, context, log, route, streaming);
	let kind = (route, MediaKind::Transcription { audio_bytes });
	if route.path == GatewayRoute::TRANSLATIONS.path {
		run_form(state, scope, kind, (form, &AUDIO_FILES), OpenAIAudioSkin::handle_translations).await
	} else {
		run_form(state, scope, kind, (form, &AUDIO_FILES), OpenAIAudioSkin::handle_transcriptions).await
	}
}

fn invalid_form(error: GatewayFormError) -> Response {
	error_response(error.status, error.message, "invalid_request_error", "invalid_request_body")
}
