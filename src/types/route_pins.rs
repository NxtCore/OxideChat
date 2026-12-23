//! Route pins keep a conversation on one model. A guard reroute pins a web chat to the model it sent it to, because its
//! history now holds what the rule matched. Gateway models (HEN-141) are meant to pin stateless conversations the
//! same way, by the hashes of [`crate::types::conversation`], and to add an upstream provider to the pin.

use sqlx::PgPool;
use uuid::Uuid;

use crate::types::ImportedChat;

/// Why a conversation is pinned.
pub const PIN_REASON_GUARD: &str = "guard";

/// A web chat's pin.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct RoutePin {
	/// `None` once the pinned model was deleted; the conversation must not fall back to its first model then.
	pub model_id: Option<Uuid>,
}

impl RoutePin {
	/// The chat's guard pin, if a rule rerouted it.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn guard_for_chat(pool: &PgPool, chat_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as!(Self, "SELECT model_id FROM route_pins WHERE chat_id = $1 AND reason = $2", chat_id, PIN_REASON_GUARD)
			.fetch_optional(pool)
			.await
	}

	/// Gives a branched chat the pin of the chat it was branched from, since it holds the same history.
	///
	/// # Errors
	///
	/// Returns the database error when the row cannot be copied.
	pub async fn copy_chat_in<'e, E: sqlx::PgExecutor<'e>>(executor: E, from_chat_id: &Uuid, to_chat_id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query!(
			"INSERT INTO route_pins (chat_id, reason, model_id, rule_id) SELECT $2, reason, model_id, rule_id FROM route_pins WHERE chat_id = $1
			 ON CONFLICT (chat_id, reason) DO NOTHING",
			from_chat_id,
			to_chat_id
		)
		.execute(executor)
		.await?;
		Ok(())
	}

	/// Gives imported chats the pins of the chats they were exported from, where `user_id` still has those.
	///
	/// # Errors
	///
	/// Returns the database error when the rows cannot be copied.
	pub async fn copy_to_imports_in<'e, E: sqlx::PgExecutor<'e>>(executor: E, user_id: &Uuid, chat_ids: &[Uuid], chats: &[ImportedChat]) -> Result<(), sqlx::Error> {
		let (source_ids, new_ids): (Vec<Uuid>, Vec<Uuid>) = chats.iter().zip(chat_ids).filter_map(|(chat, id)| Some((chat.source_id?, *id))).unzip();
		sqlx::query!(
			"INSERT INTO route_pins (chat_id, reason, model_id, rule_id)
			 SELECT u.new_id, p.reason, p.model_id, p.rule_id
			 FROM UNNEST($1::uuid[], $2::uuid[]) AS u(source_id, new_id)
			 JOIN chats c ON c.id = u.source_id AND c.user_id = $3
			 JOIN route_pins p ON p.chat_id = c.id",
			&source_ids,
			&new_ids,
			user_id
		)
		.execute(executor)
		.await?;
		Ok(())
	}

	/// Pins the chat to `model_id` because `rule_id` rerouted it; a later reroute moves the pin.
	///
	/// # Errors
	///
	/// Returns the database error when the row cannot be stored.
	pub async fn pin_chat(pool: &PgPool, chat_id: &Uuid, model_id: &Uuid, rule_id: Option<&Uuid>) -> Result<(), sqlx::Error> {
		sqlx::query!(
			"INSERT INTO route_pins (chat_id, reason, model_id, rule_id) VALUES ($1, $2, $3, $4)
			 ON CONFLICT (chat_id, reason) DO UPDATE SET model_id = EXCLUDED.model_id, rule_id = EXCLUDED.rule_id, updated_at = NOW()",
			chat_id,
			PIN_REASON_GUARD,
			model_id,
			rule_id as Option<&Uuid>
		)
		.execute(pool)
		.await?;
		Ok(())
	}
}
