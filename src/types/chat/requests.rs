use chrono::{DateTime, Utc};
use serde::{Deserialize, Deserializer};
use uuid::Uuid;

use super::ShareVisibility;
use crate::types::{AttachmentSettings, ChatStyle, EasterEgg, StorageSettings, ProviderRoutingSettings, Registration, TemporaryChatSettings, ThemeCssVars, TitleGeneration};
use crate::i18n::Language;
use crate::types::office::OfficeApp;
use crate::utils::response::ErrorCode;

/// Distinguishes an absent field (`None`) from an explicit JSON `null` (`Some(None)`),
/// so a PATCH can clear a nullable column instead of leaving it unchanged.
pub(crate) fn deserialize_nullable_field<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
	T: Deserialize<'de>,
	D: Deserializer<'de>,
{
	Ok(Some(Option::deserialize(deserializer)?))
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct CreateWorkspaceRequest {
	pub name: String,
	pub icon: Option<String>,
	pub color: Option<String>,
	#[serde(default)]
	pub is_default: bool,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct UpdateWorkspaceRequest {
	pub name: Option<String>,
	pub icon: Option<String>,
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub color: Option<Option<String>>,
	pub sort_order: Option<i32>,
	pub is_default: Option<bool>,
}

#[derive(Debug, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum WorkspaceDeleteAction {
	#[default]
	Archive,
	Move,
	Delete,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "DeleteWorkspaceOptions", optional_fields = nullable))]
pub struct DeleteWorkspaceParams {
	#[serde(default)]
	pub action: WorkspaceDeleteAction,
	pub target_workspace_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct CreateChatRequest {
	pub workspace_id: Option<Uuid>,
	pub title: Option<String>,
	#[serde(default)]
	pub is_temporary: bool,
}

#[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct UpdateChatRequest {
	pub title: Option<String>,
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub workspace_id: Option<Option<Uuid>>,
	pub is_pinned: Option<bool>,
	pub is_archived: Option<bool>,
	/// `false` saves a temporary chat; `true` is refused, since a saved chat never becomes temporary.
	pub is_temporary: Option<bool>,
}

/// Request body for `POST /api/v1/chats/{id}/share`.
#[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct CreateChatShareRequest {
	#[serde(default)]
	pub visibility: ShareVisibility,
}

/// Request body for `PATCH /api/v1/chats/{id}/share`.
#[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct UpdateChatShareRequest {
	pub visibility: Option<ShareVisibility>,
	#[serde(default)]
	pub refresh_snapshot: bool,
}

#[derive(Debug, Default, Deserialize)]
pub struct ChatListParams {
	pub workspace_id: Option<Uuid>,
	#[serde(default)]
	pub include_archived: bool,
	/// Lists only archived chats; wins over `include_archived`.
	#[serde(default)]
	pub archived_only: bool,
	pub before_pinned: Option<bool>,
	pub before_updated_at: Option<DateTime<Utc>>,
	pub before_id: Option<Uuid>,
}

/// The last chat of a page; the next page starts right after it.
#[derive(Debug, Clone, Copy)]
pub struct ChatCursor {
	pub pinned: bool,
	pub updated_at: DateTime<Utc>,
	pub id: Uuid,
}

impl ChatListParams {
	/// The cursor of the `before_*` fields; `None` when none of them is set.
	///
	/// # Errors
	///
	/// Returns `ErrorCode::ValidationFailed` when only some of them are set.
	pub fn cursor(&self) -> Result<Option<ChatCursor>, ErrorCode> {
		match (self.before_pinned, self.before_updated_at, self.before_id) {
			(None, None, None) => Ok(None),
			(Some(pinned), Some(updated_at), Some(id)) => Ok(Some(ChatCursor { pinned, updated_at, id })),
			_ => Err(ErrorCode::ValidationFailed),
		}
	}
}

/// Maximum length in characters accepted for full-text chat search queries.
pub const MAX_SEARCH_QUERY_LEN: usize = 256;

#[derive(Debug, Deserialize)]
pub struct ChatSearchParams {
	#[serde(default)]
	pub q: String,
	pub workspace_id: Option<Uuid>,
	#[serde(default)]
	pub include_archived: bool,
}

impl ChatSearchParams {
	/// Returns the trimmed query when it is non-empty and within the maximum length.
	#[must_use]
	pub fn validated_query(&self) -> Option<&str> {
		let trimmed = self.q.trim();
		if trimmed.is_empty() || trimmed.chars().count() > MAX_SEARCH_QUERY_LEN {
			return None;
		}
		Some(trimmed)
	}
}

