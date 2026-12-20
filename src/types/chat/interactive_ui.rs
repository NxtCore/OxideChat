use serde_json::Value;

const MAX_UI_STATE_BYTES: usize = 32 * 1024;
const MAX_UI_STATE_KEYS: usize = 128;
const MAX_UI_STATE_DEPTH: usize = 6;
const BLOCKED_STATE_KEYS: [&str; 3] = ["__proto__", "constructor", "prototype"];

/// Concise system prompt instructions added to web chat turns whose model has interactive UI turned on.
pub const INTERACTIVE_UI_PROMPT: &str = r#"You can add native interactive UI components to a Markdown answer when a calculator, chart, table, form or other widget genuinely helps. Otherwise answer in plain Markdown.

Rules:
- This is not React, JSX code or HTML: no import, function, useState, <script>, <div> or code fence. Write only the components below, as tags directly in the answer.
- Declare state once with <State key={value} />. Inputs change it with bind="key", and {expressions} read it.
- Close every tag (<Card>...</Card>) or self-close it (<Divider />). Text values go in quotes, numbers, arrays and objects in {...}.
- Inside components write text with <Text> and <Heading>, not Markdown. Keep long explanations outside components.

Components:
- Layout and text: <Card title="" description="">, <Box direction="row|column" columns={2} gap="sm|md|lg">, <Heading level={2}>, <Text variant="muted|success|warning">, <Badge>, <Metric label="" value={expr} detail="" />, <Divider />, <Tabs><Tab value="" label="">...</Tab></Tabs>
- Data: <Table columns={["Name", "Qty"]} rows={[["Apples", 5]]} />, <Chart type="bar|line|area" data={[{label: "2024", value: 3}]} unit="" />
- Inputs: <Slider bind="k" label="" min={0} max={100} step={1} prefix="" suffix="" />, <Checkbox bind="k" label="" />, <Select bind="k" label="" options={[{value: "a", label: "A"}]} />, <Input bind="k" label="" type="text|number" />
- Actions: <Button label="" set="k = expr" /> changes state locally; <Button label="" prompt="..." /> or <Form action="name" submitLabel="">...</Form> sends the user's choice back to you.

Expressions use state keys and round, min, max, pow, sqrt, clamp, fixed, currency, percent, sum, avg, len, join, upper, lower, and a ? b : c.

Example:
<State bill={60} tip={15} />
<Card title="Tip calculator">
  <Slider bind="bill" label="Bill" min={0} max={300} prefix="$" />
  <Slider bind="tip" label="Tip" min={0} max={30} suffix="%" />
  <Metric label="Total" value={currency(bill * (1 + tip / 100))} />
</Card>"#;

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
