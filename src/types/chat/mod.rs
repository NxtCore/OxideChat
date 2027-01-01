use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

pub mod runner;
mod attachments;
mod import;
mod interactive_ui;
mod patch;
mod repository;
mod requests;
mod responses;
mod rows;
mod shares;
mod subagents;

pub use attachments::*;
pub use import::*;
pub use interactive_ui::*;
pub use requests::*;
pub use responses::*;
pub use shares::*;
pub use subagents::*;

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
pub struct CostDetails {
	#[serde(skip_serializing_if = "Option::is_none")]
	pub input: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub output: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub reasoning: Option<f64>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub total: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UsageDetails {
	#[serde(skip_serializing_if = "Option::is_none")]
	pub input_tokens: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub output_tokens: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub reasoning_tokens: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub latency_ms: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub reasoning_latency_ms: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub cached_input_tokens: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub cache_write_tokens: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub time_to_first_token_ms: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub generation_ms: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub finish_reason: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub steps: Option<i32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ReasoningDetails {
	#[serde(skip_serializing_if = "Option::is_none")]
	pub effort: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub budget_tokens: Option<i32>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct RequestSettings {
	/// The Office app whose pane sent the turn; its tools were chosen there, next to the document.
	#[serde(skip_serializing_if = "Option::is_none")]
	pub office_app: Option<crate::types::office::OfficeApp>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub interactive_ui_provider_id: Option<Uuid>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub model_key: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub provider_slug: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub provider_routing_mode: Option<String>,
	#[serde(default)]
	pub enabled_tools: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolExecutionResponse {
	pub tool_call_id: String,
	pub tool_name: String,
	pub input_args: serde_json::Value,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub output: Option<serde_json::Value>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub error: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub execution_ms: Option<i32>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub tool_id: Option<Uuid>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub tool_function: Option<Uuid>,
}

#[derive(Debug, Clone)]
pub struct ToolExecutionInternal {
	pub call_id: String,
	pub tool_name: String,
	pub args: serde_json::Value,
	pub output: serde_json::Value,
	pub error: Option<String>,
	pub execution_ms: i32,
	pub tool_id: Option<Uuid>,
	pub function_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ThemeCssVars {
	#[serde(default)]
	pub theme: std::collections::HashMap<String, String>,
	#[serde(default)]
	pub light: std::collections::HashMap<String, String>,
	#[serde(default)]
	pub dark: std::collections::HashMap<String, String>,
}

#[derive(Debug, Clone, FromRow)]
pub struct Workspace {
	pub id: Uuid,
	pub name: String,
	pub icon: Option<String>,
	pub color: Option<String>,
	pub sort_order: i32,
	pub is_default: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub struct Chat {
	pub id: Uuid,
	pub workspace_id: Option<Uuid>,
	pub title: Option<String>,
	pub is_pinned: bool,
	pub is_archived: bool,
	pub is_temporary: bool,
	pub expires_at: Option<DateTime<Utc>>,
	pub branched_from_chat_id: Option<Uuid>,
	pub branched_from_message_id: Option<Uuid>,
	pub sampling: sqlx::types::Json<ChatSampling>,
	/// The chat that started this one as a subagent.
	pub parent_chat_id: Option<Uuid>,
	/// `running`, `done`, `failed` or `cancelled` for a subagent chat.
	pub subagent_status: Option<String>,
	/// The preset key or model the subagent runs as.
	pub subagent_agent: Option<String>,
	/// The model this chat's subagents run on, when the user fixed one.
	pub subagent_model_id: Option<Uuid>,
	pub excluded_mcp_connections: Vec<Uuid>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, FromRow)]
pub struct Message {
	pub id: Uuid,
	pub role: String,
	pub content: String,
	pub content_parts: Option<serde_json::Value>,
	pub reasoning_content: Option<String>,
	pub model_id: Option<Uuid>,
	pub cost_details: sqlx::types::Json<CostDetails>,
	pub usage_details: sqlx::types::Json<UsageDetails>,
	pub reasoning_details: sqlx::types::Json<ReasoningDetails>,
	pub request_settings: sqlx::types::Json<RequestSettings>,
	pub created_at: DateTime<Utc>,
	pub parent_id: Option<Uuid>,
	pub fork_index: i32,
	pub arena_round_id: Option<Uuid>,
	pub guard_blocked: bool,
	pub ui_state: sqlx::types::Json<serde_json::Value>,
}

pub struct StreamingUserMessageCreate<'a> {
	pub chat_id: &'a Uuid,
	pub content: &'a str,
	pub content_parts: Option<&'a serde_json::Value>,
	pub model_id: Option<&'a Uuid>,
	pub reasoning_details: &'a ReasoningDetails,
	pub usage_details: &'a UsageDetails,
	pub cost_details: &'a CostDetails,
	pub request_settings: &'a RequestSettings,
	pub parent_id: Option<Uuid>,
}

pub struct StreamingAssistantMessageCreate<'a> {
	pub chat_id: &'a Uuid,
	pub content: &'a str,
	pub content_parts: Option<&'a serde_json::Value>,
	pub reasoning_content: Option<&'a str>,
	pub model_id: &'a Uuid,
	pub reasoning_details: &'a ReasoningDetails,
	pub usage_details: &'a UsageDetails,
	pub cost_details: &'a CostDetails,
	pub request_settings: &'a RequestSettings,
	pub parent_id: Option<Uuid>,
	pub fork_index: i32,
	/// Whether the reply becomes the chat's active one; arena answers stay inactive until one is picked.
	pub is_active_fork: bool,
	pub arena_round_id: Option<&'a Uuid>,
}

#[derive(Debug, Clone, FromRow, Serialize, Deserialize)]
pub struct UserPreferences {
	pub user_id: Uuid,
	pub default_model_key: Option<String>,
	pub default_provider_slug: Option<String>,
	pub default_tools: serde_json::Value,
	pub favorite_model_keys: serde_json::Value,
	pub streaming_animation: String,
	pub chat_style: String,
	pub use_remend: bool,
	pub theme_css_vars: serde_json::Value,
	pub custom_theme_urls: serde_json::Value,
	pub language: Option<String>,
	pub easter_eggs: bool,
	pub easter_eggs_found: Vec<String>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

impl UserPreferences {
	#[must_use]
	pub fn default_for(user_id: Uuid) -> Self {
		let now = Utc::now();
		Self {
			user_id,
			default_model_key: None,
			default_provider_slug: None,
			default_tools: serde_json::json!([]),
			favorite_model_keys: serde_json::json!([]),
			streaming_animation: String::from("fade"),
			chat_style: String::from(ChatStyle::default().as_str()),
			use_remend: true,
			theme_css_vars: serde_json::json!({}),
			custom_theme_urls: serde_json::json!([]),
			language: None,
			easter_eggs: true,
			easter_eggs_found: Vec::new(),
			created_at: now,
			updated_at: now,
		}
	}
}

impl crate::types::BaseType for Workspace {}
impl crate::types::BaseType for Chat {}
impl crate::types::BaseType for Message {}
impl crate::types::BaseType for UserPreferences {}

/// How reasoning, tool calls and subagents are shown in a chat.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ChatStyle {
	/// One folded line per run of work.
	#[default]
	Log,
	/// Every step of a run of work on a line.
	Thread,
	/// Only answers in the chat, the work in a side panel.
	Inspector,
}

impl ChatStyle {
	#[must_use]
	pub const fn as_str(self) -> &'static str {
		match self {
			Self::Log => "log",
			Self::Thread => "thread",
			Self::Inspector => "inspector",
		}
	}

	#[must_use]
	pub fn parse(value: &str) -> Option<Self> {
		[Self::Log, Self::Thread, Self::Inspector].into_iter().find(|style| style.as_str() == value)
	}
}

/// A hidden character a user can meet in chat, kept in `user_preferences.easter_eggs_found` once met.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum EasterEgg {
	LeChonk,
	Nano,
	Flash,
}

impl EasterEgg {
	#[must_use]
	pub const fn as_str(self) -> &'static str {
		match self {
			Self::LeChonk => "le_chonk",
			Self::Nano => "nano",
			Self::Flash => "flash",
		}
	}

	#[must_use]
	pub fn parse(value: &str) -> Option<Self> {
		[Self::LeChonk, Self::Nano, Self::Flash].into_iter().find(|egg| egg.as_str() == value)
	}
}
