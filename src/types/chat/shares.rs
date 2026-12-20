use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, Utc};
use rand::Rng;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

use crate::types::User;
use crate::types::models::Model;

use super::{Chat, Message};

/// Number of cryptographically random bytes in each share token (192 bits >= 128 bits).
const SHARE_TOKEN_BYTES: usize = 24;

/// Access policy for a shared conversation snapshot.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ShareVisibility {
	#[default]
	Authenticated,
	Public,
}

impl ShareVisibility {
	#[must_use]
	pub const fn as_str(self) -> &'static str {
		match self {
			Self::Authenticated => "authenticated",
			Self::Public => "public",
		}
	}

	#[must_use]
	pub fn from_db(value: &str) -> Self {
		match value {
			"public" => Self::Public,
			_ => Self::Authenticated,
		}
	}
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

impl ChatShareError {
	#[must_use]
	pub const fn reason(&self) -> &'static str {
		match self {
			Self::TemporaryChatNotShareable => "temporary_chat_not_shareable",
			Self::SubagentNotShareable => "subagent_not_shareable",
			Self::NotFound => "not_found",
			Self::NotAuthenticated => "not_authenticated",
			Self::Database(_) => "database_error",
		}
	}
}

/// One redacted message inside an immutable conversation share snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SharedMessageSnapshot {
	pub role: String,
	pub content: String,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub reasoning_content: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	pub model_key: Option<String>,
	pub created_at: DateTime<Utc>,
}

/// Immutable active-fork snapshot stored on a `chat_shares` row.
///
/// Redacts owner PII, workspace ID, cost details, usage details, internal tool metadata,
/// and inactive edit forks.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatShareSnapshot {
	pub title: Option<String>,
	pub messages: Vec<SharedMessageSnapshot>,
	pub captured_at: DateTime<Utc>,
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

/// Share management response returned to the chat owner.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ChatShareResponse {
	pub id: Uuid,
	pub token: String,
	pub chat_id: Uuid,
	pub visibility: ShareVisibility,
	pub message_count: usize,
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

struct ChatShareRow {
	id: Uuid,
	token: String,
	chat_id: Uuid,
	visibility: String,
	snapshot: sqlx::types::Json<ChatShareSnapshot>,
	created_at: DateTime<Utc>,
	updated_at: DateTime<Utc>,
}

impl From<ChatShareRow> for ChatShareResponse {
	fn from(row: ChatShareRow) -> Self {
		Self {
			id: row.id,
			token: row.token,
			chat_id: row.chat_id,
			visibility: ShareVisibility::from_db(&row.visibility),
			message_count: row.snapshot.0.messages.len(),
			created_at: row.created_at,
			updated_at: row.updated_at,
		}
	}
}

struct SharedChatViewRow {
	visibility: String,
	snapshot: sqlx::types::Json<ChatShareSnapshot>,
	created_at: DateTime<Utc>,
	updated_at: DateTime<Utc>,
}

/// Domain operations for revocable conversation snapshot shares.
pub struct ChatShare;

impl ChatShare {
	/// Generates a URL-safe cryptographic token with at least 128 bits of entropy (192 bits).
	#[must_use]
	pub fn generate_token() -> String {
		let mut bytes = [0u8; SHARE_TOKEN_BYTES];
		rand::rng().fill_bytes(&mut bytes);
		URL_SAFE_NO_PAD.encode(bytes)
	}

	/// Captures an immutable, redacted snapshot of the chat's active message fork.
	///
	/// # Errors
	///
	/// Returns a database error if the chat's active messages or model keys cannot be queried.
	pub async fn build_snapshot(pool: &PgPool, chat: &Chat) -> Result<ChatShareSnapshot, sqlx::Error> {
		let messages = Message::list_active_by_chat(pool, &chat.id).await?;
		let model_ids: Vec<Uuid> = messages.iter().filter_map(|m| m.model_id).collect();
		let model_keys = Model::model_keys_by_ids(pool, &model_ids).await?;

		let shared_messages = messages
			.into_iter()
			.filter(|m| !m.guard_blocked)
			.map(|m| {
				let model_key = m
					.request_settings
					.0
					.model_key
					.or_else(|| m.model_id.and_then(|id| model_keys.get(&id).cloned()));
				SharedMessageSnapshot {
					role: m.role,
					content: m.content,
					reasoning_content: m.reasoning_content,
					model_key,
					created_at: m.created_at,
				}
			})
			.collect();

		Ok(ChatShareSnapshot {
			title: chat.title.clone(),
			messages: shared_messages,
			captured_at: Utc::now(),
		})
	}

	/// Loads the active (non-revoked) share for a user's chat, or `None` if not shared yet.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` if the chat does not belong to `owner_id`,
	/// or a database error if the query fails.
	pub async fn find_active_for_chat(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid) -> Result<Option<ChatShareResponse>, ChatShareError> {
		let chat = Chat::find_by_id_and_user(pool, chat_id, owner_id).await?.ok_or(ChatShareError::NotFound)?;
		if chat.is_temporary {
			return Ok(None);
		}
		let row = sqlx::query_as!(
			ChatShareRow,
			r#"
			SELECT id, token, chat_id, visibility, snapshot AS "snapshot!: sqlx::types::Json<ChatShareSnapshot>", created_at, updated_at
			FROM chat_shares
			WHERE chat_id = $1 AND owner_id = $2 AND revoked_at IS NULL
			"#,
			chat_id,
			owner_id,
		)
		.fetch_optional(pool)
		.await?;
		Ok(row.map(ChatShareResponse::from))
	}

