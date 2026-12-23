use std::collections::{HashMap, HashSet};

use chrono::{DateTime, Datelike, Duration, SubsecRound, TimeZone, Utc};
use serde::Deserialize;
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

use super::{Chat, ChatResponse, ChatSampling, ImportChatsResponse, ImportWarning, ImportWarningReason, Message};

/// Maximum number of chats allowed in a single import request.
pub const MAX_IMPORT_CHATS: usize = 5_000;
/// Maximum number of messages allowed per imported chat.
pub const MAX_IMPORT_MESSAGES_PER_CHAT: usize = 5_000;
/// Maximum total number of messages allowed across a single import request.
pub const MAX_IMPORT_TOTAL_MESSAGES: usize = 100_000;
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
	pub warnings: Vec<ImportWarning>,
}

struct RawMessage {
	role: String,
	content: String,
	reasoning_content: Option<String>,
	created_at: Option<DateTime<Utc>>,
}

struct RawChat {
	title: Option<String>,
	is_pinned: bool,
	is_archived: bool,
	created_at: Option<DateTime<Utc>>,
	updated_at: Option<DateTime<Utc>>,
	messages: Vec<RawMessage>,
	dropped_count: usize,
}

type ChatReader = fn(&Value) -> Option<RawChat>;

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
	content_parts: Option<Vec<Value>>,
	#[serde(default)]
	tool_calls: Option<Vec<Value>>,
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
	parts: Option<Vec<Value>>,
	#[serde(default)]
	text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChatGptMetadata {
	#[serde(default)]
	is_visually_hidden_from_conversation: Option<bool>,
}

fn strip_nul(s: &str) -> String {
	s.chars().filter(|&c| c != '\u{0}').collect()
}

fn truncate_title(title: Option<String>) -> Option<String> {
	let cleaned = strip_nul(&title?);
	let trimmed = cleaned.trim().to_owned();
	if trimmed.is_empty() {
		return None;
	}
	if trimmed.chars().count() <= MAX_TITLE_CHARS {
		return Some(trimmed);
	}
	Some(trimmed.chars().take(MAX_TITLE_CHARS).collect())
}

fn timestamp_from_unix_f64(ts: f64) -> Option<DateTime<Utc>> {
	if !ts.is_finite() || ts <= 0.0 {
		return None;
	}
	#[allow(clippy::cast_possible_truncation)]
	let micros = (ts * 1_000_000.0) as i64;
	Utc.timestamp_micros(micros).single()
}

/// Rounds to the microseconds Postgres stores and drops times outside the years 1 to 9999.
fn storable_time(time: DateTime<Utc>) -> Option<DateTime<Utc>> {
	(1..=9999).contains(&time.year()).then(|| time.trunc_subsecs(6))
}

/// Makes the times of a message chain strictly increasing: a missing time, or one that is not later than the
/// previous one, becomes the previous time plus a microsecond. Leading messages without a time start at `start`.
fn increasing_times(times: &[Option<DateTime<Utc>>], start: DateTime<Utc>) -> Vec<DateTime<Utc>> {
	let mut previous: Option<DateTime<Utc>> = None;
	times
		.iter()
		.map(|time| {
			let next = match (previous, *time) {
				(None, time) => time.unwrap_or(start),
				(Some(previous), Some(time)) if time > previous => time,
				(Some(previous), _) => previous + Duration::microseconds(1),
			};
			previous = Some(next);
			next
		})
		.collect()
}

fn is_text_part(part: &Value) -> bool {
	match part {
		Value::String(_) => true,
		Value::Object(obj) => {
			let t = obj.get("type").and_then(Value::as_str);
			t == Some("text") || (t.is_none() && obj.get("text").is_some())
		}
		_ => false,
	}
}

fn part_text(part: &Value) -> Option<&str> {
	match part {
		Value::String(s) => Some(s.as_str()),
		Value::Object(obj) => obj.get("text").and_then(Value::as_str),
		_ => None,
	}
}

fn part_name(part: &Value) -> Option<&str> {
	let Value::Object(obj) = part else {
		return None;
	};
	obj.get("filename")
		.and_then(Value::as_str)
		.or_else(|| obj.get("name").and_then(Value::as_str))
		.filter(|s| !s.is_empty())
}

fn extract_text_from_parts(parts: &[Value]) -> String {
	parts
		.iter()
		.filter(|p| is_text_part(p))
		.filter_map(part_text)
		.filter(|s| !s.is_empty())
		.collect::<Vec<_>>()
		.join("\n")
}

fn count_non_text_parts(parts: &[Value]) -> usize {
	parts.iter().filter(|p| !is_text_part(p)).count()
}

fn attachment_placeholders(parts: &[Value]) -> Vec<String> {
	parts
		.iter()
		.filter(|p| !is_text_part(p))
		.map(|p| match part_name(p) {
			Some(name) => format!("📎 {name}"),
			None => String::from("📎"),
		})
		.collect()
}

