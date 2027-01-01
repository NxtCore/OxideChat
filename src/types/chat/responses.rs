use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::i18n::Language;
use crate::types::ProviderRoutingSettings;
use crate::types::models::Model;
use crate::types::office::OfficeApp;
use super::{ChatSampling, ChatStyle, EasterEgg, CostDetails, Message, ReasoningDetails, RequestSettings, ShareVisibility, ThemeCssVars, ToolExecutionResponse, UsageDetails, UserPreferences};

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "Workspace"))]
pub struct WorkspaceResponse {
	pub id: Uuid,
	pub name: String,
	pub icon: Option<String>,
	pub color: Option<String>,
	pub sort_order: i32,
	pub is_default: bool,
	pub chat_count: i64,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

impl WorkspaceResponse {
	pub fn from_workspace(ws: super::Workspace, chat_count: i64) -> Self {
		Self {
			id: ws.id,
			name: ws.name,
			icon: ws.icon,
			color: ws.color,
			sort_order: ws.sort_order,
			is_default: ws.is_default,
			chat_count,
			created_at: ws.created_at,
			updated_at: ws.updated_at,
		}
	}
}

impl From<super::rows::WorkspaceWithCount> for WorkspaceResponse {
	fn from(ws: super::rows::WorkspaceWithCount) -> Self {
		Self {
			id: ws.id,
			name: ws.name,
			icon: ws.icon,
			color: ws.color,
			sort_order: ws.sort_order,
			is_default: ws.is_default,
			chat_count: ws.chat_count,
			created_at: ws.created_at,
			updated_at: ws.updated_at,
		}
	}
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "Chat"))]
pub struct ChatResponse {
	pub id: Uuid,
	pub workspace_id: Option<Uuid>,
	pub title: Option<String>,
	pub is_pinned: bool,
	pub is_archived: bool,
	pub is_temporary: bool,
	pub expires_at: Option<DateTime<Utc>>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub branched_from_chat_id: Option<Uuid>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub branched_from_message_id: Option<Uuid>,
	pub sampling: ChatSampling,
	/// Set when this chat is a subagent of another one.
	#[serde(skip_serializing_if = "Option::is_none")]
	#[cfg_attr(test, ts(optional))]
	pub subagent: Option<super::SubagentInfo>,
	/// The model this chat's subagents run on, when the user fixed one.
	pub subagent_model_id: Option<Uuid>,
	pub message_count: i64,
	pub last_message_at: Option<DateTime<Utc>>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DeletedChatsResponse {
	/// Every chat the request deleted, subagent chats included, so clients can drop what they keep per chat.
	pub chat_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize)]
pub struct ChatWithMessagesResponse {
	pub chat: ChatResponse,
	pub messages: Vec<ChatMessageResponse>,
	/// An arena round still waiting for the user's pick, shown blind.
	pub pending_arena_round: Option<crate::types::ArenaRoundResponse>,
	/// Knowledge bases attached to the chat.
	pub knowledge_base_ids: Vec<Uuid>,
	/// The user's MCP accounts this chat may not use.
	pub excluded_mcp_connection_ids: Vec<Uuid>,
	/// The subagents this chat started on its active fork; for a subagent chat, those of its main chat.
	pub subagents: Vec<super::SubagentSummary>,
	/// The main chat of a subagent chat.
	pub parent: Option<super::ParentChat>,
}

#[derive(Debug, Serialize, Clone)]
pub struct ChatMessageResponse {
	pub id: Uuid,
	pub role: String,
	pub content: String,
	pub reasoning_content: Option<String>,
	pub model_id: Option<Uuid>,
	pub model_key: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub content_parts: Option<serde_json::Value>,
	pub cost_details: CostDetails,
	pub usage_details: UsageDetails,
	pub reasoning_details: ReasoningDetails,
	pub request_settings: RequestSettings,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub tool_calls: Option<Vec<ToolExecutionResponse>>,
	pub created_at: DateTime<Utc>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub parent_id: Option<Uuid>,
	pub fork_index: i32,
	pub sibling_count: i32,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub arena_round_id: Option<Uuid>,
	/// The model a guard rule sent this answer to instead of the chosen one.
	#[serde(skip_serializing_if = "Option::is_none")]
	pub routed_model: Option<RoutedModel>,
	/// A guard rule refused this user message; it is shown but never sent to a model.
	pub blocked: bool,
	/// Saved interactive UI component state for this message.
	pub ui_state: serde_json::Value,
}

/// The model a guard rule answered with, shown on the message.
#[derive(Debug, Serialize, Clone, sqlx::FromRow)]
pub struct RoutedModel {
	pub id: Uuid,
	pub name: String,
}

