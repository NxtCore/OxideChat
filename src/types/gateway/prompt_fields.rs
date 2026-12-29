use super::{GatewayInference, GatewayRun, MediaKind, request_metadata};
use crate::types::guard::prompt_message;
use crate::types::{JobState, image_routing_field};
use omniference::adapters::AdapterError;
use omniference::skins::SkinRequestMetadata;
use omniference::types::Message;
use serde_json::{Map, Value};
use uuid::Uuid;

/// The request field that keeps a request to the allowed upstream providers, by name.
pub type RoutingField = (&'static str, Value);

/// What the guard and the provider allowlist read from an image, video or text completion request, which skips the engine's middlewares.
pub struct PromptFields {
	messages: Vec<Message>,
	fields: Map<String, Value>,
}

impl PromptFields {
	/// The fields of an image, video or text completion request; `None` for every other kind.
	#[must_use]
	pub fn of(kind: MediaKind, fields: &Map<String, Value>) -> Option<Self> {
		let messages = match kind {
			MediaKind::Image { .. } | MediaKind::Video => fields.get("prompt").and_then(Value::as_str).and_then(prompt_message).into_iter().collect(),
			MediaKind::Completion => completion_messages(fields),
			_ => return None,
		};
		Some(Self {
			messages,
			fields: ["provider", "allowed_providers"].iter().filter_map(|name| Some(((*name).to_owned(), fields.get(*name)?.clone()))).collect(),
		})
	}

	/// Checks the prompt once, before any target is tried, like the guard in front of a chat's fallback: its refusal
	/// answers the request.
	///
	/// # Errors
	///
	/// Returns the refusal to answer with.
	pub async fn check(&self, run: &GatewayRun<'_>, inference: &GatewayInference) -> Result<(), AdapterError> {
		let SkinRequestMetadata(metadata) = request_metadata(run, inference);
		match crate::ai::guard() {
			Some(guard) => guard.check_messages(&self.messages, &metadata).await,
			None => Ok(()),
		}
	}

	/// The routing field to send to the target of `inference`. A target other than the `admitted` one is checked by the
	/// guard rules assigned to it first.
	///
	/// # Errors
	///
	/// Returns why this target may not take the request; another one still may.
	pub async fn admit(&self, state: &JobState, run: &GatewayRun<'_>, inference: &GatewayInference, admitted: &Uuid) -> Result<Option<RoutingField>, AdapterError> {
		let SkinRequestMetadata(metadata) = request_metadata(run, inference);
		if inference.model_id != *admitted
			&& let Some(guard) = crate::ai::guard()
		{
			guard.check_prompt_target(&self.messages, &metadata).await?;
		}
		image_routing_field(&state.db, &inference.provider_kind, &metadata, &self.fields).await
	}
}

/// The prompts and the suffix as user messages. Prompts of token IDs are passed on as the numbers they are, which a rule
/// cannot read but its model still sees.
fn completion_messages(fields: &Map<String, Value>) -> Vec<Message> {
	let prompts = match fields.get("prompt") {
		Some(Value::Array(prompts)) if prompts.iter().all(Value::is_string) => prompts.iter().collect(),
		prompt => prompt.into_iter().collect::<Vec<_>>(),
	};
	prompts
		.into_iter()
		.chain(fields.get("suffix"))
		.filter(|text| !text.is_null())
		.filter_map(|text| text.as_str().map_or_else(|| prompt_message(&text.to_string()), prompt_message))
		.collect()
}
