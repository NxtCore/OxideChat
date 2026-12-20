use serde_json::Value;

const MAX_UI_STATE_BYTES: usize = 32 * 1024;
const MAX_UI_STATE_KEYS: usize = 128;
const MAX_UI_STATE_DEPTH: usize = 6;
const BLOCKED_STATE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

/// System prompt added to web chat turns whose model has interactive UI turned on, generated from the frontend component registry by `bun run interactive-ui:prompt`.
pub const INTERACTIVE_UI_PROMPT: &str = include_str!("interactive_ui_prompts/core.md");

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
