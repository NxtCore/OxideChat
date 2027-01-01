use super::guardrails::GuardrailSettingsSection;
use crate::i18n::Language;
use crate::types::providers::ProviderKind;
use crate::types::{
	MAX_INSTANCE_NAME_CHARS, MAX_STARTER_LEN, MAX_STARTERS, ProviderRoutingSettings, SubagentSettings, TemporaryChatSettings, ThemeCssVars, deserialize_nullable_field,
	normalize_starters,
};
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
	#[schemars(with = "GuardrailSettingsSection")]
	pub guardrails: Option<GuardrailSettingsSection>,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct InstanceSection {
	/// Name shown instead of `OxideChat`; `null` restores it.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	#[schemars(length(max = MAX_INSTANCE_NAME_CHARS))]
	pub name: Option<Option<String>>,
	/// Path of the image shown as the favicon and app icon (PNG, JPEG, GIF or WebP); `null` restores the logo.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	pub icon: Option<Option<String>>,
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
	/// Teams that may use the page; `null` means everyone, an empty list no one.
	#[serde(deserialize_with = "deserialize_nullable_field")]
	pub allowed_teams: Option<Option<Vec<String>>>,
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

/// A setting of the file as `app_config` stores it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum StoredSetting {
	Text(String),
	/// The default, for which nothing is stored.
	Unset,
	/// Teams, providers, or models as `<provider>/<model>`, whose IDs are stored.
	References(Vec<String>),
}

pub type StoredSettings = BTreeMap<&'static str, StoredSetting>;

impl SettingsSection {
	/// The settings of the file by their key in `app_config`, without the icon, whose image is stored first.
	///
	/// # Errors
	/// Returns an error when a value cannot be written as JSON.
	pub fn stored(&self) -> Result<StoredSettings, serde_json::Error> {
		let mut stored = StoredSettings::new();
		text(&mut stored, "language", self.language.map(|language| language.as_str()));
		text(&mut stored, "default_theme", self.default_theme.as_ref().map(serde_json::to_string).transpose()?);
		model(&mut stored, "default_model_id", self.default_model.as_ref());
		if let Some(starters) = &self.default_starters {
			let starters = starters.as_deref().map(|starters| normalize_starters(starters).unwrap_or_default());
			text(&mut stored, "default_starters", Some(serde_json::to_string(&starters)?));
		}
		self.store_limits(&mut stored);
		self.store_chat(&mut stored);
		self.store_interactive_ui(&mut stored);
		if let Some(routing) = &self.provider_routing {
			text(&mut stored, "enable_provider_selector", routing.selector_enabled);
			if let Some(allowed) = &routing.allowed_providers {
				let settings = ProviderRoutingSettings {
					allowed_providers: allowed.clone(),
					..ProviderRoutingSettings::default()
				};
				let allowed = settings.normalized().unwrap_or(settings).allowed_providers;
				let value = if allowed.is_empty() { None } else { Some(serde_json::to_string(&allowed)?) };
				nullable(&mut stored, "allowed_upstream_providers", Some(&value));
			}
		}
		Ok(stored)
	}

	fn store_limits(&self, stored: &mut StoredSettings) {
		if let Some(instance) = &self.instance {
			nullable(stored, "instance_name", instance.name.as_ref());
		}
		text(stored, "registration_enabled", self.registration.as_ref().and_then(|registration| registration.enabled));
		if let Some(storage) = &self.storage {
			nullable(stored, "storage_quota_mb", storage.quota_mb.as_ref());
		}
		text(stored, "guard_event_retention_days", self.guardrails.as_ref().and_then(|guardrails| guardrails.event_retention_days));
		if let Some(images) = &self.images {
			text(stored, "images_enabled", images.enabled);
			if let Some(teams) = &images.allowed_teams {
				stored.insert("image_access", teams.clone().map_or(StoredSetting::Unset, StoredSetting::References));
			}
		}
	}

