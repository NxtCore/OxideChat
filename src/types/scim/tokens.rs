use super::{CreateScimTokenRequest, CreatedScimTokenResponse, ScimContext, ScimProviderSummary, ScimTokenResponse, ScimTokensResponse};
use crate::logging::AuditLog;
use crate::types::AuditEntry;
use crate::utils::auth::hash_api_secret;
use chrono::{DateTime, Utc};
use rand::{RngExt, distr::Alphanumeric};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

const TOKEN_PREFIX: &str = "oxs_";
const SECRET_LENGTH: usize = 48;
const MAX_NAME_LENGTH: usize = 100;

/// A token row joined with its sign-in provider.
struct TokenRow {
	id: Uuid,
	name: String,
	provider_id: Uuid,
	provider_name: String,
	provider_slug: String,
	last_four: String,
	created_at: DateTime<Utc>,
	last_used_at: Option<DateTime<Utc>>,
	revoked_at: Option<DateTime<Utc>>,
}

impl TokenRow {
	fn into_response(self) -> ScimTokenResponse {
		ScimTokenResponse {
			id: self.id,
			name: self.name,
			provider: ScimProviderSummary {
				id: self.provider_id,
				name: self.provider_name,
				slug: self.provider_slug,
			},
			last_four: self.last_four,
			created_at: self.created_at,
			last_used_at: self.last_used_at,
			revoked_at: self.revoked_at,
		}
	}
}

/// Admin-made bearer tokens an identity provider uses for SCIM; stored as SHA-256 like gateway keys.
pub struct ScimToken;

impl ScimToken {
	/// Lists every token, newest first, and the sign-in providers a new one can be tied to.
	///
	/// # Errors
	/// Returns the database error when a query fails.
	pub async fn list(pool: &PgPool) -> Result<ScimTokensResponse, sqlx::Error> {
		let tokens = sqlx::query_as!(
			TokenRow,
			r#"SELECT t.id, t.name, p.id AS provider_id, p.name AS provider_name, p.slug AS provider_slug, t.last_four, t.created_at, t.last_used_at, t.revoked_at
			 FROM scim_tokens t JOIN oauth_providers p ON p.id = t.oauth_provider_id
			 ORDER BY t.created_at DESC"#
		)
		.fetch_all(pool)
		.await?;
		let providers = sqlx::query_as!(ScimProviderSummary, "SELECT id, name, slug FROM oauth_providers ORDER BY name").fetch_all(pool).await?;
		Ok(ScimTokensResponse {
			tokens: tokens.into_iter().map(TokenRow::into_response).collect(),
			providers,
		})
	}

	/// Creates a token for a sign-in provider and returns its secret once. `None` when the name is empty or too long.
	///
	/// # Errors
	/// Returns the database error when a write fails, a foreign key violation for a sign-in provider that does not exist.
	pub async fn create(pool: &PgPool, actor_id: &Uuid, request: &CreateScimTokenRequest) -> Result<Option<CreatedScimTokenResponse>, sqlx::Error> {
		let name = request.name.trim();
		if name.is_empty() || name.chars().count() > MAX_NAME_LENGTH {
			return Ok(None);
		}
		let id = Uuid::new_v4();
		let secret: String = rand::rng().sample_iter(Alphanumeric).take(SECRET_LENGTH).map(char::from).collect();
		let last_four = &secret[SECRET_LENGTH - 4..];
		let mut tx = pool.begin().await?;
		sqlx::query!(
			"INSERT INTO scim_tokens (id, name, oauth_provider_id, secret_hash, last_four, created_by) VALUES ($1, $2, $3, $4, $5, $6)",
			id,
			name,
			request.provider_id,
			hash_api_secret(&secret),
			last_four,
			actor_id
		)
		.execute(&mut *tx)
		.await?;
		let entry = AuditEntry {
			event: "scim_token_created",
			actor_id,
			target_type: "scim_token",
			target_id: &id,
			metadata: json!({ "name": name, "provider_id": request.provider_id }),
		};
		AuditLog::write(&mut tx, entry).await?;
		let token = Self::find(&mut *tx, &id).await?.ok_or(sqlx::Error::RowNotFound)?;
		tx.commit().await?;
		Ok(Some(CreatedScimTokenResponse {
			token,
			secret: format!("{TOKEN_PREFIX}{}_{secret}", id.simple()),
		}))
	}

	async fn find(executor: impl sqlx::PgExecutor<'_>, id: &Uuid) -> Result<Option<ScimTokenResponse>, sqlx::Error> {
		let row = sqlx::query_as!(
			TokenRow,
			r#"SELECT t.id, t.name, p.id AS provider_id, p.name AS provider_name, p.slug AS provider_slug, t.last_four, t.created_at, t.last_used_at, t.revoked_at
			 FROM scim_tokens t JOIN oauth_providers p ON p.id = t.oauth_provider_id
			 WHERE t.id = $1"#,
			id
		)
		.fetch_optional(executor)
		.await?;
		Ok(row.map(TokenRow::into_response))
	}

	/// Revokes a token for good. Returns whether a token that was still active was revoked.
	///
	/// # Errors
	/// Returns the database error when a write fails.
	pub async fn revoke(pool: &PgPool, actor_id: &Uuid, id: &Uuid) -> Result<bool, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let revoked = sqlx::query!("UPDATE scim_tokens SET revoked_at = NOW(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL", id, actor_id)
			.execute(&mut *tx)
			.await?
			.rows_affected() > 0;
		if revoked {
			let entry = AuditEntry {
				event: "scim_token_revoked",
				actor_id,
				target_type: "scim_token",
				target_id: id,
				metadata: json!({}),
			};
			AuditLog::write(&mut tx, entry).await?;
		}
		tx.commit().await?;
		Ok(revoked)
	}

	/// The context of a bearer token that exists and is not revoked; notes when it was last used, at most once a minute.
	///
	/// # Errors
	/// Returns the database error when the lookup fails.
	pub async fn authenticate(pool: &PgPool, token: &str) -> Result<Option<ScimContext>, sqlx::Error> {
		let Some((id, secret)) = token.strip_prefix(TOKEN_PREFIX).and_then(|rest| rest.split_once('_')) else {
			return Ok(None);
		};
		let Ok(id) = Uuid::parse_str(id) else {
			return Ok(None);
		};
		let row = sqlx::query!(
			r#"SELECT t.name, t.secret_hash, t.last_used_at, p.slug AS provider
			 FROM scim_tokens t JOIN oauth_providers p ON p.id = t.oauth_provider_id
			 WHERE t.id = $1 AND t.revoked_at IS NULL"#,
			id
		)
		.fetch_optional(pool)
		.await?;
		let Some(row) = row.filter(|row| row.secret_hash == hash_api_secret(secret)) else {
			return Ok(None);
		};
		if row.last_used_at.is_none_or(|at| at < Utc::now() - chrono::Duration::minutes(1)) {
			sqlx::query!("UPDATE scim_tokens SET last_used_at = NOW() WHERE id = $1", id).execute(pool).await?;
		}
		Ok(Some(ScimContext {
			token_id: id,
			token_name: row.name,
			provider: row.provider,
		}))
	}
}
