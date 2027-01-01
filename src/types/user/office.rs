use super::{OfficeSessionResponse, SessionClient, User};
use crate::utils::auth::{SESSION_DURATION_DAYS, hash_api_secret, random_token};
use axum::http::{HeaderMap, Method, header};
use chrono::{Duration, Utc};
use sqlx::PgPool;
use uuid::Uuid;

const TOKEN_PREFIX: &str = "oxo_";

/// Routes the add-in may only read.
pub(crate) const READ_ROUTES: [&str; 22] = [
	"/api/v1/health",
	"/api/v1/base",
	"/api/v1/i18n/{locale}",
	"/api/v1/users/@me",
	"/api/v1/me/budget",
	"/api/v1/workspaces",
	"/api/v1/chats/search",
	"/api/v1/chats/{chat_id}/arena-rounds/{round_id}",
	"/api/v1/chats/{chat_id}/messages/{message_id}/siblings",
	"/api/v1/models",
	"/api/v1/models/{id}/provider-options",
	"/api/v1/knowledge-bases",
	"/api/v1/presets",
	"/api/v1/presets/{id}",
	"/api/v1/providers",
	"/api/v1/notices",
	"/api/v1/tools",
	"/api/v1/mcp-servers",
	"/api/v1/mcp-connections",
	"/api/v1/files/{id}",
	"/api/v1/images/{id}",
	"/api/v1/office/tools",
];

/// Routes the add-in may use with every method.
pub(crate) const CHAT_ROUTES: [&str; 19] = [
	"/api/v1/auth/logout",
	"/api/v1/users/@me/preferences",
	"/api/v1/models/{id}/favorite",
	"/api/v1/files",
	"/api/v1/chats",
	"/api/v1/chats/{id}",
	"/api/v1/chats/{id}/sampling",
	"/api/v1/chats/{id}/subagent-model",
	"/api/v1/chats/{id}/stop",
	"/api/v1/chats/{chat_id}/subagents/{agent_id}/cancel",
	"/api/v1/chats/{chat_id}/messages",
	"/api/v1/chats/{chat_id}/stream",
	"/api/v1/chats/{chat_id}/stream/tool-result",
	"/api/v1/chats/{chat_id}/arena-rounds/{round_id}/pick",
	"/api/v1/chats/{chat_id}/messages/{message_id}/edit",
	"/api/v1/chats/{chat_id}/messages/{message_id}/switch-fork",
	"/api/v1/chats/{chat_id}/messages/{message_id}/fork",
	"/api/v1/chats/{chat_id}/messages/{message_id}/branch",
	"/api/v1/chats/{chat_id}/messages/{message_id}/ui-state",
];

impl SessionClient {
	/// Whether a session of this client may call a route, given as the router's pattern.
	///
	/// The add-in runs next to documents from strangers, so its token only works for what its chat needs.
	#[must_use]
	pub fn may_call(self, method: &Method, route: &str) -> bool {
		match self {
			Self::Browser => true,
			Self::Office => CHAT_ROUTES.contains(&route) || (method == Method::GET && READ_ROUTES.contains(&route)),
		}
	}
}

/// The Office token of a request, if it carries one.
#[must_use]
pub fn office_token(headers: &HeaderMap) -> Option<&str> {
	let token = headers.get(header::AUTHORIZATION)?.to_str().ok()?.strip_prefix("Bearer ")?;
	token.starts_with(TOKEN_PREFIX).then_some(token)
}

impl User {
	/// Starts a session for the Office add-in. Only the token's hash is stored, so this is the one time it can be read.
	///
	/// Returns `None` when the user was disabled in the meantime.
	///
	/// # Errors
	///
	/// Returns a database error when the insert fails.
	pub async fn create_office_session(&self, pool: &PgPool) -> Result<Option<OfficeSessionResponse>, sqlx::Error> {
		let token = format!("{TOKEN_PREFIX}{}", random_token::<32>());
		let expires_at = Utc::now() + Duration::days(SESSION_DURATION_DAYS);
		let inserted = sqlx::query(
			"INSERT INTO sessions (user_id, expires_at, client, token_hash)
			 SELECT id, $2, 'office', $3 FROM users WHERE id = $1 AND disabled_at IS NULL FOR SHARE",
		)
		.bind(self.id)
		.bind(expires_at)
		.bind(hash_api_secret(&token))
		.execute(pool)
		.await?;
		Ok((inserted.rows_affected() > 0).then_some(OfficeSessionResponse { token, expires_at }))
	}

	/// Returns the session an Office token belongs to.
	///
	/// # Errors
	///
	/// Returns a database error when the lookup fails.
	pub async fn office_session_id(pool: &PgPool, token: &str) -> Result<Option<Uuid>, sqlx::Error> {
		sqlx::query_scalar("SELECT id FROM sessions WHERE token_hash = $1 AND expires_at > NOW()")
			.bind(hash_api_secret(token))
			.fetch_optional(pool)
			.await
	}
}
