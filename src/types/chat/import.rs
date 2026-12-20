use std::collections::{HashMap, HashSet};

use chrono::{DateTime, TimeZone, Utc};
use serde::Deserialize;
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

use super::{Chat, ImportChatsResponse};

/// Maximum number of chats allowed in a single import request.
pub const MAX_IMPORT_CHATS: usize = 200;
/// Maximum number of messages allowed per imported chat.
pub const MAX_IMPORT_MESSAGES_PER_CHAT: usize = 2_000;
/// Maximum total number of messages allowed across a single import request.
pub const MAX_IMPORT_TOTAL_MESSAGES: usize = 20_000;
/// Maximum length of a chat title (`chats.title` is `VARCHAR(255)`).
const MAX_TITLE_CHARS: usize = 255;

/// Errors returned when parsing or persisting imported chats.
#[derive(Debug, thiserror::Error)]
pub enum ChatImportError {
	#[error("invalid json")]
	InvalidJson,
	#[error("unsupported chat import format")]
	UnsupportedFormat,
	#[error("no importable chats found")]
	EmptyImport,
	#[error("too many chats in import payload")]
	TooManyChats,
	#[error("too many messages in import payload")]
	TooManyMessages,
	#[error("workspace not found")]
	WorkspaceNotFound,
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

impl ChatImportError {
	/// Machine-readable reason returned in `details.reason` for 400 validation errors.
	#[must_use]
	pub const fn reason(&self) -> &'static str {
		match self {
			Self::InvalidJson => "invalid_json",
			Self::UnsupportedFormat => "unsupported_format",
			Self::EmptyImport => "empty_import",
			Self::TooManyChats => "too_many_chats",
			Self::TooManyMessages => "too_many_messages",
			Self::WorkspaceNotFound => "workspace_not_found",
			Self::Database(_) => "database_error",
		}
	}
}

/// A normalized message ready to be persisted inside an imported chat.
#[derive(Debug, Clone)]
pub struct ImportedMessage {
	pub role: String,
	pub content: String,
	pub reasoning_content: Option<String>,
	pub created_at: DateTime<Utc>,
}

/// A normalized chat ready to be persisted.
#[derive(Debug, Clone)]
pub struct ImportedChat {
	pub title: Option<String>,
	pub is_pinned: bool,
	pub is_archived: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
	pub messages: Vec<ImportedMessage>,
}

