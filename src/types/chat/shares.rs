use chrono::Utc;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use sqlx::types::Json;
use uuid::Uuid;

use crate::types::models::Model;
use crate::utils::auth::random_token;

use super::rows::SharedChatRow;
use super::{Chat, ChatShareResponse, ChatShareSnapshot, Message, MessagePart, SharedChatResponse, SharedMessageSnapshot, UpdateChatShareRequest};

/// Number of cryptographically random bytes in each share token (192 bits).
pub const SHARE_TOKEN_BYTES: usize = 24;

/// Access policy for a shared conversation snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ShareVisibility {
	#[default]
	Authenticated,
	Public,
}

/// Domain errors for chat share management and read-only viewing.
#[derive(Debug, thiserror::Error)]
pub enum ChatShareError {
	#[error("chat share not found")]
	NotFound,
	#[error("authentication required to view this share")]
	NotAuthenticated,
	#[error("temporary chats cannot be shared")]
	TemporaryChatNotShareable,
	#[error("subagent chats cannot be shared")]
	SubagentNotShareable,
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

/// The text of a message; the texts of separate tool steps, which `content` runs together, become paragraphs.
fn shared_content(content: String, parts: &[MessagePart]) -> String {
	let steps: Vec<&str> = parts
		.iter()
		.filter_map(|part| match part {
			MessagePart::Text { text } => Some(text.as_str()),
			_ => None,
		})
		.collect();
	if steps.concat() == content { steps.join("\n\n") } else { content }
}

impl SharedMessageSnapshot {
	/// Reduces a message to what a viewer may see; `None` when nothing of it is left to show.
	fn from_message(message: Message, model_key: Option<String>) -> Option<Self> {
		let parts: Vec<MessagePart> = message.content_parts.and_then(|parts| serde_json::from_value(parts).ok()).unwrap_or_default();
		let image_count = parts.iter().filter(|part| matches!(part, MessagePart::Image { .. })).count();
		let file_names: Vec<String> = parts
			.iter()
			.filter_map(|part| match part {
				MessagePart::File { filename, .. } => Some(filename.clone()),
				_ => None,
			})
			.collect();
		let content = shared_content(message.content, &parts);
		if content.trim().is_empty() && image_count == 0 && file_names.is_empty() {
			return None;
		}
		Some(Self {
			role: message.role,
			content,
			model_key,
			interactive_ui: message.request_settings.0.interactive_ui_provider_id.is_some(),
			image_count,
			file_names,
		})
	}
}

/// Domain operations for revocable conversation snapshot shares.
pub struct ChatShare;

impl ChatShare {
	/// Captures an immutable, redacted snapshot of the chat's active message fork, without reasoning, tool steps and
	/// the content of images and files. An answer a guard rule routed to another model names that model.
	///
	/// # Errors
	///
	/// Returns a database error if the chat's active messages or model keys cannot be queried.
	pub async fn build_snapshot(pool: &PgPool, chat: Chat) -> Result<ChatShareSnapshot, sqlx::Error> {
		let messages = Message::list_active_by_chat(pool, &chat.id).await?;
		let message_ids: Vec<Uuid> = messages.iter().map(|m| m.id).collect();
		let routed = Message::routed_models(pool, &message_ids).await?;
		let model_ids: Vec<Uuid> = messages.iter().filter_map(|m| m.model_id).chain(routed.values().map(|model| model.id)).collect();
		let model_keys = Model::model_keys_by_ids(pool, &model_ids).await?;

		let messages = messages
			.into_iter()
			.filter(|m| !m.guard_blocked)
			.filter_map(|mut m| {
				let model_key = match routed.get(&m.id) {
					Some(model) => model_keys.get(&model.id).cloned(),
					None => m.request_settings.0.model_key.take().or_else(|| m.model_id.and_then(|id| model_keys.get(&id).cloned())),
				};
				SharedMessageSnapshot::from_message(m, model_key)
			})
			.collect();

		Ok(ChatShareSnapshot { title: chat.title, messages, captured_at: Utc::now() })
	}

	/// Loads the share of a user's chat, or `None` if it is not shared.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` if the chat does not belong to `owner_id`,
	/// or a database error if the query fails.
	pub async fn find_for_chat(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid) -> Result<Option<ChatShareResponse>, ChatShareError> {
		if !Chat::exists_for_user(pool, chat_id, owner_id).await? {
			return Err(ChatShareError::NotFound);
		}
		let share = sqlx::query_as!(
			ChatShareResponse,
			r#"
			SELECT id, token, chat_id, visibility AS "visibility: ShareVisibility", created_at, updated_at
			FROM chat_shares
			WHERE chat_id = $1 AND owner_id = $2
			"#,
			chat_id,
			owner_id,
		)
		.fetch_optional(pool)
		.await?;
		Ok(share)
	}