	fn store_chat(&self, stored: &mut StoredSettings) {
		text(stored, "attachments_native_pdf", self.attachments.as_ref().and_then(|attachments| attachments.native_pdf));
		text(stored, "temporary_chat_retention_hours", self.temporary_chats.as_ref().and_then(|temporary| temporary.retention_hours));
		if let Some(titles) = &self.title_generation {
			text(stored, "title_generation_enabled", titles.enabled);
			model(stored, "title_model_id", titles.model.as_ref());
		}
		if let Some(subagents) = &self.subagents {
			text(stored, "subagents_max_concurrent", subagents.max_concurrent);
			text(stored, "subagents_max_per_turn", subagents.max_per_turn);
			text(stored, "subagents_generate_titles", subagents.generate_titles);
			model(stored, "subagents_default_model_id", subagents.default_model.as_ref());
		}
	}

	fn store_interactive_ui(&self, stored: &mut StoredSettings) {
		let Some(interactive_ui) = &self.interactive_ui else {
			return;
		};
		text(stored, "interactive_ui_all_models", interactive_ui.all_models);
		for (key, names) in [("interactive_ui_providers", &interactive_ui.providers), ("interactive_ui_models", &interactive_ui.models)] {
			if let Some(names) = names {
				let setting = if names.is_empty() { StoredSetting::Text("[]".to_owned()) } else { StoredSetting::References(names.clone()) };
				stored.insert(key, setting);
			}
		}
	}
}

/// Where the file has the setting that is stored by this key.
#[must_use]
pub fn setting_path(key: &str) -> &str {
	match key {
		"instance_name" => "settings.instance.name",
		"instance_icon_id" => "settings.instance.icon",
		"language" => "settings.language",
		"default_theme" => "settings.default_theme",
		"default_model_id" => "settings.default_model",
		"default_starters" => "settings.default_starters",
		"registration_enabled" => "settings.registration.enabled",
		"storage_quota_mb" => "settings.storage.quota_mb",
		"attachments_native_pdf" => "settings.attachments.native_pdf",
		"temporary_chat_retention_hours" => "settings.temporary_chats.retention_hours",
		"title_generation_enabled" => "settings.title_generation.enabled",
		"title_model_id" => "settings.title_generation.model",
		"subagents_max_concurrent" => "settings.subagents.max_concurrent",
		"subagents_max_per_turn" => "settings.subagents.max_per_turn",
		"subagents_default_model_id" => "settings.subagents.default_model",
		"subagents_generate_titles" => "settings.subagents.generate_titles",
		"interactive_ui_all_models" => "settings.interactive_ui.all_models",
		"interactive_ui_providers" => "settings.interactive_ui.providers",
		"interactive_ui_models" => "settings.interactive_ui.models",
		"images_enabled" => "settings.images.enabled",
		"image_access" => "settings.images.allowed_teams",
		"enable_provider_selector" => "settings.provider_routing.selector_enabled",
		"allowed_upstream_providers" => "settings.provider_routing.allowed_providers",
		"guard_event_retention_days" => "settings.guardrails.event_retention_days",
		"knowledge_storage" => "knowledge.storage",
		"knowledge_chunking" => "knowledge.chunking",
		"knowledge_reranker" => "knowledge.reranker",
		"knowledge_document_reading" => "knowledge.document_reading",
		_ => key,
	}
}

/// Adds a setting unless the file leaves it out.
fn text(stored: &mut StoredSettings, key: &'static str, value: Option<impl ToString>) {
	if let Some(value) = value {
		stored.insert(key, StoredSetting::Text(value.to_string()));
	}
}

/// Adds a setting for which `null` stands for the default.
fn nullable(stored: &mut StoredSettings, key: &'static str, value: Option<&Option<impl ToString>>) {
	if let Some(value) = value {
		let text = value.as_ref().map(|value| value.to_string().trim().to_owned()).filter(|text| !text.is_empty());
		stored.insert(key, text.map_or(StoredSetting::Unset, StoredSetting::Text));
	}
}

fn model(stored: &mut StoredSettings, key: &'static str, value: Option<&Option<String>>) {
	if let Some(value) = value {
		let setting = value.as_ref().map_or(StoredSetting::Unset, |model| StoredSetting::References(vec![model.clone()]));
		stored.insert(key, setting);
	}
}