/// Result of parsing an import payload before database persistence.
#[derive(Debug, Clone)]
pub struct ParsedImport {
	pub chats: Vec<ImportedChat>,
	pub skipped_count: usize,
	pub warnings: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct OxideChatExport {
	chat: OxideChatMeta,
	messages: Vec<OxideMessageExport>,
}

#[derive(Debug, Deserialize)]
struct OxideChatMeta {
	#[serde(default)]
	title: Option<String>,
	#[serde(default)]
	is_pinned: bool,
	#[serde(default)]
	is_archived: bool,
	#[serde(default)]
	created_at: Option<DateTime<Utc>>,
	#[serde(default)]
	updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
struct OxideMessageExport {
	role: String,
	#[serde(default)]
	content: String,
	#[serde(default)]
	reasoning_content: Option<String>,
	#[serde(default)]
	created_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Deserialize)]
struct ChatGptConversation {
	#[serde(default)]
	title: Option<String>,
	#[serde(default)]
	create_time: Option<f64>,
	#[serde(default)]
	update_time: Option<f64>,
	mapping: HashMap<String, ChatGptNode>,
	#[serde(default)]
	current_node: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChatGptNode {
	#[serde(default)]
	parent: Option<String>,
	#[serde(default)]
	children: Vec<String>,
	#[serde(default)]
	message: Option<ChatGptMessage>,
}

#[derive(Debug, Deserialize)]
struct ChatGptMessage {
	#[serde(default)]
	author: Option<ChatGptAuthor>,
	#[serde(default)]
	create_time: Option<f64>,
	#[serde(default)]
	content: Option<ChatGptContent>,
	#[serde(default)]
	metadata: Option<ChatGptMetadata>,
}

#[derive(Debug, Deserialize)]
struct ChatGptAuthor {
	#[serde(default)]
	role: String,
}

#[derive(Debug, Deserialize)]
struct ChatGptContent {
	#[serde(default)]
	parts: Vec<Value>,
}

#[derive(Debug, Deserialize)]
struct ChatGptMetadata {
	#[serde(default)]
	is_visually_hidden_from_conversation: Option<bool>,
}

fn truncate_title(title: Option<String>) -> Option<String> {
	let trimmed = title?.trim().to_owned();
	if trimmed.is_empty() {
		return None;
	}
	if trimmed.chars().count() <= MAX_TITLE_CHARS {
		return Some(trimmed);
	}
	Some(trimmed.chars().take(MAX_TITLE_CHARS).collect())
}

fn timestamp_from_unix_f64(ts: Option<f64>, fallback: DateTime<Utc>) -> DateTime<Utc> {
	let Some(ts) = ts.filter(|v| v.is_finite() && *v > 0.0) else {
		return fallback;
	};
	#[allow(clippy::cast_possible_truncation)]
	let secs = ts.trunc() as i64;
	#[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
	let nanos = ((ts.fract()) * 1_000_000_000.0).clamp(0.0, 999_999_999.0) as u32;
	Utc.timestamp_opt(secs, nanos).single().unwrap_or(fallback)
}

fn normalize_oxide_export(item: OxideChatExport, index: usize, now: DateTime<Utc>, warnings: &mut Vec<String>) -> Result<Option<ImportedChat>, ChatImportError> {
	let mut messages = Vec::with_capacity(item.messages.len());
	for msg in item.messages {
		let role = msg.role.trim().to_ascii_lowercase();
		if role != "user" && role != "assistant" {
			continue;
		}
		if msg.content.trim().is_empty() {
			continue;
		}
		messages.push(ImportedMessage {
			role,
			content: msg.content,
			reasoning_content: msg.reasoning_content.filter(|r| !r.trim().is_empty()),
			created_at: msg.created_at.unwrap_or(now),
		});
	}
	if messages.len() > MAX_IMPORT_MESSAGES_PER_CHAT {
		return Err(ChatImportError::TooManyMessages);
	}
	if messages.is_empty() {
		let label = item.chat.title.as_deref().unwrap_or("Untitled");
		warnings.push(format!("Skipped chat #{} ({label}): no user or assistant messages.", index + 1));
		return Ok(None);
	}
	let created_at = item.chat.created_at.unwrap_or_else(|| messages.first().map_or(now, |m| m.created_at));
	let updated_at = item.chat.updated_at.unwrap_or_else(|| messages.last().map_or(created_at, |m| m.created_at));
	Ok(Some(ImportedChat {
		title: truncate_title(item.chat.title),
		is_pinned: item.chat.is_pinned,
		is_archived: item.chat.is_archived,
		created_at,
		updated_at,
		messages,
	}))
}

fn extract_chatgpt_text(content: &ChatGptContent) -> String {
	content
		.parts
		.iter()
		.filter_map(|part| match part {
			Value::String(text) => Some(text.as_str()),
			Value::Object(obj) => obj.get("text").and_then(Value::as_str),
			_ => None,
		})
		.filter(|s| !s.is_empty())
		.collect::<Vec<_>>()
		.join("\n")
}

fn pick_chatgpt_leaf(conv: &ChatGptConversation) -> Option<&str> {
	if let Some(current) = conv.current_node.as_deref()
		&& conv.mapping.contains_key(current)
	{
		return Some(current);
	}
	conv.mapping
		.iter()
		.filter(|(_, node)| node.children.is_empty())
		.max_by(|(_, a), (_, b)| {
			let ta = a.message.as_ref().and_then(|m| m.create_time).unwrap_or(0.0);
			let tb = b.message.as_ref().and_then(|m| m.create_time).unwrap_or(0.0);
			ta.total_cmp(&tb)
		})
		.map(|(id, _)| id.as_str())
}

fn normalize_chatgpt_conversation(conv: &ChatGptConversation, index: usize, now: DateTime<Utc>, warnings: &mut Vec<String>) -> Result<Option<ImportedChat>, ChatImportError> {
	let Some(start_id) = pick_chatgpt_leaf(conv) else {
		let label = conv.title.as_deref().unwrap_or("Untitled");
		warnings.push(format!("Skipped conversation #{} ({label}): empty mapping.", index + 1));
		return Ok(None);
	};

	let mut chain: Vec<&ChatGptNode> = Vec::new();
	let mut visited: HashSet<&str> = HashSet::new();
	let mut cursor = Some(start_id);
	while let Some(node_id) = cursor {
		if !visited.insert(node_id) {
			break;
		}
		let Some(node) = conv.mapping.get(node_id) else {
			break;
		};
		chain.push(node);
		cursor = node.parent.as_deref();
	}
	chain.reverse();

	let mut messages = Vec::new();
	for node in chain {
		let Some(msg) = &node.message else {
			continue;
		};
		if msg.metadata.as_ref().and_then(|m| m.is_visually_hidden_from_conversation) == Some(true) {
			continue;
		}
		let role = msg.author.as_ref().map_or("", |a| a.role.as_str());
		if role != "user" && role != "assistant" {
			continue;
		}
		let Some(content) = &msg.content else {
			continue;
		};
		let text = extract_chatgpt_text(content);
		if text.trim().is_empty() {
			continue;
		}
		messages.push(ImportedMessage {
			role: role.to_owned(),
			content: text,
			reasoning_content: None,
			created_at: timestamp_from_unix_f64(msg.create_time, now),
		});
	}

	if messages.len() > MAX_IMPORT_MESSAGES_PER_CHAT {
		return Err(ChatImportError::TooManyMessages);
	}
	if messages.is_empty() {
		let label = conv.title.as_deref().unwrap_or("Untitled");
		warnings.push(format!("Skipped conversation #{} ({label}): no user or assistant messages.", index + 1));
		return Ok(None);
	}

	let created_at = timestamp_from_unix_f64(conv.create_time, messages.first().map_or(now, |m| m.created_at));
	let updated_at = timestamp_from_unix_f64(conv.update_time, messages.last().map_or(created_at, |m| m.created_at));
	Ok(Some(ImportedChat {
		title: truncate_title(conv.title.clone()),
		is_pinned: false,
		is_archived: false,
		created_at,
		updated_at,
		messages,
	}))
}

fn parse_oxide_list(items: Vec<Value>, now: DateTime<Utc>) -> Result<ParsedImport, ChatImportError> {
	if items.len() > MAX_IMPORT_CHATS {
		return Err(ChatImportError::TooManyChats);
	}
	let mut chats = Vec::with_capacity(items.len());
	let mut skipped_count = 0;
	let mut warnings = Vec::new();
	let mut total_messages = 0usize;

	for (index, raw) in items.into_iter().enumerate() {
		let export: OxideChatExport = serde_json::from_value(raw).map_err(|_| ChatImportError::UnsupportedFormat)?;
		match normalize_oxide_export(export, index, now, &mut warnings)? {
			Some(chat) => {
				total_messages = total_messages.saturating_add(chat.messages.len());
				if total_messages > MAX_IMPORT_TOTAL_MESSAGES {
					return Err(ChatImportError::TooManyMessages);
				}
				chats.push(chat);
			}
			None => skipped_count += 1,
		}
	}

	if chats.is_empty() {
		return Err(ChatImportError::EmptyImport);
	}
	Ok(ParsedImport { chats, skipped_count, warnings })
}

fn parse_chatgpt_list(items: Vec<Value>, now: DateTime<Utc>) -> Result<ParsedImport, ChatImportError> {
	if items.len() > MAX_IMPORT_CHATS {
		return Err(ChatImportError::TooManyChats);
	}
	let mut chats = Vec::with_capacity(items.len());
	let mut skipped_count = 0;
	let mut warnings = Vec::new();
	let mut total_messages = 0usize;

	for (index, raw) in items.into_iter().enumerate() {
		let conv: ChatGptConversation = serde_json::from_value(raw).map_err(|_| ChatImportError::UnsupportedFormat)?;
		match normalize_chatgpt_conversation(&conv, index, now, &mut warnings)? {
			Some(chat) => {
				total_messages = total_messages.saturating_add(chat.messages.len());
				if total_messages > MAX_IMPORT_TOTAL_MESSAGES {
					return Err(ChatImportError::TooManyMessages);
				}
				chats.push(chat);
			}
			None => skipped_count += 1,
		}
	}

	if chats.is_empty() {
		return Err(ChatImportError::EmptyImport);
	}
	Ok(ParsedImport { chats, skipped_count, warnings })
}

/// Detects the export format and parses raw JSON bytes into normalized chats.
///
/// Supports:
/// - `OxideChat` single-chat JSON (`{ "chat": ..., "messages": [...] }`)
/// - `OxideChat` multi-chat JSON array (`[ { "chat": ..., "messages": [...] }, ... ]`)
/// - `ChatGPT` `conversations.json` array (`[ { "mapping": { ... }, "current_node": ... }, ... ]`)
///
/// # Errors
///
/// Returns `ChatImportError` if the JSON is malformed, the format is unrecognized,
/// limits are exceeded, or no importable conversations with messages exist.
pub fn parse_import_payload(bytes: &[u8]) -> Result<ParsedImport, ChatImportError> {
	let value: Value = serde_json::from_slice(bytes).map_err(|_| ChatImportError::InvalidJson)?;
	let now = Utc::now();

	match value {
		Value::Object(ref map) if map.contains_key("chat") && map.contains_key("messages") => parse_oxide_list(vec![value], now),
		Value::Object(ref map) if map.contains_key("mapping") => parse_chatgpt_list(vec![value], now),
		Value::Array(items) => {
			if items.is_empty() {
				return Err(ChatImportError::EmptyImport);
			}
			let first = items.first().and_then(Value::as_object).ok_or(ChatImportError::UnsupportedFormat)?;
			if first.contains_key("chat") && first.contains_key("messages") {
				parse_oxide_list(items, now)
			} else if first.contains_key("mapping") {
				parse_chatgpt_list(items, now)
			} else {
				Err(ChatImportError::UnsupportedFormat)
			}
		}
		_ => Err(ChatImportError::UnsupportedFormat),
	}
}

impl Chat {
	/// Parses and persists imported chats from `OxideChat` JSON or `ChatGPT` `conversations.json` inside a single transaction.
	///
	/// Always assigns fresh UUIDs so re-importing never overwrites existing chats.
	///
	/// # Errors
	///
	/// Returns `ChatImportError` on invalid payloads, missing workspace ownership, or database failure.
	pub async fn import_from_bytes(pool: &PgPool, user_id: &Uuid, workspace_id: Option<&Uuid>, bytes: &[u8]) -> Result<ImportChatsResponse, ChatImportError> {
		if let Some(ws_id) = workspace_id
			&& !Self::verify_workspace_belongs_to_user(pool, ws_id, user_id).await?
		{
			return Err(ChatImportError::WorkspaceNotFound);
		}

		let parsed = parse_import_payload(bytes)?;
		let mut tx = pool.begin().await?;
		let mut created_chats = Vec::with_capacity(parsed.chats.len());

		for imported in &parsed.chats {
			let chat = sqlx::query_as::<_, Self>(
				r#"
				INSERT INTO chats (user_id, workspace_id, title, is_pinned, is_archived, created_at, updated_at)
				VALUES ($1, $2, $3, $4, $5, $6, $7)
				RETURNING *
				"#,
			)
			.bind(user_id)
			.bind(workspace_id)
			.bind(imported.title.as_deref())
			.bind(imported.is_pinned)
			.bind(imported.is_archived)
			.bind(imported.created_at)
			.bind(imported.updated_at)
			.fetch_one(&mut *tx)
			.await?;

			let mut parent_id: Option<Uuid> = None;
			let mut last_message_at: Option<DateTime<Utc>> = None;

			for msg in &imported.messages {
				let msg_id: Uuid = sqlx::query_scalar(
					r#"
					INSERT INTO messages (chat_id, role, content, reasoning_content, parent_id, fork_index, is_active_fork, created_at, updated_at)
					VALUES ($1, $2, $3, $4, $5, 1, TRUE, $6, $6)
					RETURNING id
					"#,
				)
				.bind(chat.id)
				.bind(&msg.role)
				.bind(&msg.content)
				.bind(msg.reasoning_content.as_deref())
				.bind(parent_id)
				.bind(msg.created_at)
				.fetch_one(&mut *tx)
				.await?;
				parent_id = Some(msg_id);
				last_message_at = Some(msg.created_at);
			}

			let message_count = i64::try_from(imported.messages.len()).unwrap_or(i64::MAX);
			created_chats.push(chat.to_response(message_count, last_message_at));
		}

		tx.commit().await?;

		Ok(ImportChatsResponse {
			imported_count: created_chats.len(),
			chats: created_chats,
			skipped_count: parsed.skipped_count,
			warnings: parsed.warnings,
		})
	}
}