	/// Shares `chat_id`; a chat that is already shared keeps its link and gets a new snapshot and visibility.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` if the chat does not belong to `owner_id`,
	/// `ChatShareError::TemporaryChatNotShareable` if the chat is temporary,
	/// `ChatShareError::SubagentNotShareable` if the chat is a subagent,
	/// or a database error if persistence fails.
	pub async fn create_or_update(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid, visibility: ShareVisibility) -> Result<ChatShareResponse, ChatShareError> {
		let chat = Self::require_shareable_chat(pool, chat_id, owner_id).await?;
		let snapshot = Self::build_snapshot(pool, chat).await?;

		let share = sqlx::query_as!(
			ChatShareResponse,
			r#"
			INSERT INTO chat_shares (token, chat_id, owner_id, visibility, snapshot)
			VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (chat_id) DO UPDATE
			SET visibility = EXCLUDED.visibility, snapshot = EXCLUDED.snapshot, updated_at = NOW()
			RETURNING id, token, chat_id, visibility AS "visibility: ShareVisibility", created_at, updated_at
			"#,
			random_token::<SHARE_TOKEN_BYTES>(),
			chat_id,
			owner_id,
			visibility as ShareVisibility,
			Json(snapshot) as Json<ChatShareSnapshot>,
		)
		.fetch_one(pool)
		.await?;
		Ok(share)
	}

	/// Updates visibility and/or refreshes the snapshot of an existing share.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` if the chat or share does not exist,
	/// `ChatShareError::TemporaryChatNotShareable` / `ChatShareError::SubagentNotShareable` if disallowed,
	/// or a database error if the update fails.
	pub async fn update_for_chat(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid, req: &UpdateChatShareRequest) -> Result<ChatShareResponse, ChatShareError> {
		let chat = Self::require_shareable_chat(pool, chat_id, owner_id).await?;
		let snapshot = if req.refresh_snapshot { Some(Json(Self::build_snapshot(pool, chat).await?)) } else { None };

		sqlx::query_as!(
			ChatShareResponse,
			r#"
			UPDATE chat_shares
			SET visibility = COALESCE($3, visibility),
			    snapshot = COALESCE($4, snapshot),
			    updated_at = NOW()
			WHERE chat_id = $1 AND owner_id = $2
			RETURNING id, token, chat_id, visibility AS "visibility: ShareVisibility", created_at, updated_at
			"#,
			chat_id,
			owner_id,
			req.visibility as Option<ShareVisibility>,
			snapshot as Option<Json<ChatShareSnapshot>>,
		)
		.fetch_optional(pool)
		.await?
		.ok_or(ChatShareError::NotFound)
	}

	/// Revokes the share of `chat_id`: its snapshot is deleted and its link answers `404` from then on.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` if `owner_id` does not share `chat_id`,
	/// or a database error if the delete fails.
	pub async fn revoke_for_chat(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid) -> Result<(), ChatShareError> {
		let result = sqlx::query!("DELETE FROM chat_shares WHERE chat_id = $1 AND owner_id = $2", chat_id, owner_id).execute(pool).await?;
		if result.rows_affected() == 0 {
			return Err(ChatShareError::NotFound);
		}
		Ok(())
	}

	/// Fetches a read-only shared conversation by token.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` (`404`) for an unknown or revoked token and while the owner's account is
	/// disabled, `ChatShareError::NotAuthenticated` (`401`) for an authenticated share without a signed-in viewer,
	/// or a database error.
	pub async fn fetch_by_token(pool: &PgPool, token: &str, signed_in: bool) -> Result<SharedChatResponse, ChatShareError> {
		let row = sqlx::query_as!(
			SharedChatRow,
			r#"
			SELECT s.visibility AS "visibility: ShareVisibility", s.snapshot AS "snapshot: Json<ChatShareSnapshot>", s.created_at, s.updated_at
			FROM chat_shares s
			JOIN users u ON u.id = s.owner_id
			WHERE s.token = $1 AND u.disabled_at IS NULL
			"#,
			token,
		)
		.fetch_optional(pool)
		.await?
		.ok_or(ChatShareError::NotFound)?;

		if row.visibility == ShareVisibility::Authenticated && !signed_in {
			return Err(ChatShareError::NotAuthenticated);
		}
		Ok(SharedChatResponse::from(row))
	}

	async fn require_shareable_chat(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid) -> Result<Chat, ChatShareError> {
		let chat = Chat::find_by_id_and_user(pool, chat_id, owner_id).await?.ok_or(ChatShareError::NotFound)?;
		if chat.is_temporary {
			return Err(ChatShareError::TemporaryChatNotShareable);
		}
		if chat.is_subagent() {
			return Err(ChatShareError::SubagentNotShareable);
		}
		Ok(chat)
	}
}
