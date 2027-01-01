use super::ScimToken;
use super::tokens::{SECRET_TAIL, split_token};
use crate::utils::auth::hash_api_secret;
use sqlx::{FromRow, Postgres, Transaction};
use uuid::Uuid;

/// An active token, as the configuration file is compared with it.
#[derive(Debug, FromRow)]
pub struct StoredScimToken {
	pub id: Uuid,
	#[sqlx(rename = "oauth_provider_id")]
	pub provider_id: Uuid,
	secret_hash: String,
}

impl StoredScimToken {
	/// Whether an identity provider that sends `token` is authenticated by this one.
	#[must_use]
	pub fn has_secret(&self, token: &str) -> bool {
		let is_made_here = split_token(token).is_some_and(|(id, secret)| id == self.id && self.secret_hash == hash_api_secret(secret));
		is_made_here || self.secret_hash == hash_api_secret(token)
	}
}

impl ScimToken {
	/// Every token that is not revoked, locked until the transaction ends.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_active(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<StoredScimToken>, sqlx::Error> {
		sqlx::query_as("SELECT id, oauth_provider_id, secret_hash FROM scim_tokens WHERE revoked_at IS NULL ORDER BY created_at, id FOR UPDATE")
			.fetch_all(&mut **tx)
			.await
	}

	/// Creates a token whose secret the configuration file chose. All of it is hashed, since it does not name its ID.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, provider_id: &Uuid, name: &str, secret: &str) -> Result<Uuid, sqlx::Error> {
		let last_four = &secret[secret.len().saturating_sub(SECRET_TAIL)..];
		sqlx::query_scalar("INSERT INTO scim_tokens (name, oauth_provider_id, secret_hash, last_four) VALUES ($1, $2, $3, $4) RETURNING id")
			.bind(name)
			.bind(provider_id)
			.bind(hash_api_secret(secret))
			.bind(last_four)
			.fetch_one(&mut **tx)
			.await
	}

	/// Revokes a token because of the configuration file.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn revoke_in(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE scim_tokens SET revoked_at = NOW() WHERE id = $1 AND revoked_at IS NULL")
			.bind(id)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}
}
