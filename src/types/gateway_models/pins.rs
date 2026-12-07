//! Pins: a conversation of a stateless client stays with the target that served it, so the provider's prompt cache
//! is reused instead of paid for again. A pin is only a preference: a target that fails or may no longer be used is
//! passed over and the pin moves to the target that answered.

use crate::types::conversation::{MessageHash, message_hash, message_texts, prefix_hashes};
use axum::http::HeaderMap;
use omniference::types::{ChatRequestIR, Role};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

/// Headers a client names its session with (generic, Codex, Claude Code); the first one present counts.
pub const SESSION_HEADERS: [&str; 3] = ["x-session-id", "session_id", "x-claude-code-session-id"];
/// Request metadata key carrying the hex hash of the client's session header.
pub const GATEWAY_SESSION_METADATA_KEY: &str = "oxide_gateway_session";

/// The `gateway_route_pins` table.
pub struct GatewayRoutePin;

fn tagged(tag: &str, value: &str) -> MessageHash {
	let mut hasher = Sha256::new();
	hasher.update(tag.as_bytes());
	hasher.update(value.as_bytes());
	hasher.finalize().into()
}

/// A hash of the first session header the request carries.
#[must_use]
pub fn session_hash(headers: &HeaderMap) -> Option<MessageHash> {
	SESSION_HEADERS
		.iter()
		.find_map(|name| headers.get(*name)?.to_str().ok().map(str::trim).filter(|value| !value.is_empty()))
		.map(|value| tagged("session:", value))
}

/// A hash of the client's explicit prompt cache key, when non-empty.
#[must_use]
pub fn cache_key_hash(cache_key: Option<&str>) -> Option<MessageHash> {
	cache_key
		.map(str::trim)
		.filter(|key| !key.is_empty())
		.map(|key| tagged("cache:", key))
}

/// What a request's conversation is pinned under: the client's cache key, else its session header, else the
/// conversation's start (its messages up to the first user message), which every later turn sends again.
#[must_use]
pub fn pin_key(request: &ChatRequestIR) -> Option<MessageHash> {
	if let Some(cache_key) = cache_key_hash(request.cache_key.as_deref()) {
		return Some(cache_key);
	}
	if let Some(session) = request.metadata.get(GATEWAY_SESSION_METADATA_KEY).and_then(|hex| decode_hash(hex)) {
		return Some(session);
	}
	let start = request
		.messages
		.iter()
		.position(|message| message.role == Role::User)
		.map_or(request.messages.len(), |index| index + 1);
	let texts = message_texts(&request.messages[..start]);
	let hashes: Vec<MessageHash> = (0..texts.len()).map(|index| message_hash(&texts, index, 0)).collect();
	prefix_hashes(&hashes).pop()
}

fn decode_hash(hex: &str) -> Option<MessageHash> {
	let bytes: Vec<u8> = (0..hex.len())
		.step_by(2)
		.map(|index| hex.get(index..index + 2).and_then(|pair| u8::from_str_radix(pair, 16).ok()))
		.collect::<Option<_>>()?;
	bytes.try_into().ok()
}

impl GatewayRoutePin {
	/// The target the key's conversation is pinned to, while the pin was used within the last hour.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn find(pool: &PgPool, api_key_id: &Uuid, gateway_model_id: &Uuid, key: &MessageHash) -> Result<Option<Uuid>, sqlx::Error> {
		sqlx::query_scalar!(
			"SELECT model_id FROM gateway_route_pins
			 WHERE api_key_id = $1 AND gateway_model_id = $2 AND conversation = $3 AND last_used_at > NOW() - INTERVAL '1 hour'",
			api_key_id,
			gateway_model_id,
			key.as_slice()
		)
		.fetch_optional(pool)
		.await
	}

	/// Pins the key's conversation to `model_id`, or renews the pin, after that target answered.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn renew(pool: &PgPool, api_key_id: &Uuid, gateway_model_id: &Uuid, key: &MessageHash, model_id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query!(
			"INSERT INTO gateway_route_pins (api_key_id, gateway_model_id, conversation, model_id) VALUES ($1, $2, $3, $4)
			 ON CONFLICT (api_key_id, gateway_model_id, conversation) DO UPDATE SET model_id = EXCLUDED.model_id, last_used_at = NOW()",
			api_key_id,
			gateway_model_id,
			key.as_slice(),
			model_id
		)
		.execute(pool)
		.await?;
		Ok(())
	}

	/// Marks the key's conversation as used now while it is still pinned to `model_id`; a pin that moved meanwhile, or
	/// a missing one, is left as it is.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn touch(pool: &PgPool, api_key_id: &Uuid, gateway_model_id: &Uuid, key: &MessageHash, model_id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query!(
			"UPDATE gateway_route_pins SET last_used_at = NOW()
			 WHERE api_key_id = $1 AND gateway_model_id = $2 AND conversation = $3 AND model_id = $4",
			api_key_id,
			gateway_model_id,
			key.as_slice(),
			model_id
		)
		.execute(pool)
		.await?;
		Ok(())
	}

	/// Deletes pins unused for an hour.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn prune(pool: &PgPool) -> Result<u64, sqlx::Error> {
		let deleted = sqlx::query!("DELETE FROM gateway_route_pins WHERE last_used_at <= NOW() - INTERVAL '1 hour'")
			.execute(pool)
			.await?;
		Ok(deleted.rows_affected())
	}
}
