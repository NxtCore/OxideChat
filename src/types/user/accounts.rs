use crate::types::oauth::OAuthUserInfo;
use crate::types::user::User;
use chrono::{DateTime, Utc};
use sqlx::PgPool;
use uuid::Uuid;

const SETUP_ADVISORY_LOCK_ID: i64 = 0x6F78_6373_6574_7570;

impl User {
	/// Creates the first admin user inside a transaction guarded by an advisory lock.
	///
	/// Returns `Ok(None)` when a user already exists, so concurrent first-time setup
	/// requests cannot create two admins.
	///
	/// # Errors
	///
	/// Returns a database error when the lock, the existence check, or any write fails.
	pub async fn create_first_admin(pool: &PgPool, email: &str, username: &str, password_hash: &str) -> Result<Option<Self>, sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(SETUP_ADVISORY_LOCK_ID).execute(&mut *tx).await?;
		let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM users)").fetch_one(&mut *tx).await?;
		if exists {
			return Ok(None);
		}
		let user: Self = sqlx::query_as(
			"INSERT INTO users (email, username, password_hash, auth_method)
			 VALUES ($1, $2, $3, 'local')
			 RETURNING *",
		)
		.bind(email)
		.bind(username)
		.bind(password_hash)
		.fetch_one(&mut *tx)
		.await?;
		sqlx::query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = 'admin'")
			.bind(user.id)
			.execute(&mut *tx)
			.await?;
		tx.commit().await?;
		Ok(Some(user))
	}

	/// Stores a new session row for a user; returns `false` and stores nothing when the user is disabled. The user's row is
	/// share-locked by the insert, so a session can never be stored after a concurrent disable deleted the user's sessions.
	///
	/// # Errors
	///
	/// Returns a database error when the insert fails.
	pub async fn insert_session(pool: &PgPool, session_id: Uuid, user_id: &Uuid, expires_at: DateTime<Utc>) -> Result<bool, sqlx::Error> {
		let inserted = sqlx::query!(
			"INSERT INTO sessions (id, user_id, expires_at) SELECT $1, id, $3 FROM users WHERE id = $2 AND disabled_at IS NULL FOR SHARE",
			session_id,
			user_id,
			expires_at
		)
		.execute(pool)
		.await?;
		Ok(inserted.rows_affected() > 0)
	}

	/// Returns the owner of a session, if the session exists.
	///
	/// # Errors
	///
	/// Returns a database error when the lookup fails.
	pub async fn session_owner(pool: &PgPool, session_id: &Uuid) -> Result<Option<Uuid>, sqlx::Error> {
		sqlx::query_scalar("SELECT user_id FROM sessions WHERE id = $1").bind(session_id).fetch_optional(pool).await
	}

	/// Deletes a session.
	///
	/// # Errors
	///
	/// Returns a database error when the delete fails.
	pub async fn delete_session(pool: &PgPool, session_id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("DELETE FROM sessions WHERE id = $1").bind(session_id).execute(pool).await?;
		Ok(())
	}

	/// Returns the user linked to an OAuth identity, if any.
	///
	/// # Errors
	///
	/// Returns a database error when the lookup fails.
	pub async fn find_by_identity(pool: &PgPool, provider: &str, provider_user_id: &str) -> Result<Option<Self>, sqlx::Error> {
		let user_id: Option<Uuid> = sqlx::query_scalar("SELECT user_id FROM user_identities WHERE provider = $1 AND provider_user_id = $2")
			.bind(provider)
			.bind(provider_user_id)
			.fetch_optional(pool)
			.await?;
		match user_id {
			Some(id) => sqlx::query_as("SELECT * FROM users WHERE id = $1").bind(id).fetch_one(pool).await.map(Some),
			None => Ok(None),
		}
	}

	/// The user SCIM provisioned for a sign-in provider with this `externalId`, so their first sign-in links to that account
	/// when the provider's subject is the same value. Only accounts without a password and without an identity of this
	/// provider count: `externalId` is writable through SCIM, so it must never move an account that already signs in.
	///
	/// # Errors
	///
	/// Returns a database error when the lookup fails.
	pub async fn find_by_scim_external_id(pool: &PgPool, provider: &str, external_id: &str) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as!(
			Self,
			"SELECT u.id, u.email, u.username, u.password_hash, u.auth_method, u.disabled_at, u.created_at
			 FROM users u JOIN scim_users su ON su.user_id = u.id
			 WHERE su.provider = $1 AND su.external_id = $2 AND u.password_hash IS NULL
			   AND NOT EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = u.id AND ui.provider = $1)",
			provider,
			external_id
		)
		.fetch_optional(pool)
		.await
	}

	/// Links a provider identity to this user.
	///
	/// Registration never verifies the email, so a password on the account may belong to someone who only
	/// claimed the address: the password and every session are removed, and the provider is the way in from now on. What
	/// else that person could have left behind goes too: personal API keys are revoked, MCP accounts removed and the user's
	/// own MCP servers turned off, because they would receive what this user's chats send to tools.
	///
	/// Nothing is written and `false` is returned when the account is disabled; the row stays locked until the link is
	/// stored, so a concurrent disable cannot slip in between.
	///
	/// # Errors
	///
	/// Returns a database error when a write fails.
	pub async fn link_identity(&self, pool: &PgPool, info: &OAuthUserInfo) -> Result<bool, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let enabled = sqlx::query_scalar!("SELECT disabled_at IS NULL AS \"enabled!\" FROM users WHERE id = $1 FOR UPDATE", self.id).fetch_optional(&mut *tx).await?;
		if enabled != Some(true) {
			return Ok(false);
		}
		sqlx::query(
			"INSERT INTO user_identities (user_id, provider, provider_user_id, provider_data)
			 VALUES ($1, $2, $3, $4)",
		)
		.bind(self.id)
		.bind(&info.provider)
		.bind(&info.provider_user_id)
		.bind(&info.raw_data)
		.execute(&mut *tx)
		.await?;
		let cleared = sqlx::query("UPDATE users SET password_hash = NULL, updated_at = NOW() WHERE id = $1 AND password_hash IS NOT NULL")
			.bind(self.id)
			.execute(&mut *tx)
			.await?;
		if cleared.rows_affected() > 0 {
			for statement in [
				"DELETE FROM sessions WHERE user_id = $1",
				"UPDATE gateway_api_keys SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL",
				"DELETE FROM mcp_connections WHERE user_id = $1",
				"DELETE FROM mcp_oauth_pending WHERE user_id = $1",
				"UPDATE mcp_servers SET is_enabled = FALSE, updated_at = NOW() WHERE owner_id = $1",
			] {
				sqlx::query(statement).bind(self.id).execute(&mut *tx).await?;
			}
		}
		tx.commit().await?;
		if cleared.rows_affected() > 0 {
			crate::types::gateway::cache::invalidate_access();
		}
		Ok(true)
	}

	/// Returns `base`, or `base` with the lowest free number appended when the name is taken.
	///
	/// # Errors
	///
	/// Returns a database error when a lookup fails.
	pub async fn unique_username(pool: &PgPool, base: &str) -> Result<String, sqlx::Error> {
		let mut candidate = base.to_string();
		let mut number = 0u64;
		while Self::username_exists(pool, &candidate, None).await? {
			number += 1;
			candidate = format!("{base}{number}");
		}
		Ok(candidate)
	}

	/// Creates a user from an OAuth login, grants the `user` role and links the identity.
	///
	/// # Errors
	///
	/// Returns a database error when any write fails; nothing is stored then.
	pub async fn create_from_oauth(pool: &PgPool, email: &str, username: &str, info: &OAuthUserInfo) -> Result<Self, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let user: Self = sqlx::query_as(
			"INSERT INTO users (email, username, auth_method)
			 VALUES ($1, $2, 'oauth')
			 RETURNING *",
		)
		.bind(email)
		.bind(username)
		.fetch_one(&mut *tx)
		.await?;
		sqlx::query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = 'user'")
			.bind(user.id)
			.execute(&mut *tx)
			.await?;
		sqlx::query(
			"INSERT INTO user_identities (user_id, provider, provider_user_id, provider_data)
			 VALUES ($1, $2, $3, $4)",
		)
		.bind(user.id)
		.bind(&info.provider)
		.bind(&info.provider_user_id)
		.bind(&info.raw_data)
		.execute(&mut *tx)
		.await?;
		tx.commit().await?;
		Ok(user)
	}
}