#[derive(Debug, Deserialize)]
pub struct ImportChatsParams {
	pub workspace_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct SendMessageRequest {
	pub content: String,
	pub model_id: Option<Uuid>,
	pub reasoning_effort: Option<String>,
	pub reasoning_budget_tokens: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub struct MessageListParams {
	pub before: Option<Uuid>,
	pub after: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct EditMessageRequest {
	pub content: String,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UpdateMessageUiStateRequest {
	#[cfg_attr(test, ts(type = "Record<string, unknown>"))]
	pub ui_state: serde_json::Value,
}

#[derive(Debug, Deserialize)]
pub struct SwitchForkRequest {
	pub fork_index: i32,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct UpdatePreferencesRequest {
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub default_model_key: Option<Option<String>>,
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub default_provider_slug: Option<Option<String>>,
	pub default_tools: Option<Vec<String>>,
	pub favorite_model_keys: Option<Vec<String>>,
	pub streaming_animation: Option<String>,
	pub chat_style: Option<ChatStyle>,
	pub use_remend: Option<bool>,
	pub theme_css_vars: Option<ThemeCssVars>,
	pub custom_theme_urls: Option<Vec<String>>,
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub language: Option<Option<Language>>,
	pub easter_eggs: Option<UpdateEasterEggs>,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct UpdateEasterEggs {
	pub enabled: Option<bool>,
	/// Added to the ones already found; found ones are never forgotten.
	pub found: Option<Vec<EasterEgg>>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateGlobalConfigRequest {
	pub default_theme: Option<ThemeCssVars>,
	pub provider_routing: Option<ProviderRoutingSettings>,
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub default_model_id: Option<Option<Uuid>>,
	pub language: Option<Language>,
	pub instance: Option<UpdateInstanceRequest>,
	pub title_generation: Option<TitleGeneration>,
	pub subagents: Option<crate::types::SubagentSettings>,
	pub registration: Option<Registration>,
	pub storage: Option<StorageSettings>,
	pub attachments: Option<AttachmentSettings>,
	pub temporary_chats: Option<TemporaryChatSettings>,
	pub interactive_ui: Option<UpdateInteractiveUiRequest>,
	pub images: Option<crate::types::ImageSettings>,
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub default_starters: Option<Option<Vec<String>>>,
}

/// Updates the installation-wide all-models switch for native interactive UI answers.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct UpdateInteractiveUiRequest {
	pub all_models: bool,
}

/// Omitted fields stay unchanged; `null` restores the default.
#[derive(Debug, Default, Deserialize)]
pub struct UpdateInstanceRequest {
	/// An empty name also restores `OxideChat`.
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub name: Option<Option<String>>,
	/// An image uploaded through `POST /api/v1/files?purpose=icon`.
	#[serde(default, deserialize_with = "deserialize_nullable_field")]
	pub icon_id: Option<Option<Uuid>>,
}

#[derive(Debug, Deserialize)]
pub struct ClientToolResultRequest {
	pub call_id: String,
	pub result: serde_json::Value,
}

/// The model a chat's subagents run on; `null` lets the chat model choose.
#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UpdateSubagentModelRequest {
	pub model_id: Option<Uuid>,
}

#[derive(Debug, Deserialize)]
pub struct BranchFromMessageRequest {
	pub workspace_id: Option<Uuid>,
	pub title: Option<String>,
}

#[derive(Debug, Clone, Deserialize, serde::Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum MessagePart {
	Text { text: String },
	Reasoning { text: String },
	Image { image_id: String },
	File { attachment_id: Uuid, filename: String },
	#[serde(rename = "tool_call")]
	ToolCall { id: String, name: String, arguments: String },
	#[serde(rename = "tool_result")]
	ToolResult { tool_call_id: String },
	/// A subagent's result as it reached the main reply; the model reads it as a user notification.
	#[serde(rename = "agent_result")]
	AgentResult { agent_id: Uuid, agent: String, status: String, result: String },
}

#[derive(Debug, Clone, Deserialize)]
pub struct StreamRequest {
	pub content: String,
	#[serde(default)]
	pub parts: Option<Vec<MessagePart>>,
	pub model_key: String,
	pub reasoning_effort: Option<String>,
	pub reasoning_budget_tokens: Option<u32>,
	pub tools_enabled: Option<Vec<String>>,
	pub sampling: Option<omniference::Sampling>,
	#[serde(default)]
	pub skip_user_message: bool,
	pub regenerate_from_message_id: Option<String>,
	/// Upstream-provider slug the user picked in the chat provider selector, for provider kinds that route upstream.
	/// Empty/None means automatic routing.
	pub provider_slug: Option<String>,
	/// How the picked provider is applied: `"prefer"` (order, fallbacks on) or `"lock"`
	/// (only, no fallback). Defaults to `"prefer"`.
	pub provider_routing_mode: Option<String>,
	/// Knowledge bases to attach to the chat from this turn on; `None` keeps the chat's current ones.
	#[serde(default)]
	pub knowledge_base_ids: Option<Vec<Uuid>>,
	/// The user's MCP accounts this chat may not use from this turn on; `None` keeps the chat's current choice.
	#[serde(default)]
	pub excluded_mcp_connection_ids: Option<Vec<Uuid>>,
	/// The Office app whose task pane sends the request and runs the app's tools; `None` everywhere else.
	#[serde(default)]
	pub office_app: Option<OfficeApp>,
	/// The app's tools the user turned off in the pane, by name.
	#[serde(default)]
	pub office_tools_off: Vec<String>,
}

const MAX_CUSTOM_SAMPLING_FIELDS: usize = 32;
const MAX_CUSTOM_SAMPLING_KEY_LEN: usize = 64;
const MAX_CUSTOM_SAMPLING_BYTES: usize = 16 * 1024;

/// Sampling options saved on a chat. Unset fields fall back to the model's defaults, and
/// `custom` holds extra provider request fields for experienced users.
#[derive(Debug, Clone, Default, PartialEq, serde::Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct ChatSampling {
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub system_prompt: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub temperature: Option<f32>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub top_p: Option<f32>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub max_tokens: Option<u32>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub frequency_penalty: Option<f32>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub presence_penalty: Option<f32>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub seed: Option<i64>,
	#[serde(default, skip_serializing_if = "serde_json::Map::is_empty")]
	#[cfg_attr(test, ts(optional, type = "Record<string, unknown>"))]
	pub custom: serde_json::Map<String, serde_json::Value>,
}

fn in_range(value: Option<f32>, min: f32, max: f32) -> bool {
	value.is_none_or(|v| v.is_finite() && (min..=max).contains(&v))
}

/// Cortecs routing fields, which Omniference does not reserve; set by a user they would override the routing the turn is restricted to.
const ROUTING_CUSTOM_KEYS: [&str; 2] = ["allowed_providers", "provider_order"];

/// Whether `key` would set upstream provider routing, which only the turn's provider routing may.
#[must_use]
pub fn is_routing_custom_key(key: &str) -> bool {
	ROUTING_CUSTOM_KEYS.iter().any(|reserved| reserved.eq_ignore_ascii_case(key))
}

fn valid_custom_key(key: &str) -> bool {
	!key.is_empty()
		&& key.len() <= MAX_CUSTOM_SAMPLING_KEY_LEN
		&& key.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
		&& !omniference::is_reserved_extra_body_key(key)
		&& !is_routing_custom_key(key)
}

impl ChatSampling {
	/// Returns `true` when every value is in range and the custom fields are allowed.
	#[must_use]
	pub fn is_valid(&self) -> bool {
		self.system_prompt
			.as_deref()
			.is_none_or(|prompt| !prompt.contains('\0') && prompt.chars().count() <= crate::types::presets::MAX_SYSTEM_PROMPT_LEN)
			&& in_range(self.temperature, 0.0, 2.0)
			&& in_range(self.top_p, 0.0, 1.0)
			&& in_range(self.frequency_penalty, -2.0, 2.0)
			&& in_range(self.presence_penalty, -2.0, 2.0)
			&& self.max_tokens.is_none_or(|t| t > 0)
			&& self.custom.len() <= MAX_CUSTOM_SAMPLING_FIELDS
			&& self.custom.keys().all(|key| valid_custom_key(key))
			&& serde_json::to_vec(&self.custom).is_ok_and(|bytes| bytes.len() <= MAX_CUSTOM_SAMPLING_BYTES)
	}

	/// Converts the typed fields into Omniference sampling options.
	#[must_use]
	pub fn to_sampling(&self) -> omniference::Sampling {
		omniference::Sampling {
			temperature: self.temperature,
			top_p: self.top_p,
			max_tokens: self.max_tokens,
			frequency_penalty: self.frequency_penalty,
			presence_penalty: self.presence_penalty,
			seed: self.seed,
			..Default::default()
		}
	}
}