/// Returns the text of a message, or a placeholder line per attachment when it has no text.
fn message_content(text: &str, parts: &[Value]) -> Option<String> {
	let text = strip_nul(text);
	if !text.trim().is_empty() {
		return Some(text);
	}
	let placeholders = attachment_placeholders(parts);
	(!placeholders.is_empty()).then(|| strip_nul(&placeholders.join("\n")))
}

fn read_oxide_chat(raw: &Value) -> Option<RawChat> {
	let export = OxideChatExport::deserialize(raw).ok()?;
	let mut messages = Vec::with_capacity(export.messages.len());
	let mut dropped_count = 0;

	for msg in export.messages {
		let role = msg.role.trim().to_ascii_lowercase();
		if role != "user" && role != "assistant" {
			continue;
		}
		let parts = msg.content_parts.unwrap_or_default();
		dropped_count += count_non_text_parts(&parts) + msg.tool_calls.map_or(0, |calls| calls.len());

		let text = if msg.content.trim().is_empty() { extract_text_from_parts(&parts) } else { msg.content };
		let Some(content) = message_content(&text, &parts) else {
			continue;
		};
		messages.push(RawMessage {
			role,
			content,
			reasoning_content: msg.reasoning_content.map(|r| strip_nul(&r)).filter(|r| !r.trim().is_empty()),
			created_at: msg.created_at,
		});
	}

	Some(RawChat {
		title: export.chat.title,
		is_pinned: export.chat.is_pinned,
		is_archived: export.chat.is_archived,
		created_at: export.chat.created_at,
		updated_at: export.chat.updated_at,
		messages,
		dropped_count,
	})
}

fn extract_chatgpt_text(content: &ChatGptContent) -> String {
	if let Some(parts) = &content.parts {
		let text = extract_text_from_parts(parts);
		if !text.trim().is_empty() {
			return text;
		}
	}
	content.text.clone().unwrap_or_default()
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

fn walk_chatgpt_chain<'a>(conv: &'a ChatGptConversation, start_id: &str) -> Vec<&'a ChatGptNode> {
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
	chain
}

fn read_chatgpt_chat(raw: &Value) -> Option<RawChat> {
	let conv = ChatGptConversation::deserialize(raw).ok()?;
	let chain = pick_chatgpt_leaf(&conv).map(|leaf| walk_chatgpt_chain(&conv, leaf)).unwrap_or_default();
	let mut messages = Vec::with_capacity(chain.len());
	let mut dropped_count = 0;

	for msg in chain.into_iter().filter_map(|node| node.message.as_ref()) {
		if msg.metadata.as_ref().and_then(|m| m.is_visually_hidden_from_conversation) == Some(true) {
			continue;
		}
		let role = msg.author.as_ref().map_or("", |a| a.role.as_str());
		if role == "tool" {
			dropped_count += 1;
		}
		let Some(content) = msg.content.as_ref().filter(|_| role == "user" || role == "assistant") else {
			continue;
		};
		let parts = content.parts.as_deref().unwrap_or_default();
		dropped_count += count_non_text_parts(parts);

		let Some(content) = message_content(&extract_chatgpt_text(content), parts) else {
			continue;
		};
		messages.push(RawMessage {
			role: role.to_owned(),
			content,
			reasoning_content: None,
			created_at: msg.create_time.and_then(timestamp_from_unix_f64),
		});
	}

	Some(RawChat {
		is_pinned: false,
		is_archived: false,
		created_at: conv.create_time.and_then(timestamp_from_unix_f64),
		updated_at: conv.update_time.and_then(timestamp_from_unix_f64),
		title: conv.title,
		messages,
		dropped_count,
	})
}

fn raw_title(raw: &Value) -> Option<String> {
	let title = raw.get("title").or_else(|| raw.get("chat")?.get("title"))?;
	truncate_title(title.as_str().map(str::to_owned))
}

/// Turns one entry of the file into a chat, or the warning that explains why it was skipped.
fn normalize_chat(raw: &Value, read: ChatReader, now: DateTime<Utc>) -> Result<(ImportedChat, usize), (ImportWarningReason, Option<usize>)> {
	let chat = read(raw).ok_or((ImportWarningReason::Malformed, None))?;
	if chat.messages.is_empty() {
		return Err((ImportWarningReason::NoMessages, None));
	}
	if chat.messages.len() > MAX_IMPORT_MESSAGES_PER_CHAT {
		return Err((ImportWarningReason::TooManyMessages, Some(chat.messages.len())));
	}

	let times: Vec<_> = chat.messages.iter().map(|m| m.created_at.and_then(storable_time)).collect();
	let chat_created_at = chat.created_at.and_then(storable_time);
	let start = chat_created_at.or_else(|| times.iter().flatten().next().copied()).unwrap_or_else(|| now.trunc_subsecs(6));
	let times = increasing_times(&times, start);
	let updated_at = chat.updated_at.and_then(storable_time).or_else(|| times.last().copied()).unwrap_or(start);

	let messages = chat
		.messages
		.into_iter()
		.zip(times)
		.map(|(msg, created_at)| ImportedMessage {
			role: msg.role,
			content: msg.content,
			reasoning_content: msg.reasoning_content,
			created_at,
		})
		.collect();
	let imported = ImportedChat {
		title: truncate_title(chat.title),
		is_pinned: chat.is_pinned,
		is_archived: chat.is_archived,
		created_at: chat_created_at.unwrap_or(start),
		updated_at,
		messages,
	};
	Ok((imported, chat.dropped_count))
}