impl From<Message> for ChatMessageResponse {
	fn from(m: Message) -> Self {
		let request_settings = m.request_settings.0;
		let model_key = request_settings.model_key.clone();
		Self {
			id: m.id,
			role: m.role,
			content: m.content,
			reasoning_content: m.reasoning_content,
			model_id: m.model_id,
			model_key,
			content_parts: m.content_parts,
			cost_details: m.cost_details.0,
			usage_details: m.usage_details.0,
			reasoning_details: m.reasoning_details.0,
			request_settings,
			tool_calls: None,
			created_at: m.created_at,
			parent_id: m.parent_id,
			fork_index: m.fork_index,
			sibling_count: 1,
			arena_round_id: m.arena_round_id,
			routed_model: None,
			blocked: m.guard_blocked,
			ui_state: m.ui_state.0,
		}
	}
}

impl ChatMessageResponse {
	/// Builds responses for a chat's messages with model keys, sibling counts and tool calls; messages without tool calls omit the field.
	///
	/// # Errors
	///
	/// Returns an error if any of the lookups fail.
	pub async fn list_for(pool: &PgPool, chat_id: &Uuid, messages: Vec<Message>) -> Result<Vec<Self>, sqlx::Error> {
		if messages.is_empty() {
			return Ok(Vec::new());
		}
		let (sibling_counts, enriched) = tokio::try_join!(Message::sibling_counts_for_chat(pool, chat_id), Self::enrich_messages(pool, &messages))?;
		Ok(Self::assemble_responses(messages, &sibling_counts, enriched))
	}

	/// Maps messages into responses using sibling counts already loaded for the whole chat.
	///
	/// # Errors
	/// Returns an error when a lookup fails.
	pub(super) async fn list_for_with_siblings(
		pool: &PgPool,
		messages: Vec<Message>,
		sibling_counts: &std::collections::HashMap<(Option<Uuid>, String), i64>,
	) -> Result<Vec<Self>, sqlx::Error> {
		if messages.is_empty() {
			return Ok(Vec::new());
		}
		let enriched = Self::enrich_messages(pool, &messages).await?;
		Ok(Self::assemble_responses(messages, sibling_counts, enriched))
	}

	async fn enrich_messages(pool: &PgPool, messages: &[Message]) -> Result<MessageLookups, sqlx::Error> {
		let message_ids: Vec<Uuid> = messages.iter().map(|m| m.id).collect();
		let model_ids: Vec<Uuid> = messages
			.iter()
			.filter(|m| m.request_settings.0.model_key.is_none())
			.filter_map(|m| m.model_id)
			.collect();
		let (model_keys, tool_executions, routed) = tokio::try_join!(
			async {
				if model_ids.is_empty() {
					Ok(std::collections::HashMap::new())
				} else {
					Model::model_keys_by_ids(pool, &model_ids).await
				}
			},
			Message::tool_executions_for_messages(pool, &message_ids),
			Message::routed_models(pool, &message_ids),
		)?;
		Ok(MessageLookups {
			model_keys,
			tool_executions,
			routed,
		})
	}

	fn assemble_responses(
		messages: Vec<Message>,
		sibling_counts: &std::collections::HashMap<(Option<Uuid>, String), i64>,
		mut lookups: MessageLookups,
	) -> Vec<Self> {
		messages
			.into_iter()
			.map(|m| {
				let msg_id = m.id;
				let parent_id = m.parent_id;
				let role = m.role.clone();
				let mut response = Self::from(m);
				if response.model_key.is_none() {
					response.model_key = response.model_id.and_then(|model_id| lookups.model_keys.get(&model_id).cloned());
				}
				response.tool_calls = lookups.tool_executions.remove(&msg_id).filter(|tools| !tools.is_empty());
				response.routed_model = lookups.routed.remove(&msg_id);
				response.sibling_count = sibling_counts.get(&(parent_id, role)).copied().unwrap_or(1) as i32;
				response
			})
			.collect()
	}
}

