use schemars::JsonSchema;
use serde::Deserialize;
use std::collections::BTreeMap;

/// Texts of the application that differ from the usual ones, by the key the settings pages show for them, such as
/// `chat.welcome.title`.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct TranslationsSection {
	#[schemars(inner(length(min = 1)))]
	pub en: BTreeMap<String, String>,
	#[schemars(inner(length(min = 1)))]
	pub de: BTreeMap<String, String>,
}
