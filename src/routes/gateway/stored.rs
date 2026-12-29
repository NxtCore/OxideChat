//! Stored responses, conversations and video jobs: their IDs name no model, so [`ProviderObject`] says which provider keeps an
//! object and whether the calling key may use it. These calls run no inference; like token counts they are free, use up
//! only request limits and are not logged.

use super::tokens::guard_refusal;
use crate::ai;
use crate::types::{
	spawn_store, GatewayAuthContext, GatewayProviderModel, GatewayRoute, JobState, ObjectKeeper, ObjectKind, ProviderObject, REQUEST_ID_METADATA_KEY,
	RequestLogContext, error_response, translation,
};
use crate::utils::gateway_limits;
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use omniference::adapters::InferenceError;
use omniference::skins::{OpenAIErrorHandler, OpenAIResponsesSkin, OpenAIStoredSkin, Skin, SkinContext, SkinErrorHandler, SkinRequestMetadata};
use omniference::types::{Message, ModelRef, Protocol, StoredCall};
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::Arc;
use uuid::Uuid;

/// Names the provider that keeps a new conversation, when the key's team can use several that do.
pub const PROVIDER_HEADER: &str = "x-oxide-provider";

/// Runs an authorized call on a stored response, a conversation or a video job.
pub async fn run_stored(state: &Arc<JobState>, (context, log): (&GatewayAuthContext, RequestLogContext), headers: &HeaderMap, call: StoredCall) -> Response {
	let route = match ObjectKind::of(&call) {
		ObjectKind::Response => GatewayRoute::STORED_RESPONSES,
		ObjectKind::Conversation => GatewayRoute::CONVERSATIONS,
		ObjectKind::Video => GatewayRoute::VIDEO_JOBS,
	};
	gateway_limits::run_limited(state, context, route, Ok(0), |_| async {
		if let Some(refusal) = refused_items(context, log, route, &call).await {
			return refusal;
		}
		let answer = match call.path.first().cloned() {
			Some(object_id) => call_object(state, context, &object_id, call).await,
			None => create_conversation(state, context, headers, call).await,
		};
		answer.unwrap_or_else(|error| {
			tracing::error!(%error, "failed to look up a stored provider object");
			error_response(StatusCode::INTERNAL_SERVER_ERROR, translation("gateway.errors.stored_lookup"), "server_error", "internal_error")
		})
	})
	.await
}

/// The answer when an object does not exist, or belongs to someone else.
#[must_use]
pub fn unknown_object(object_id: &str) -> Response {
	let message = translation("gateway.errors.stored_not_found").replace("{id}", object_id);
	error_response(StatusCode::NOT_FOUND, message, "invalid_request_error", "not_found")
}

async fn call_object(state: &Arc<JobState>, context: &GatewayAuthContext, object_id: &str, call: StoredCall) -> anyhow::Result<Response> {
	let Some(object) = ProviderObject::find_for_key(&state.db, context, ObjectKind::of(&call), object_id).await? else {
		return Ok(unknown_object(object_id));
	};
	let cancels = call.path.get(1).is_some_and(|part| part == "cancel");
	if call.body.is_some() && !cancels && !GatewayProviderModel::providers_for_context(&state.db, context).await?.iter().any(|(id, _)| *id == object.provider_id) {
		let message = translation("gateway.errors.stored_provider_forbidden").replace("{id}", object_id);
		return Ok(error_response(StatusCode::FORBIDDEN, message, "permission_error", "provider_not_allowed"));
	}
	let deletes = call.method == Method::DELETE && call.path.len() == 1;
	// Once it is deleted, nobody can tell anymore what a job used.
	if deletes
		&& object.job.is_some()
		&& !object.clone().ends(Arc::clone(state)).await
	{
		return Ok(error_response(StatusCode::CONFLICT, translation("gateway.errors.stored_running"), "invalid_request_error", "still_running"));
	}
	let response = OpenAIStoredSkin::send(&SkinContext::with_service(ai::get().service().clone()), &object.provider_name, call).await;
	if deletes && response.status().is_success() {
		object.delete(&state.db).await?;
	}
	Ok(response)
}

async fn create_conversation(state: &Arc<JobState>, context: &GatewayAuthContext, headers: &HeaderMap, call: StoredCall) -> anyhow::Result<Response> {
	let wanted = headers.get(PROVIDER_HEADER).map(|name| String::from_utf8_lossy(name.as_bytes()));
	let mut providers = Vec::new();
	for (id, name) in GatewayProviderModel::providers_for_context(&state.db, context).await? {
		let serves = ai::registered_provider(&name).await.is_some_and(|provider| provider.route(Protocol::Conversations).is_some());
		if serves && wanted.as_ref().is_none_or(|wanted| wanted.eq_ignore_ascii_case(&name)) {
			providers.push((id, name));
		}
	}
	let [(provider_id, provider)] = &mut providers[..] else {
		let names = providers.iter().map(|(_, name)| name.as_str()).collect::<Vec<_>>().join(", ");
		let key = if providers.is_empty() { "gateway.errors.conversation_unsupported" } else { "gateway.errors.conversation_provider" };
		let message = translation(key).replace("{header}", PROVIDER_HEADER).replace("{providers}", &names);
		return Ok(error_response(StatusCode::BAD_REQUEST, message, "invalid_request_error", "provider_required"));
	};
	let (state, provider, ids) = (Arc::clone(state), std::mem::take(provider), (*provider_id, context.key_id));
	// A client that leaves must not lose a conversation the provider already keeps.
	spawn_store(async move { start_conversation(&state, &provider, ids, call).await }).await?
}

