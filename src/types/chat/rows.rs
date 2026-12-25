use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, Clone, FromRow)]
pub(super) struct WorkspaceWithCount {
	pub id: Uuid,
	pub name: String,
	pub icon: Option<String>,
	pub color: Option<String>,
	pub sort_order: i32,
	pub is_default: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
	pub chat_count: i64,
}

#[derive(Debug, FromRow)]
pub(super) struct SiblingCountRow {
	pub parent_id: Option<Uuid>,
	pub role: String,
	pub count: i64,
	pub last_created_at: Option<DateTime<Utc>>,
}

#[derive(Debug, FromRow)]
pub(super) struct ToolExecutionRow {
	pub id: Uuid,
	pub message_id: Option<Uuid>,
	pub tool_call_id: String,
	pub input_args: Value,
	pub output: Option<Value>,
	pub error: Option<String>,
	pub execution_ms: Option<i32>,
	pub tool_id: Option<Uuid>,
	pub tool_function: Option<Uuid>,
	pub tool_name: Option<String>,
}

#[derive(sqlx::FromRow)]
pub(super) struct SubagentRow {
	pub id: Uuid,
	pub title: Option<String>,
	pub subagent_agent: Option<String>,
	pub subagent_status: String,
	pub model_id: Option<Uuid>,
	pub created_at: Option<DateTime<Utc>>,
	pub finished_at: Option<DateTime<Utc>>,
}

#[derive(Debug)]
pub(super) struct ChatSearchRow {
	pub id: Uuid,
	pub workspace_id: Option<Uuid>,
	pub title: Option<String>,
	pub is_pinned: bool,
	pub is_archived: bool,
	pub is_temporary: bool,
	pub expires_at: Option<DateTime<Utc>>,
	pub branched_from_chat_id: Option<Uuid>,
	pub branched_from_message_id: Option<Uuid>,
	pub sampling: sqlx::types::Json<super::ChatSampling>,
	pub parent_chat_id: Option<Uuid>,
	pub subagent_status: Option<String>,
	pub subagent_agent: Option<String>,
	pub subagent_model_id: Option<Uuid>,
	pub excluded_mcp_connections: Vec<Uuid>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
	pub title_headline: Option<String>,
	pub snippet: Option<String>,
}

impl ChatSearchRow {
	pub fn into_parts(self) -> (super::Chat, super::ChatSearchHighlights) {
		let chat = super::Chat {
			id: self.id,
			workspace_id: self.workspace_id,
			title: self.title,
			is_pinned: self.is_pinned,
			is_archived: self.is_archived,
			is_temporary: self.is_temporary,
			expires_at: self.expires_at,
			branched_from_chat_id: self.branched_from_chat_id,
			branched_from_message_id: self.branched_from_message_id,
			sampling: self.sampling,
			parent_chat_id: self.parent_chat_id,
			subagent_status: self.subagent_status,
			subagent_agent: self.subagent_agent,
			subagent_model_id: self.subagent_model_id,
			excluded_mcp_connections: self.excluded_mcp_connections,
			created_at: self.created_at,
			updated_at: self.updated_at,
		};
		let highlights = super::ChatSearchHighlights {
			title: self.title_headline,
			snippet: self.snippet,
		};
		(chat, highlights)
	}
}

#[derive(Debug)]
pub(super) struct SharedChatRow {
	pub visibility: super::ShareVisibility,
	pub snapshot: sqlx::types::Json<super::ChatShareSnapshot>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

impl From<SharedChatRow> for super::SharedChatResponse {
	fn from(row: SharedChatRow) -> Self {
		Self {
			visibility: row.visibility,
			snapshot: row.snapshot.0,
			created_at: row.created_at,
			updated_at: row.updated_at,
		}
	}
}