struct MessageLookups {
	model_keys: std::collections::HashMap<Uuid, String>,
	tool_executions: std::collections::HashMap<Uuid, Vec<ToolExecutionResponse>>,
	routed: std::collections::HashMap<Uuid, RoutedModel>,
}
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "UserPreferences"))]
pub struct PreferencesResponse {
	pub default_model_key: Option<String>,
	pub effective_default_model_key: Option<String>,
	pub default_provider_slug: Option<String>,
	pub default_tools: Vec<String>,
	pub favorite_model_keys: Vec<String>,
	pub streaming_animation: String,
	pub chat_style: ChatStyle,
	pub use_remend: bool,
	pub theme_css_vars: ThemeCssVars,
	pub custom_theme_urls: Vec<String>,
	/// The user's own language; `None` follows the installation default.
	pub language: Option<Language>,
	pub easter_eggs: EasterEggs,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct EasterEggs {
	pub enabled: bool,
	pub found: Vec<EasterEgg>,
}

impl From<UserPreferences> for PreferencesResponse {
	fn from(p: UserPreferences) -> Self {
		Self {
			default_model_key: p.default_model_key,
			effective_default_model_key: None,
			default_provider_slug: p.default_provider_slug,
			default_tools: serde_json::from_value(p.default_tools).unwrap_or_default(),
			favorite_model_keys: serde_json::from_value(p.favorite_model_keys).unwrap_or_default(),
			streaming_animation: p.streaming_animation,
			chat_style: ChatStyle::parse(&p.chat_style).unwrap_or_default(),
			use_remend: p.use_remend,
			theme_css_vars: serde_json::from_value(p.theme_css_vars).unwrap_or_default(),
			custom_theme_urls: serde_json::from_value(p.custom_theme_urls).unwrap_or_default(),
			language: p.language.as_deref().map(Language::from_str),
			easter_eggs: EasterEggs { enabled: p.easter_eggs, found: p.easter_eggs_found.iter().filter_map(|egg| EasterEgg::parse(egg)).collect() },
		}
	}
}

impl Default for PreferencesResponse {
	fn default() -> Self {
		Self {
			default_model_key: None,
			effective_default_model_key: None,
			default_provider_slug: None,
			default_tools: Vec::new(),
			favorite_model_keys: Vec::new(),
			streaming_animation: "fade".to_string(),
			chat_style: ChatStyle::default(),
			use_remend: true,
			theme_css_vars: ThemeCssVars::default(),
			custom_theme_urls: Vec::new(),
			language: None,
			easter_eggs: EasterEggs { enabled: true, found: Vec::new() },
		}
	}
}

#[derive(Debug, Serialize, Deserialize)]
#[derive(Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "GlobalConfig"))]
pub struct GlobalConfigResponse {
	pub default_theme: ThemeCssVars,
	pub provider_routing: ProviderRoutingSettings,
	pub default_model_id: Option<Uuid>,
}

#[derive(Debug, Serialize)]
pub struct BranchResponse {
	pub chat: ChatResponse,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub prefill_content: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub prefill_parts: Option<serde_json::Value>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum StreamData {
	InteractiveUi {
		model_id: Uuid,
		provider_id: Uuid,
	},
	UserMessageSaved {
		message: ChatMessageResponse,
	},
	TextDelta {
		content: String,
	},
	ReasoningDelta {
		content: String,
	},
	ToolCallStart {
		id: String,
		name: String,
	},
	ToolCallDelta {
		id: String,
		args_delta: String,
	},
	ToolCallEnd {
		id: String,
	},
	ToolResult {
		id: String,
		output: serde_json::Value,
		error: Option<String>,
		tool_id: Option<Uuid>,
		tool_function: Option<Uuid>,
		tool_name: Option<String>,
	},
	/// Emitted when the AI calls a tool that must run client-side: a user-owned MCP tool, which the browser executes
	/// against the local MCP server, or a tool of the Office app whose pane shows the chat. The client POSTs the
	/// result back via the tool-result endpoint before the stream can continue.
	ClientToolCall {
		id: String,
		name: String,
		args: serde_json::Value,
		#[serde(skip_serializing_if = "Option::is_none")]
		mcp_server_id: Option<Uuid>,
		#[serde(skip_serializing_if = "Option::is_none")]
		mcp_tool_name: Option<String>,
		#[serde(skip_serializing_if = "Option::is_none")]
		office_app: Option<OfficeApp>,
	},
	Tokens {
		input: u32,
		output: u32,
		reasoning: Option<u32>,
	},
	Usage {
		cost_details: CostDetails,
	},
	Error {
		code: String,
		message: String,
	},
	Done {
		message: ChatMessageResponse,
	},
	/// Sent after `done` when the chat got a generated title.
	Title {
		title: String,
	},
	/// Opens an arena round: the user message is saved and `candidates` answers follow.
	ArenaStarted {
		round_id: Uuid,
		candidates: usize,
		stream_responses: bool,
		show_reasoning: bool,
	},
	/// One event of one arena answer, by its position in the round.
	ArenaCandidate {
		candidate: usize,
		event: Box<StreamData>,
	},
	/// Every answer of the round has finished.
	ArenaDone {
		round_id: Uuid,
	},
	/// A subagent started, or continued, working on `task` in chat `agent_id`.
	SubagentStarted {
		agent_id: Uuid,
		model_id: Uuid,
		tool_call_id: String,
		agent: String,
		task: String,
	},
	/// One event of a subagent's turn, as its own chat streams it.
	Subagent {
		agent_id: Uuid,
		event: Box<StreamData>,
	},
	/// A subagent's turn ended.
	SubagentDone {
		agent_id: Uuid,
		status: super::SubagentStatus,
	},
	/// A subagent's result handed to the model at this point of the reply (stored as `MessagePart::AgentResult`).
	AgentResult {
		agent_id: Uuid,
		agent: String,
		status: super::SubagentStatus,
		result: String,
	},
	/// The main turn has nothing left to do and waits for its next subagent result.
	WaitingForAgents,
}

/// Where a subagent chat stands. `interrupted` is never stored: it is a `running` chat whose turn is no longer live.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum SubagentStatus {
	Running,
	Done,
	Failed,
	Cancelled,
	Interrupted,
	/// Never a chat's status: marks the note about turns the user drove in a subagent chat.
	UserChat,
}

impl SubagentStatus {
	#[must_use]
	pub fn as_str(self) -> &'static str {
		match self {
			Self::Running => "running",
			Self::Done => "done",
			Self::Failed => "failed",
			Self::Cancelled => "cancelled",
			Self::Interrupted => "interrupted",
			Self::UserChat => "user_chat",
		}
	}