async fn start_conversation(state: &JobState, provider: &str, (provider_id, key_id): (Uuid, Uuid), call: StoredCall) -> anyhow::Result<Response> {
	let created = async { ai::get().stored(provider, call).await?.into_bytes().await }.await;
	let body = match created {
		Ok(body) => body,
		Err(error) => return Ok(OpenAIErrorHandler.handle_inference_error(&error)),
	};
	let conversation: Value = match serde_json::from_slice(&body) {
		Ok(conversation) => conversation,
		Err(error) => return Ok(OpenAIErrorHandler.handle_inference_error(&InferenceError::Upstream(error.to_string()))),
	};
	if let Some(id) = conversation["id"].as_str()
		&& let Err(error) = ProviderObject::insert(&state.db, (ObjectKind::Conversation, id), &provider_id, &key_id, None).await
	{
		discard_conversation(provider, id).await;
		return Err(error.into());
	}
	Ok(axum::Json(conversation).into_response())
}

/// Deletes a conversation that could not be stored, which nobody could reach anymore.
async fn discard_conversation(provider: &str, id: &str) {
	let call = StoredCall {
		protocol: Protocol::Conversations,
		method: Method::DELETE,
		path: vec![id.to_owned()],
		query: None,
		body: None,
	};
	if let Err(error) = ai::get().stored(provider, call).await {
		tracing::error!(%error, %provider, conversation = %id, "failed to delete a conversation that could not be stored");
	}
}

/// Items put into a conversation reach a model with the next response that names it, whose own messages no longer show
/// them, so the guard rules check them here.
async fn refused_items(context: &GatewayAuthContext, log: RequestLogContext, route: GatewayRoute, call: &StoredCall) -> Option<Response> {
	let items = call.body.as_ref()?.get("items").filter(|items| items.as_array().is_none_or(|items| !items.is_empty()) && !items.is_null())?;
	let mut metadata = BTreeMap::from([
		("oxide_api_key_id".to_owned(), context.key_id.to_string()),
		("oxide_team_id".to_owned(), context.team_id.to_string()),
		("oxide_request_type".to_owned(), route.usage_type.to_owned()),
		(REQUEST_ID_METADATA_KEY.to_owned(), log.request_id.to_string()),
	]);
	if let Some(user_id) = context.user_id {
		metadata.insert("oxide_user_id".to_owned(), user_id.to_string());
	}
	guard_refusal(&SkinRequestMetadata(metadata), async { item_messages(items) }).await
}

/// The messages of conversation items, which are Responses input items.
fn item_messages(items: &Value) -> Option<Vec<Message>> {
	let request = serde_json::from_value(json!({"model": "", "input": items})).ok()?;
	let provider = ai::catalog_provider("openai", &crate::types::providers::ProviderKind::Openai);
	let model = ModelRef {
		alias: String::new(),
		provider,
		model_id: String::new(),
		input_modalities: Vec::new(),
		output_modalities: Vec::new(),
		source_model: None,
		capabilities: Vec::new(),
		reasoning_budget: None,
	};
	OpenAIResponsesSkin::external_to_ir(request, model).ok().map(|ir| ir.messages)
}

/// The provider that keeps what a request continues, when it is known.
///
/// # Errors
///
/// Returns the refusal of a request that continues a response or conversation of someone else; all keys share the
/// provider's API key, so the provider would let it.
pub async fn keeper_of(state: &JobState, context: &GatewayAuthContext, objects: &[(ObjectKind, String)]) -> Result<Option<Uuid>, Box<Response>> {
	let mut keeper = None;
	for (kind, id) in objects {
		match ProviderObject::keeper(&state.db, context, *kind, id).await {
			Ok(ObjectKeeper::Unknown) => {}
			Ok(ObjectKeeper::Own(Some(provider_id))) => keeper = Some(provider_id),
			// Nobody has it anymore once its provider was deleted, and another one may answer without the earlier turns.
			Ok(ObjectKeeper::SomeoneElses | ObjectKeeper::Own(None)) => return Err(Box::new(unknown_object(id))),
			Err(error) => {
				tracing::error!(%error, "failed to look up the response a request continues");
				return Err(Box::new(error_response(StatusCode::INTERNAL_SERVER_ERROR, translation("gateway.errors.stored_lookup"), "server_error", "internal_error")));
			}
		}
	}
	Ok(keeper)
}
