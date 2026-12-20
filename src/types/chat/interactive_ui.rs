use crate::types::models::Model;
use crate::types::route_pins::RoutePin;
use omniference::types::{ChatRequestIR, ContentPart, Role};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

const MAX_UI_STATE_BYTES: usize = 32 * 1024;
const MAX_UI_STATE_KEYS: usize = 128;
const MAX_UI_STATE_DEPTH: usize = 6;
const BLOCKED_STATE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

/// System prompt added to web chat turns whose model has interactive UI turned on, generated from the frontend component registry by `bun run interactive-ui:prompt`.
pub const INTERACTIVE_UI_PROMPT: &str = include_str!("interactive_ui_prompts/core.md");

/// Removes the interactive UI instructions, which web chat appends last to its system message, from a request that a
/// guard reroute or pin sends to a model outside the interactive UI scope.
pub fn drop_interactive_ui_prompt(request: &mut ChatRequestIR) {
	let Some(message) = request.messages.first_mut().filter(|message| matches!(message.role, Role::System)) else {
		return;
	};
	let Some(ContentPart::Text(text)) = message.parts.first_mut() else {
		return;
	};
	if text == INTERACTIVE_UI_PROMPT {
		request.messages.remove(0);
	} else if let Some(rest) = text.strip_suffix(INTERACTIVE_UI_PROMPT) {
		*text = rest.trim_end().to_owned();
	}
}

/// The provider that marks an answer of `chat_id` as interactive: a chat that a guard rule pinned is answered by the
/// pinned model, which must be in the interactive UI scope itself, so its provider replaces `provider_id`.
///
/// # Errors
///
/// Returns the database error when the pin or its model cannot be read.
pub async fn served_interactive_provider(pool: &PgPool, chat_id: &Uuid, provider_id: Option<Uuid>) -> Result<Option<Uuid>, sqlx::Error> {
	if provider_id.is_none() {
		return Ok(None);
	}
	let Some(pin) = RoutePin::guard_for_chat(pool, chat_id).await? else {
		return Ok(provider_id);
	};
	let Some(model_id) = pin.model_id else {
		return Ok(None);
	};
	let scope = crate::config::Config::get().interactive_ui();
	Ok(Model::find_by_id(pool, &model_id).await?.filter(|model| scope.applies_to(&model.provider_id, &model.id)).map(|model| model.provider_id))
}

/// Returns whether `value` is a valid message `ui_state` payload: a JSON object within size, key and depth limits and free of prototype-polluting keys.
#[must_use]
pub fn validate_ui_state(value: &Value) -> bool {
	let Some(map) = value.as_object() else {
		return false;
	};
	if map.len() > MAX_UI_STATE_KEYS {
		return false;
	}
	if !check_depth_and_keys(value, 0) {
		return false;
	}
	serde_json::to_vec(value).is_ok_and(|bytes| bytes.len() <= MAX_UI_STATE_BYTES)
}

fn check_depth_and_keys(value: &Value, depth: usize) -> bool {
	if depth > MAX_UI_STATE_DEPTH {
		return false;
	}
	match value {
		Value::Object(map) => {
			if map.len() > MAX_UI_STATE_KEYS {
				return false;
			}
			map.iter()
				.all(|(k, v)| !BLOCKED_STATE_KEYS.contains(&k.as_str()) && k.len() <= 128 && check_depth_and_keys(v, depth + 1))
		}
		Value::Array(items) => items.len() <= MAX_UI_STATE_KEYS && items.iter().all(|v| check_depth_and_keys(v, depth + 1)),
		Value::String(s) => s.len() <= MAX_UI_STATE_BYTES,
		Value::Number(_) | Value::Bool(_) | Value::Null => true,
	}
}
