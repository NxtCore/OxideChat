use serde_json::Value;

const MAX_UI_STATE_BYTES: usize = 32 * 1024;
const MAX_UI_STATE_KEYS: usize = 128;
const MAX_UI_STATE_DEPTH: usize = 6;
const BLOCKED_STATE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

/// Concise system prompt instructions added to web chat turns whose model has interactive UI turned on.
pub const INTERACTIVE_UI_PROMPT: &str = r#"You may include native interactive UI components mixed with Markdown when an interactive widget, calculator, chart, table or form genuinely helps answer the user. Use plain Markdown when text is clearer.

Components (PascalCase, self-contained, never inside code fences):
- <State key={value} ... /> declares initial reactive state (numbers, strings, booleans, arrays, objects).
- Layout & text: <Box direction="column|row" gap="sm|md|lg" columns={1..4} wrap padded bordered>, <Card title="..." description="...">, <Heading level={1..4}>, <Text variant="default|muted|lead|mono|success|warning|destructive" size="xs|sm|md|lg" bold>, <Badge variant="default|secondary|outline|destructive">, <Metric label="..." value={expr} detail="..." />, <Divider />, <Tabs defaultValue="..." bind="..."><Tab value="..." label="...">...</Tab></Tabs>
- Data: <Table columns={[...]} rows={[...]} sortable />, <Chart type="bar|line|area|horizontal" data={[...]} xKey="label" yKeys={["value"]} title="..." unit="..." />
- Inputs & actions: <Slider bind="key" label="..." min={0} max={100} step={1} prefix="" suffix="" />, <Checkbox bind="key" label="..." description="..." />, <Select bind="key" label="..." options={[...]} placeholder="..." />, <Input bind="key" label="..." type="text|number|email|date" placeholder="..." multiline />, <Button label="..." variant="default|secondary|outline|ghost|destructive" set="key = expr" action="name" prompt="..." payload={{...}} />, <Form action="name" submitLabel="..." resetLabel="...">...</Form>

Expressions in {expr} read state keys and pure helpers (round, floor, ceil, abs, min, max, pow, sqrt, clamp, fixed, currency, percent, len, sum, avg, range, includes, join, lower, upper, trim). Use set="k = expr" on Button for local state updates without a model call, and action/prompt/payload on Button or Form to send the user's choice back to you."#;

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
