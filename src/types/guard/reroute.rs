//! Rerouting: a matching rule sends the request to a chat model chosen by the rule instead.

use super::GuardError;
use crate::types::models::Model;
use crate::types::rag::{ModelKind, RagError, model_kind, model_ref};
use omniference::types::ChatRequestIR;
use sqlx::PgPool;
use uuid::Uuid;

/// Metadata key naming the model a rerouted request was meant for; the request log and usage keep it.
pub const ROUTED_FROM_METADATA_KEY: &str = "oxide_routed_from_model_id";

async fn target(pool: &PgPool, model_id: &Uuid) -> Result<ModelKind, GuardError> {
	let kind = model_kind(pool, model_id).await.map_err(|error| match error {
		RagError::Database(error) => GuardError::Database(error),
		_ => GuardError::RouteModelUnavailable,
	})?;
	if kind.model_type != "chat" {
		return Err(GuardError::RouteModelUnavailable);
	}
	Ok(kind)
}

/// Checks that requests may be rerouted to `model_id`: an enabled chat model of an enabled provider.
///
/// # Errors
///
/// `RouteModelUnavailable` otherwise, or the database error.
pub async fn check_target(pool: &PgPool, model_id: &Uuid) -> Result<(), GuardError> {
	target(pool, model_id).await.map(|_| ())
}

/// Sends `request` to `model_id` instead. The client's original body is dropped, since it names the first model and
/// may only be forwarded unchanged to that model's provider, and so is the provider routing chosen for it; the
/// routing middleware applies the allowlists of the new model next.
///
/// # Errors
///
/// `RouteModelUnavailable` when the target can no longer be used, or the database error.
pub async fn reroute(pool: &PgPool, request: &mut ChatRequestIR, model_id: &Uuid) -> Result<Model, GuardError> {
	let kind = target(pool, model_id).await?;
	request.model = model_ref(&kind.model, &kind.provider).await.map_err(|_| GuardError::RouteModelUnavailable)?;
	if let Some(original) = request.metadata.insert("oxide_model_id".to_string(), kind.model.id.to_string()) {
		request.metadata.entry(ROUTED_FROM_METADATA_KEY.to_string()).or_insert(original);
	}
	request.metadata.insert(crate::types::PROVIDER_ID_METADATA_KEY.to_string(), kind.provider.id.to_string());
	request.metadata.remove(crate::types::PROVIDER_KIND_METADATA_KEY);
	request.openai_chat_request = None;
	request.openai_responses_request = None;
	request.anthropic_messages_request = None;
	request.provider_routing = None;
	if !crate::config::Config::get().interactive_ui().applies_to(&kind.provider.id, &kind.model.id) {
		crate::types::drop_interactive_ui_prompt(request);
	}
	Ok(kind.model)
}