	/// Creates a new active share for `chat_id`, or refreshes and updates visibility of the existing active share.
	///
	/// Blocks sharing of temporary chats and subagent chats.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` if the chat does not belong to `owner_id`,
	/// `ChatShareError::TemporaryChatNotShareable` if the chat is temporary,
	/// `ChatShareError::SubagentNotShareable` if the chat is a subagent,
	/// or a database error if persistence fails.
	pub async fn create_or_update(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid, visibility: ShareVisibility) -> Result<ChatShareResponse, ChatShareError> {
		let chat = Self::require_shareable_chat(pool, chat_id, owner_id).await?;
		let snapshot = Self::build_snapshot(pool, &chat).await?;
		let snapshot_json = sqlx::types::Json(&snapshot);

		let existing = sqlx::query_as!(
			ChatShareRow,
			r#"
			UPDATE chat_shares
			SET visibility = $3, snapshot = $4, updated_at = NOW()
			WHERE chat_id = $1 AND owner_id = $2 AND revoked_at IS NULL
			RETURNING id, token, chat_id, visibility, snapshot AS "snapshot!: sqlx::types::Json<ChatShareSnapshot>", created_at, updated_at
			"#,
			chat_id,
			owner_id,
			visibility.as_str(),
			snapshot_json as _,
		)
		.fetch_optional(pool)
		.await?;

		if let Some(row) = existing {
			return Ok(ChatShareResponse::from(row));
		}

		let token = Self::generate_token();
		let inserted = sqlx::query_as!(
			ChatShareRow,
			r#"
			INSERT INTO chat_shares (token, chat_id, owner_id, visibility, snapshot)
			VALUES ($1, $2, $3, $4, $5)
			RETURNING id, token, chat_id, visibility, snapshot AS "snapshot!: sqlx::types::Json<ChatShareSnapshot>", created_at, updated_at
			"#,
			token,
			chat_id,
			owner_id,
			visibility.as_str(),
			snapshot_json as _,
		)
		.fetch_one(pool)
		.await?;

		Ok(ChatShareResponse::from(inserted))
	}

	/// Updates visibility and/or refreshes the snapshot of an existing active share.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` if the chat or active share does not exist,
	/// `ChatShareError::TemporaryChatNotShareable` / `ChatShareError::SubagentNotShareable` if disallowed,
	/// or a database error if the update fails.
	pub async fn update_for_chat(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid, req: &UpdateChatShareRequest) -> Result<ChatShareResponse, ChatShareError> {
		let chat = Self::require_shareable_chat(pool, chat_id, owner_id).await?;
		let refreshed_snapshot = if req.refresh_snapshot {
			Some(sqlx::types::Json(Self::build_snapshot(pool, &chat).await?))
		} else {
			None
		};
		let visibility = req.visibility.map(ShareVisibility::as_str);

		let updated = sqlx::query_as!(
			ChatShareRow,
			r#"
			UPDATE chat_shares
			SET visibility = COALESCE($3, visibility),
			    snapshot = COALESCE($4, snapshot),
			    updated_at = NOW()
			WHERE chat_id = $1 AND owner_id = $2 AND revoked_at IS NULL
			RETURNING id, token, chat_id, visibility, snapshot AS "snapshot!: sqlx::types::Json<ChatShareSnapshot>", created_at, updated_at
			"#,
			chat_id,
			owner_id,
			visibility,
			refreshed_snapshot as Option<sqlx::types::Json<ChatShareSnapshot>>,
		)
		.fetch_optional(pool)
		.await?
		.ok_or(ChatShareError::NotFound)?;

		Ok(ChatShareResponse::from(updated))
	}

	/// Revokes the active share for `chat_id` so its token immediately returns `404 Not Found`.
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound` if no active share exists for `owner_id` on `chat_id`,
	/// or a database error if the update fails.
	pub async fn revoke_for_chat(pool: &PgPool, chat_id: &Uuid, owner_id: &Uuid) -> Result<(), ChatShareError> {
		let result = sqlx::query!(
			r#"
			UPDATE chat_shares
			SET revoked_at = NOW(), updated_at = NOW()
			WHERE chat_id = $1 AND owner_id = $2 AND revoked_at IS NULL
			"#,
			chat_id,
			owner_id,
		)
		.execute(pool)
		.await?;

		if result.rows_affected() == 0 {
			return Err(ChatShareError::NotFound);
		}
		Ok(())
	}

	/// Fetches a read-only shared conversation by token, enforcing visibility and revocation rules.
	///
	/// Unknown, revoked, or cascade-deleted tokens all return `ChatShareError::NotFound` (`404`).
	/// Authenticated shares without a signed-in `viewer` return `ChatShareError::NotAuthenticated` (`401`).
	///
	/// # Errors
	///
	/// Returns `ChatShareError::NotFound`, `ChatShareError::NotAuthenticated`, or a database error.
	pub async fn fetch_by_token(pool: &PgPool, token: &str, viewer: Option<&User>) -> Result<SharedChatResponse, ChatShareError> {
		let row = sqlx::query_as!(
			SharedChatViewRow,
			r#"
			SELECT visibility, snapshot AS "snapshot!: sqlx::types::Json<ChatShareSnapshot>", created_at, updated_at
			FROM chat_shares
			WHERE token = $1 AND revoked_at IS NULL
			"#,
			token,
		)
		.fetch_optional(pool)
		.await?
		.ok_or(ChatShareError::NotFound)?;

		let visibility = ShareVisibility::from_db(&row.visibility);
		if visibility == ShareVisibility::Authenticated && viewer.is_none() {
			return Err(ChatShareError::NotAuthenticated);
		}

		Ok(SharedChatResponse {
			visibility,
			snapshot: row.snapshot.0,
			created_at: row.created_at,
			updated_at: row.updated_at,
		})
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
