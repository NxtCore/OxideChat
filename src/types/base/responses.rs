use crate::types::oauth::PublicOAuthProvider;
use crate::types::{ChatProviderSelectorResponse, ProviderRoutingSettings, Role, ThemeCssVars};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "Base"))]
pub struct BaseResponse {
	/// Content-hash version of the active translation catalog, used by clients to revalidate locale bundles.
	pub i18n_version: String,
	/// The language for this request: the user's own choice, else the installation default.
	pub language: String,
	/// The installation's default language.
	pub default_language: String,
	pub needs_setup: bool,
	pub oauth_providers: Vec<PublicOAuthProvider>,
	pub roles: Vec<Role>,
	/// The installation's chat provider selector and upstream provider allowlist.
	pub provider_routing: ProviderRoutingSettings,
	/// The chat provider selector as the current user gets it, after their teams' overrides.
	pub chat_provider_selector: ChatProviderSelectorResponse,
	/// Instance-wide default model ID.
	pub default_model_id: Option<Uuid>,
	/// Theme for users who have not picked their own.
	pub default_theme: ThemeCssVars,
	/// Branding an admin set for this installation.
	pub instance: InstanceResponse,
	/// Whether chats get a generated title after their first reply.
	pub title_generation: TitleGeneration,
	/// Limits and defaults for subagents in web chat.
	pub subagents: SubagentSettings,
	/// Whether visitors may create an account with email and password.
	pub registration: Registration,
	/// The storage quota for the files each user stores.
	pub storage: StorageSettings,
	/// How attached files reach the model.
	pub attachments: AttachmentSettings,
	/// How long temporary chats are kept.
	pub temporary_chats: TemporaryChatSettings,
	/// Where native interactive UI answers are enabled in web chat.
	pub interactive_ui: InteractiveUiSettings,
	/// The Images page, and whether the current user may use it.
	pub images: ImagesStatus,
	/// Global default conversation starters for regular models; `None` uses the localized built-in ones, `Some(vec![])` (the default) shows none.
	pub default_starters: Option<Vec<String>>,
	/// Whether knowledge bases are switched on.
	pub rag: RagStatus,
}

/// Knowledge as everyone may see it; admins change it at `/api/v1/admin/rag`.
#[derive(Debug, Clone, Copy, Default, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RagStatus {
	pub enabled: bool,
}

/// Admin setting for local sign-up; the admin PATCH takes the same shape. Sign-in providers have their own `allow_registration`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Registration {
	pub enabled: bool,
}

impl Default for Registration {
	fn default() -> Self {
		Self { enabled: true }
	}
}

/// Admin setting for the files users store (images and chat attachments); the admin PATCH takes the same shape.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct StorageSettings {
	/// Most storage, in MiB, one user's files may take (kept originals plus extracted text); `None` means no limit.
	pub quota_mb: Option<u32>,
}

impl StorageSettings {
	/// Whether a user whose files already take `stored_bytes` may store another one of `incoming` bytes.
	#[must_use]
	pub fn allows_upload(&self, stored_bytes: i64, incoming: usize) -> bool {
		let incoming = i64::try_from(incoming).unwrap_or(i64::MAX);
		self.quota_mb.is_none_or(|mb| stored_bytes.saturating_add(incoming) <= i64::from(mb) * 1024 * 1024)
	}
}

/// Admin setting for chat attachments; the admin PATCH takes the same shape. Off by default.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AttachmentSettings {
	/// Keep uploaded PDFs and send the original file to models that read PDFs, instead of only its extracted text.
	pub native_pdf: bool,
}

/// Admin setting for temporary chats; the admin PATCH takes the same shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TemporaryChatSettings {
	/// Hours after the last message until a temporary chat is deleted.
	pub retention_hours: u32,
}

impl TemporaryChatSettings {
	/// Longest retention, and the longest a temporary chat in constant use can live.
	pub const MAX_HOURS: u32 = 720;

	/// Whether the retention is between one hour and its maximum.
	#[must_use]
	pub fn is_valid(&self) -> bool {
		(1..=Self::MAX_HOURS).contains(&self.retention_hours)
	}
}

impl Default for TemporaryChatSettings {
	fn default() -> Self {
		Self { retention_hours: 24 }
	}
}

/// Admin setting for the Images page; the admin PATCH takes the same shape. On by default. Who may use it is assigned
/// on its own.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
pub struct ImageSettings {
	pub enabled: bool,
}

impl Default for ImageSettings {
	fn default() -> Self {
		Self { enabled: true }
	}
}

/// The Images page as the current user gets it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImagesStatus {
	/// The admin's switch.
	pub enabled: bool,
	/// On, and the current user is among those who may use it.
	pub available: bool,
}

/// Where native interactive UI answers are enabled in web chat.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct InteractiveUiSettings {
	/// Enabled for every chat model.
	#[serde(default)]
	pub all_models: bool,
	/// Enabled for every chat model of these providers.
	#[serde(default)]
	pub provider_ids: Vec<Uuid>,
	/// Enabled for these individual chat models.
	#[serde(default)]
	pub model_ids: Vec<Uuid>,
}

impl InteractiveUiSettings {
	/// Assignment kinds supported by the central interactive UI scope picker.
	pub const ASSIGNMENT_KINDS: [crate::types::AssignmentKind; 2] = [crate::types::AssignmentKind::Provider, crate::types::AssignmentKind::Model];

	/// Whether native interactive UI answers are enabled for a model on `provider_id`.
	#[must_use]
	pub fn applies_to(&self, provider_id: &Uuid, model_id: &Uuid) -> bool {
		self.all_models || self.provider_ids.contains(provider_id) || self.model_ids.contains(model_id)
	}
}

/// Admin setting for generated chat titles; the admin PATCH takes the same shape.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TitleGeneration {
	pub enabled: bool,
	/// Model that writes the title; `None` uses the chat's model.
	pub model_id: Option<Uuid>,
}

/// Admin setting for subagents in web chat; the admin PATCH takes the same shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SubagentSettings {
	/// How many subagents of one turn may run at once.
	pub max_concurrent: u32,
	/// How many subagents one turn may start.
	pub max_per_turn: u32,
	/// The model subagents run on without a choice; `None` uses the chat's model.
	pub default_model_id: Option<Uuid>,
	/// Title subagent chats with a billed title request instead of their shortened task.
	pub generate_titles: bool,
}

impl SubagentSettings {
	pub const MAX_CONCURRENT: u32 = 16;
	pub const MAX_PER_TURN: u32 = 32;

	/// Whether both limits are between 1 and their maximum.
	#[must_use]
	pub fn is_valid(&self) -> bool {
		(1..=Self::MAX_CONCURRENT).contains(&self.max_concurrent) && (1..=Self::MAX_PER_TURN).contains(&self.max_per_turn)
	}
}

impl Default for SubagentSettings {
	fn default() -> Self {
		Self {
			max_concurrent: 4,
			max_per_turn: 8,
			default_model_id: None,
			generate_titles: false,
		}
	}
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "Instance"))]
pub struct InstanceResponse {
	/// Instance name; `None` means `OxideChat`.
	pub name: Option<String>,
	/// Image ID of the instance icon, served without a session at `/api/v1/files/{id}`; `None` means the default logo.
	pub icon_id: Option<Uuid>,
}
