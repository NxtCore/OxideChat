use super::CreateToolFunctionRequest;
use serde::Deserialize;
use serde_json::Value;
use sqlx::PgConnection;
use std::collections::HashMap;

/// The built-in tools by their `builtin_id`, as the settings pages create them. A text that starts with `$` is the key of
/// its translation.
const DEFINITIONS: &str = include_str!("builtin.json");

/// A tool that the server runs itself.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BuiltinTool {
	WebSearch,
	ImageGeneration,
	Agents,
	Knowledge,
}

/// What a built-in tool is stored with.
#[derive(Debug, Deserialize)]
pub struct BuiltinDefinition {
	pub name: String,
	pub display_name: String,
	pub description: String,
	/// False for tools the admin test cannot run.
	pub can_test: bool,
	pub functions: Vec<CreateToolFunctionRequest>,
	pub settings_schema: Value,
}

impl BuiltinTool {
	/// The `builtin_id` in the tool's `source_config`.
	#[must_use]
	pub const fn id(self) -> &'static str {
		match self {
			Self::WebSearch => "websearch",
			Self::ImageGeneration => "imagegen",
			Self::Agents => "agents",
			Self::Knowledge => "knowledge",
		}
	}

	/// The tool with its texts in `language`, read from the database because the server may not have loaded them yet.
	///
	/// # Errors
	/// Returns a database error when the query fails or the definitions of this release are broken.
	pub async fn definition(self, connection: &mut PgConnection, language: &str) -> Result<BuiltinDefinition, sqlx::Error> {
		let broken = |error: serde_json::Error| sqlx::Error::Protocol(format!("the definitions of the built-in tools are broken: {error}"));
		let mut definitions: HashMap<String, Value> = serde_json::from_str(DEFINITIONS).map_err(broken)?;
		let mut definition = definitions.remove(self.id()).unwrap_or_default();
		let mut keys = Vec::new();
		each_text(&mut definition, &mut |text| keys.extend(text.strip_prefix('$').map(str::to_owned)));
		let rows: Vec<(String, String)> = sqlx::query_as("SELECT key_path, value FROM i18n_translations WHERE language = $1 AND key_path = ANY($2)")
			.bind(language)
			.bind(&keys)
			.fetch_all(connection)
			.await?;
		let texts: HashMap<String, String> = rows.into_iter().collect();
		each_text(&mut definition, &mut |text| {
			if let Some(key) = text.strip_prefix('$') {
				*text = texts.get(key).cloned().unwrap_or_else(|| key.to_owned());
			}
		});
		serde_json::from_value(definition).map_err(broken)
	}
}

fn each_text(value: &mut Value, visit: &mut impl FnMut(&mut String)) {
	match value {
		Value::String(text) => visit(text),
		Value::Array(items) => items.iter_mut().for_each(|item| each_text(item, visit)),
		Value::Object(fields) => fields.values_mut().for_each(|field| each_text(field, visit)),
		_ => {}
	}
}
