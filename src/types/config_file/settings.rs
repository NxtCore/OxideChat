#![expect(dead_code, reason = "startup applies these settings once it loads the file")]

use crate::i18n::Language;
use crate::types::providers::ProviderKind;
use crate::types::{MAX_INSTANCE_NAME_CHARS, MAX_STARTER_LEN, MAX_STARTERS, SubagentSettings, TemporaryChatSettings, ThemeCssVars, deserialize_nullable_field};
use schemars::JsonSchema;
use serde::Deserialize;
use std::collections::BTreeMap;

/// General settings of the installation. Settings that are left out stay under the control of the settings pages.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct SettingsSection {
	#[schemars(with = "InstanceSection")]
	pub instance: Option<InstanceSection>,
	/// Language of users who did not choose one.
	#[schemars(with = "Language")]
	pub language: Option<Language>,
	/// Colours of users who did not choose a theme, as CSS variables.
	#[schemars(with = "ThemeCssVars")]
	pub default_theme: Option<ThemeCssVars>,
	/// Model of new chats, as `<provider>/<model>`; `null` sets none.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	pub default_model: Option<Option<String>>,
	/// Conversation starters of new chats; `null` shows the built-in ones, an empty list none.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	#[schemars(length(max = MAX_STARTERS), inner(length(min = 1, max = MAX_STARTER_LEN)))]
	pub default_starters: Option<Option<Vec<String>>>,
	#[schemars(with = "RegistrationSection")]
	pub registration: Option<RegistrationSection>,
	#[schemars(with = "StorageSection")]
	pub storage: Option<StorageSection>,
	#[schemars(with = "AttachmentsSection")]
	pub attachments: Option<AttachmentsSection>,
	#[schemars(with = "TemporaryChatsSection")]
	pub temporary_chats: Option<TemporaryChatsSection>,
	#[schemars(with = "TitleGenerationSection")]
	pub title_generation: Option<TitleGenerationSection>,
	#[schemars(with = "SubagentsSection")]
	pub subagents: Option<SubagentsSection>,
	#[schemars(with = "InteractiveUiSection")]
	pub interactive_ui: Option<InteractiveUiSection>,
	#[schemars(with = "ImagesSection")]
	pub images: Option<ImagesSection>,
	#[schemars(with = "ProviderRoutingSection")]
	pub provider_routing: Option<ProviderRoutingSection>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct InstanceSection {
	/// Name shown instead of `OxideChat`; `null` restores it.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	#[schemars(length(max = MAX_INSTANCE_NAME_CHARS))]
	pub name: Option<Option<String>>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct RegistrationSection {
	/// Whether visitors may sign up with email and password.
	#[schemars(with = "bool")]
	pub enabled: Option<bool>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct StorageSection {
	/// Most storage one user's files may take, in MiB; `null` means no limit.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	#[schemars(range(min = 1, max = u32::MAX))]
	pub quota_mb: Option<Option<u32>>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct AttachmentsSection {
	/// Send original PDFs to models that read them instead of only their text.
	#[schemars(with = "bool")]
	pub native_pdf: Option<bool>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct TemporaryChatsSection {
	/// Hours after the last message until a temporary chat is deleted.
	#[schemars(with = "u32", range(min = 1, max = TemporaryChatSettings::MAX_HOURS))]
	pub retention_hours: Option<u32>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct TitleGenerationSection {
	/// Whether a model writes chat titles.
	#[schemars(with = "bool")]
	pub enabled: Option<bool>,
	/// Model that writes the titles, as `<provider>/<model>`; `null` uses the chat's model.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	pub model: Option<Option<String>>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct SubagentsSection {
	/// How many subagents of one turn may run at once.
	#[schemars(with = "u32", range(min = 1, max = SubagentSettings::MAX_CONCURRENT))]
	pub max_concurrent: Option<u32>,
	/// How many subagents one turn may start.
	#[schemars(with = "u32", range(min = 1, max = SubagentSettings::MAX_PER_TURN))]
	pub max_per_turn: Option<u32>,
	/// Model of subagents without a choice, as `<provider>/<model>`; `null` uses the chat's model.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	pub default_model: Option<Option<String>>,
	/// Title subagent chats with a billed request instead of their shortened task.
	#[schemars(with = "bool")]
	pub generate_titles: Option<bool>,
}

/// Where answers may contain interactive elements.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct InteractiveUiSection {
	/// Every chat model.
	#[schemars(with = "bool")]
	pub all_models: Option<bool>,
	/// Every chat model of these providers.
	#[schemars(with = "Vec<String>")]
	pub providers: Option<Vec<String>>,
	/// These models, as `<provider>/<model>`.
	#[schemars(with = "Vec<String>")]
	pub models: Option<Vec<String>>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ImagesSection {
	/// Whether the Images page is on.
	#[schemars(with = "bool")]
	pub enabled: Option<bool>,
}

/// How requests reach the upstream providers of routing providers such as `OpenRouter`.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ProviderRoutingSection {
	/// Whether users may choose the upstream provider in a chat.
	#[schemars(with = "bool")]
	pub selector_enabled: Option<bool>,
	/// The only upstream providers requests may reach, per provider kind; a kind that is left out is not restricted.
	#[schemars(with = "BTreeMap<ProviderKind, Vec<String>>")]
	pub allowed_providers: Option<BTreeMap<ProviderKind, Vec<String>>>,
}
