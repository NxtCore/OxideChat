use super::estimate::folded_name;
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
	/// `None` when the provider may read a prompt from the request that a rule cannot.
	pub(crate) messages: Option<Vec<Message>>,
	fields: Map<String, Value>,
}

impl PromptFields {
	/// The fields of an image, video or text completion request; `None` for every other kind.
	#[must_use]
	pub fn of(kind: MediaKind, fields: &Map<String, Value>) -> Option<Self> {
		let messages = match kind {
			MediaKind::Image { .. } => Some(text_messages(fields, &["prompt"])),
			MediaKind::Video => Some(video_messages(fields)),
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
		match (crate::ai::guard(), &self.messages) {
			(Some(guard), Some(messages)) => guard.check_messages(messages, &metadata).await,
			(Some(guard), None) => guard.refuse_unreadable(&metadata).await,
			(None, _) => Ok(()),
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
			match &self.messages {
				Some(messages) => guard.check_prompt_target(messages, &metadata).await?,
				None => guard.refuse_unreadable(&metadata).await?,
			}
		}
		image_routing_field(&state.db, &inference.provider_kind, &metadata, &self.fields).await
	}
}

fn text_messages(fields: &Map<String, Value>, names: &[&str]) -> Vec<Message> {
	names.iter().filter_map(|name| fields.get(*name)?.as_str().and_then(prompt_message)).collect()
}

/// Every text under a name with `prompt` in it, also in the provider options `OpenRouter` hands on, in objects a form
/// sends as JSON text and in fields it gives twice.
fn video_messages(fields: &Map<String, Value>) -> Vec<Message> {
	let mut texts = Vec::new();
	fields.iter().for_each(|(name, value)| prompt_texts(value, is_prompt(name), &mut texts));
	texts.iter().filter_map(|text| prompt_message(text)).collect()
}

fn is_prompt(name: &str) -> bool {
	name.to_ascii_lowercase().contains("prompt")
}

fn prompt_texts(value: &Value, prompt: bool, texts: &mut Vec<String>) {
	match value {
		Value::String(text) if prompt => texts.push(text.clone()),
		Value::String(text) if text.trim_start().starts_with(['{', '[']) => {
			if let Ok(value) = serde_json::from_str(text) {
				prompt_texts(&value, false, texts);
			}
		}
		Value::Array(items) => items.iter().for_each(|item| prompt_texts(item, prompt, texts)),
		Value::Object(fields) => fields.iter().for_each(|(name, value)| prompt_texts(value, prompt || is_prompt(name), texts)),
		_ => {}
	}
}

/// Fields of a text completion that hold settings or uploads. Text in any other field may reach the model, such as
/// `KoboldCpp`'s `memory`.
const COMPLETION_OPTIONS: [&str; 12] =
	["model", "prompt", "stop", "user", "service_tier", "provider", "allowed_providers", "safety_identifier", "prompt_cache_key", "metadata", "images", "audio"];

/// The prompts, the suffix and every text a server may know under a name of its own as user messages; `None` when a prompt is not text, such as token IDs or embeddings, or
/// is sent in a chat's `messages`, which some servers take on this route too, or under a name whose case only a lenient
/// server reads.
fn completion_messages(fields: &Map<String, Value>) -> Option<Vec<Message>> {
	const PROMPTS: [&str; 4] = ["prompt", "suffix", "prompt_embeds", "messages"];
	if fields.keys().any(|name| PROMPTS.iter().any(|known| name != known && folded_name(name) == *known)) || !fields.contains_key("prompt") {
		return None;
	}
	let given = |name: &str| fields.get(name).filter(|value| !value.is_null());
	if given("suffix").is_some_and(|suffix| !suffix.is_string()) || given("prompt_embeds").is_some() || given("messages").is_some() {
		return None;
	}
	let prompts = match given("prompt") {
		Some(Value::Array(prompts)) => prompts.iter().collect(),
		prompt => prompt.into_iter().collect::<Vec<_>>(),
	};
	let mut texts = prompts.into_iter().map(Value::as_str).collect::<Option<Vec<_>>>()?;
	fields.iter().filter(|(name, _)| !COMPLETION_OPTIONS.contains(&name.as_str())).for_each(|(_, value)| collect_texts(value, &mut texts));
	Some(texts.into_iter().filter_map(prompt_message).collect())
}

fn collect_texts<'a>(value: &'a Value, texts: &mut Vec<&'a str>) {
	match value {
		Value::String(text) => texts.push(text),
		Value::Array(items) => items.iter().for_each(|item| collect_texts(item, texts)),
		Value::Object(fields) => fields.values().for_each(|value| collect_texts(value, texts)),
		_ => {}
	}
}