fn detect_reader(item: &Value) -> Option<ChatReader> {
	let map = item.as_object()?;
	if map.contains_key("chat") && map.contains_key("messages") {
		return Some(read_oxide_chat);
	}
	map.contains_key("mapping").then_some(read_chatgpt_chat as ChatReader)
}

fn parse_list(items: &[Value], read: ChatReader) -> Result<ParsedImport, ChatImportError> {
	if items.len() > MAX_IMPORT_CHATS {
		return Err(ChatImportError::TooManyChats);
	}
	let now = Utc::now();
	let mut chats = Vec::with_capacity(items.len());
	let mut warnings = Vec::new();
	let mut total_messages = 0;

	for (index, raw) in items.iter().enumerate() {
		let (reason, count) = match normalize_chat(raw, read, now) {
			Ok((chat, dropped_count)) => {
				total_messages += chat.messages.len();
				if total_messages > MAX_IMPORT_TOTAL_MESSAGES {
					return Err(ChatImportError::TooManyMessages);
				}
				chats.push(chat);
				if dropped_count == 0 {
					continue;
				}
				(ImportWarningReason::ContentDropped, Some(dropped_count))
			}
			Err(skipped) => skipped,
		};
		warnings.push(ImportWarning { reason, index: index + 1, title: raw_title(raw), count });
	}

	if chats.is_empty() {
		return Err(ChatImportError::EmptyImport);
	}
	Ok(ParsedImport { skipped_count: items.len() - chats.len(), chats, warnings })
}

/// Detects the export format and parses raw JSON bytes into normalized chats.
///
/// Supports:
/// - `OxideChat` single-chat JSON (`{ "chat": ..., "messages": [...] }`)
/// - `OxideChat` multi-chat JSON array (`[ { "chat": ..., "messages": [...] }, ... ]`)
/// - `ChatGPT` `conversations.json` array (`[ { "mapping": { ... }, "current_node": ... }, ... ]`)
///
/// The format is detected from the first recognisable item, not only the first.
/// Malformed items are skipped with a warning instead of rejecting the file.
///
/// # Errors
///
/// Returns `ChatImportError` if the JSON is malformed, the format is unrecognized,
/// limits are exceeded, or no importable conversations with messages exist.
pub fn parse_import_payload(bytes: &[u8]) -> Result<ParsedImport, ChatImportError> {
	let items = match serde_json::from_slice(bytes).map_err(|_| ChatImportError::InvalidJson)? {
		Value::Array(items) => items,
		value => vec![value],
	};
	if items.is_empty() {
		return Err(ChatImportError::EmptyImport);
	}
	let read = items.iter().find_map(detect_reader).ok_or(ChatImportError::UnsupportedFormat)?;
	parse_list(&items, read)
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

		let chat_ids = Self::insert_imported_batch(&mut *tx, user_id, workspace_id, &parsed.chats).await?;
		Message::insert_imported_batch(&mut *tx, &chat_ids, &parsed.chats).await?;

		tx.commit().await?;

		let workspace = workspace_id.copied();
		let created_chats: Vec<ChatResponse> = parsed
			.chats
			.iter()
			.zip(chat_ids.iter())
			.map(|(imported, &chat_id)| ChatResponse {
				id: chat_id,
				workspace_id: workspace,
				title: imported.title.clone(),
				is_pinned: imported.is_pinned,
				is_archived: imported.is_archived,
				branched_from_chat_id: None,
				branched_from_message_id: None,
				sampling: ChatSampling::default(),
				subagent: None,
				subagent_model_id: None,
				message_count: i64::try_from(imported.messages.len()).unwrap_or(i64::MAX),
				last_message_at: imported.messages.last().map(|m| m.created_at),
				created_at: imported.created_at,
				updated_at: imported.updated_at,
			})
			.collect();

		Ok(ImportChatsResponse {
			imported_count: created_chats.len(),
			chats: created_chats,
			skipped_count: parsed.skipped_count,
			warnings: parsed.warnings,
		})
	}
}
