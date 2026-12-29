use super::estimate::{holds_json, respells};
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
	pub(crate) messages: Vec<Message>,
	/// Whether the provider may read a prompt from the request that a rule cannot.
	pub(crate) unreadable: bool,
	fields: Map<String, Value>,
}

impl PromptFields {
	/// The fields of an image, video or text completion request; `None` for every other kind.
	#[must_use]
	pub fn of(kind: MediaKind, fields: &Map<String, Value>) -> Option<Self> {
		let (messages, unreadable) = match kind {
			MediaKind::Image { .. } => (fields.get("prompt").and_then(Value::as_str).and_then(prompt_message).into_iter().collect(), false),
			MediaKind::Video => video_messages(fields),
			MediaKind::Completion => completion_messages(fields),
			_ => return None,
		};
		Some(Self {
			messages,
			unreadable,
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
		let Some(guard) = crate::ai::guard() else { return Ok(()) };
		if self.unreadable {
			guard.refuse_unreadable(&metadata).await?;
		}
		guard.check_messages(&self.messages, &metadata).await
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
			if self.unreadable {
				guard.refuse_unreadable(&metadata).await?;
			}
			guard.check_prompt_target(&self.messages, &metadata).await?;
		}
		image_routing_field(&state.db, &inference.provider_kind, &metadata, &self.fields).await
	}
}

/// Every text under a name with `prompt` in it, also in the provider options `OpenRouter` hands on, in objects a form
/// sends as JSON text and in fields it gives twice, and whether such a text cannot be read, which a lenient server may.
fn video_messages(fields: &Map<String, Value>) -> (Vec<Message>, bool) {
	let mut texts = Vec::new();
	let readable = fields.iter().fold(true, |readable, (name, value)| prompt_texts(value, is_prompt(name), &mut texts) & readable);
	(texts.iter().filter_map(|text| prompt_message(text)).collect(), !readable)
}

fn is_prompt(name: &str) -> bool {
	name.to_ascii_lowercase().contains("prompt")
}

/// Collects the prompts in `value`; `false` when it holds JSON text that cannot be read.
fn prompt_texts(value: &Value, prompt: bool, texts: &mut Vec<String>) -> bool {
	match value {
		Value::String(text) if prompt => {
			texts.push(text.clone());
			true
		}
		Value::String(text) if holds_json(text) => serde_json::from_str(text).is_ok_and(|value| prompt_texts(&value, false, texts)),
		Value::Array(items) => items.iter().fold(true, |readable, item| prompt_texts(item, prompt, texts) & readable),
		Value::Object(fields) => fields.iter().fold(true, |readable, (name, value)| prompt_texts(value, prompt || is_prompt(name), texts) & readable),
		_ => true,
	}
}

/// Fields of a text completion that hold settings, uploads or embeddings. Text in any other field may reach the model,
/// such as `KoboldCpp`'s `memory`.
const COMPLETION_OPTIONS: [&str; 12] =
	["model", "stop", "user", "service_tier", "provider", "allowed_providers", "safety_identifier", "prompt_cache_key", "metadata", "images", "audio", "prompt_embeds"];

/// Every text of a completion a server may know under a name of its own as user messages, and whether it may also hold
/// a prompt that cannot be read: one that is not text, such as token IDs or embeddings, or one in a chat's `messages`,
/// which some servers take on this route too, or under a name whose case only a lenient server reads.
fn completion_messages(fields: &Map<String, Value>) -> (Vec<Message>, bool) {
	const PROMPTS: [&str; 4] = ["prompt", "suffix", "prompt_embeds", "messages"];
	const UNREADABLE: [&str; 6] = ["prompt_embeds", "messages", "prompt_token_ids", "prompt_ids", "input_ids", "tokens"];
	let given = |name: &str| fields.get(name).filter(|value| !value.is_null());
	let is_text = |value: &Value| match value {
		Value::Array(prompts) => prompts.iter().all(Value::is_string),
		prompt => prompt.is_string(),
	};
	let unreadable = fields.keys().any(|name| respells(name, &PROMPTS) || respells(name, &UNREADABLE))
		|| UNREADABLE.iter().any(|name| given(name).is_some())
		|| !given("prompt").is_some_and(is_text)
		|| given("suffix").is_some_and(|suffix| !suffix.is_string());
	let mut texts = Vec::new();
	fields.iter().filter(|(name, _)| !COMPLETION_OPTIONS.contains(&name.as_str())).for_each(|(_, value)| collect_texts(value, &mut texts));
	(texts.into_iter().filter_map(prompt_message).collect(), unreadable)
}

fn collect_texts<'a>(value: &'a Value, texts: &mut Vec<&'a str>) {
	match value {
		Value::String(text) => texts.push(text),
		Value::Array(items) => items.iter().for_each(|item| collect_texts(item, texts)),
		Value::Object(fields) => fields.values().for_each(|value| collect_texts(value, texts)),
		_ => {}
	}
}