	/// The status of a stored subagent chat, `live` when a turn of it runs right now.
	#[must_use]
	pub fn effective(stored: &str, live: bool) -> Self {
		match stored {
			"running" if live => Self::Running,
			"running" => Self::Interrupted,
			"done" => Self::Done,
			"cancelled" => Self::Cancelled,
			_ => Self::Failed,
		}
	}
}

/// What makes a chat a subagent, on its `ChatResponse`.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SubagentInfo"))]
pub struct SubagentInfo {
	pub parent_chat_id: Uuid,
	pub status: SubagentStatus,
	pub agent: Option<String>,
}

/// A subagent chat as its main chat lists it.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SubagentSummary {
	pub id: Uuid,
	pub title: Option<String>,
	pub agent: Option<String>,
	pub model_id: Option<Uuid>,
	pub status: SubagentStatus,
	pub created_at: DateTime<Utc>,
	pub finished_at: Option<DateTime<Utc>>,
}

/// The main chat of a subagent chat.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ParentChat {
	pub id: Uuid,
	pub title: Option<String>,
}

/// A single full-text search hit across a user's chat titles and active messages.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ChatSearchResult"))]
pub struct ChatSearchResultResponse {
	pub chat: ChatResponse,
	pub highlights: ChatSearchHighlights,
}

/// Texts of a search hit in which U+0002 starts and U+0003 ends each matched word.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatSearchHighlights {
	pub title: Option<String>,
	pub snippet: Option<String>,
}

/// Summary returned by `POST /api/v1/chats/import`.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImportChatsResponse {
	/// The new chats, in the order of the file.
	pub chat_ids: Vec<Uuid>,
	pub skipped_count: usize,
	pub warnings: Vec<ImportWarning>,
}

/// Why an entry of an import file was skipped or imported incompletely.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ImportWarningReason {
	NoMessages,
	Malformed,
	TooManyMessages,
	ContentDropped,
}

/// A note about one entry of an import file, translated by the client.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImportWarning {
	pub reason: ImportWarningReason,
	/// Position of the entry in the file, starting at 1.
	pub index: usize,
	pub title: Option<String>,
	/// Messages of a chat that has too many, or attachments and tool results that were dropped.
	pub count: Option<usize>,
}

/// One message of a conversation share snapshot, reduced to what a viewer may see.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SharedMessageSnapshot {
	pub role: String,
	pub content: String,
	pub model_key: Option<String>,
	/// Whether `content` holds interactive UI components, which the viewer turns into Markdown.
	pub interactive_ui: bool,
	/// Images of the message; only their number is shared.
	pub image_count: usize,
	/// Names of the attached files; their content is not shared.
	pub file_names: Vec<String>,
}

/// Immutable active-fork snapshot stored on a `chat_shares` row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatShareSnapshot {
	pub title: Option<String>,
	pub messages: Vec<SharedMessageSnapshot>,
	pub captured_at: DateTime<Utc>,
}

/// Share management response returned to the chat owner.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatShareResponse {
	pub id: Uuid,
	pub token: String,
	pub chat_id: Uuid,
	pub visibility: ShareVisibility,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

/// Read-only shared conversation response returned by `GET /api/v1/shares/{token}`.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SharedChatResponse {
	pub visibility: ShareVisibility,
	pub snapshot: ChatShareSnapshot,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}
