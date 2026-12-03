use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use super::Chat;

/// `oxide_request_type` of every request a subagent sends.
pub const SUBAGENT_REQUEST_TYPE: &str = "subagent";

/// Where a subagent chat stands. `interrupted` is never stored: it is a `running` chat whose turn is no longer live.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum SubagentStatus {
	Running,
	Done,
	Failed,
	Cancelled,
	Interrupted,
	/// Never a chat's status: marks the note about turns the user drove in a subagent chat.
	UserChat,
}

impl SubagentStatus {
	#[must_use]
	pub fn as_str(self) -> &'static str {
		match self {
			Self::Running => "running",
			Self::Done => "done",
			Self::Failed => "failed",
			Self::Cancelled => "cancelled",
			Self::Interrupted => "interrupted",
			Self::UserChat => "user_chat",
		}
	}

	/// The status of a stored subagent chat, `live` when a turn of it runs right now.
	#[must_use]
	pub fn effective(stored: &str, live: bool) -> Self {
		match stored {
			"running" if live => Self::Running,
			"running" => Self::Interrupted,
			"done" => Self::Done,
			"cancelled" => Self::Cancelled,
			_ => Self::Failed,
		}
	}
}

/// What makes a chat a subagent, on its `ChatResponse`.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "SubagentInfo"))]
pub struct SubagentInfo {
	pub parent_chat_id: Uuid,
	pub status: SubagentStatus,
	pub agent: Option<String>,
}

/// A subagent chat as its main chat lists it.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SubagentSummary {
	pub id: Uuid,
	pub title: Option<String>,
	pub agent: Option<String>,
	pub model_id: Option<Uuid>,
	pub status: SubagentStatus,
	pub created_at: DateTime<Utc>,
	pub finished_at: Option<DateTime<Utc>>,
}

#[derive(sqlx::FromRow)]
struct SubagentRow {
	id: Uuid,
	title: Option<String>,
	subagent_agent: Option<String>,
	subagent_status: String,
	model_id: Option<Uuid>,
	created_at: Option<DateTime<Utc>>,
	finished_at: Option<DateTime<Utc>>,
}

/// The main chat of a subagent chat.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ParentChat {
	pub id: Uuid,
	pub title: Option<String>,
}

/// A subagent chat to create under `parent`.
pub struct NewSubagent<'a> {
	pub parent: &'a Chat,
	pub user_id: &'a Uuid,
	/// The shortened task, or `None` while generated titles are on.
	pub title: Option<&'a str>,
	pub agent: &'a str,
}

impl Chat {
	/// Whether this chat is a subagent of another one.
	#[must_use]
	pub fn is_subagent(&self) -> bool {
		self.parent_chat_id.is_some()
	}

	/// What makes this chat a subagent, with its status as it is while a turn of it is `live`.
	#[must_use]
	pub fn subagent_info(&self, live: bool) -> Option<SubagentInfo> {
		Some(SubagentInfo {
			parent_chat_id: self.parent_chat_id?,
			status: SubagentStatus::effective(self.subagent_status.as_deref().unwrap_or_default(), live),
			agent: self.subagent_agent.clone(),
		})
	}

	/// Creates a running subagent chat in the main chat's workspace, with the main chat's knowledge sources.
	///
	/// # Errors
	/// Returns an error when the chat cannot be stored.
	pub async fn create_subagent(pool: &PgPool, new: NewSubagent<'_>) -> Result<Self, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let chat = sqlx::query_as::<_, Chat>(
			r#"
			INSERT INTO chats (user_id, workspace_id, title, parent_chat_id, subagent_status, subagent_agent)
			VALUES ($1, $2, $3, $4, 'running', $5)
			RETURNING *
			"#,
		)
		.bind(new.user_id)
		.bind(new.parent.workspace_id)
		.bind(new.title)
		.bind(new.parent.id)
		.bind(new.agent)
		.fetch_one(&mut *tx)
		.await?;
		Self::copy_knowledge_sources(&mut *tx, &new.parent.id, &chat.id).await?;
		tx.commit().await?;
		Ok(chat)
	}

	/// Adds the knowledge bases whose excerpts `from` holds to `to`, so their model restrictions follow the excerpts:
	/// into a subagent when it starts, and back into its main chat when its result arrives.
	///
	/// # Errors
	/// Returns an error when the sources cannot be copied.
	pub async fn copy_knowledge_sources<'e, E: sqlx::PgExecutor<'e>>(executor: E, from: &Uuid, to: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("INSERT INTO chat_knowledge_sources (chat_id, knowledge_base_id) SELECT $2, knowledge_base_id FROM chat_knowledge_sources WHERE chat_id = $1 ON CONFLICT DO NOTHING")
			.bind(from)
			.bind(to)
			.execute(executor)
			.await?;
		Ok(())
	}

	/// Stores a subagent chat's status; does nothing for other chats.
	///
	/// # Errors
	/// Returns an error when the chat cannot be updated.
	pub async fn set_subagent_status(pool: &PgPool, id: &Uuid, status: SubagentStatus) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE chats SET subagent_status = $2, updated_at = NOW() WHERE id = $1 AND parent_chat_id IS NOT NULL")
			.bind(id)
			.bind(status.as_str())
			.execute(pool)
			.await?;
		Ok(())
	}

	/// Ties the subagents a main reply started to that reply, so they follow its fork.
	///
	/// # Errors
	/// Returns an error when the chats cannot be updated.
	pub async fn link_subagents(pool: &PgPool, parent_chat_id: &Uuid, ids: &[Uuid], message_id: &Uuid) -> Result<(), sqlx::Error> {
		if ids.is_empty() {
			return Ok(());
		}
		sqlx::query("UPDATE chats SET parent_message_id = $3 WHERE parent_chat_id = $1 AND id = ANY($2) AND parent_message_id IS NULL")
			.bind(parent_chat_id)
			.bind(ids)
			.bind(message_id)
			.execute(pool)
			.await?;
		Ok(())
	}

	/// The subagents of a main chat whose reply is on the active fork, or not saved yet, oldest first, with their stored status.
	///
	/// # Errors
	/// Returns an error when the chats cannot be loaded.
	pub async fn subagents(pool: &PgPool, parent_chat_id: &Uuid, live: &std::collections::HashSet<Uuid>) -> Result<Vec<SubagentSummary>, sqlx::Error> {
		let rows = sqlx::query_as::<_, SubagentRow>(
			r#"
			SELECT c.id, c.title, c.subagent_agent, c.subagent_status, c.created_at,
				(SELECT m.model_id FROM messages m WHERE m.chat_id = c.id AND m.role = 'assistant' ORDER BY m.created_at DESC LIMIT 1) AS model_id,
				CASE WHEN c.subagent_status <> 'running' THEN (SELECT MAX(m.created_at) FROM messages m WHERE m.chat_id = c.id) END AS finished_at
			FROM chats c
			WHERE c.parent_chat_id = $1
			  AND (c.parent_message_id IS NULL OR EXISTS (SELECT 1 FROM messages m WHERE m.id = c.parent_message_id AND m.is_active_fork))
			ORDER BY c.created_at
			"#,
		)
		.bind(parent_chat_id)
		.fetch_all(pool)
		.await?;
		Ok(rows
			.into_iter()
			.map(|row| SubagentSummary {
				status: SubagentStatus::effective(&row.subagent_status, live.contains(&row.id)),
				id: row.id,
				title: row.title,
				agent: row.subagent_agent,
				model_id: row.model_id,
				created_at: row.created_at.unwrap_or_else(Utc::now),
				finished_at: row.finished_at,
			})
			.collect())
	}

	/// Adds what a turn the user drove in subagent chat `id` said to the note its main chat reads on its next turn, and
	/// gives the main chat the subagent's knowledge sources, whose excerpts the note may quote.
	///
	/// # Errors
	/// Returns an error when the chats cannot be updated.
	pub async fn add_subagent_note(pool: &PgPool, id: &Uuid, note: &str) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;
		let parent: Option<Option<Uuid>> = sqlx::query_scalar("UPDATE chats SET subagent_note = CONCAT_WS(E'\\n\\n', subagent_note, $2) WHERE id = $1 AND parent_chat_id IS NOT NULL RETURNING parent_chat_id")
			.bind(id)
			.bind(note)
			.fetch_optional(&mut *tx)
			.await?;
		if let Some(Some(parent)) = parent {
			Self::copy_knowledge_sources(&mut *tx, id, &parent).await?;
		}
		tx.commit().await
	}

	/// The notes of `parent_chat_id`'s subagents on its active fork as (agent ID, agent, note).
	///
	/// # Errors
	/// Returns an error when the chats cannot be loaded.
	pub async fn subagent_notes(pool: &PgPool, parent_chat_id: &Uuid) -> Result<Vec<(Uuid, Option<String>, String)>, sqlx::Error> {
		sqlx::query_as(
			r#"
			SELECT c.id, c.subagent_agent, c.subagent_note
			FROM chats c
			WHERE c.parent_chat_id = $1 AND c.subagent_note IS NOT NULL
			  AND (c.parent_message_id IS NULL OR EXISTS (SELECT 1 FROM messages m WHERE m.id = c.parent_message_id AND m.is_active_fork))
			ORDER BY c.created_at
			"#,
		)
			.bind(parent_chat_id)
			.fetch_all(pool)
			.await
	}

	/// Clears the `delivered` notes (subagent ID, note as read) once a saved reply holds them, so each reaches the main chat
	/// once; a note that grew since it was read stays whole for the next turn.
	///
	/// # Errors
	/// Returns an error when the chats cannot be updated.
	pub async fn clear_subagent_notes(pool: &PgPool, delivered: &[(Uuid, String)]) -> Result<(), sqlx::Error> {
		if delivered.is_empty() {
			return Ok(());
		}
		let (ids, notes): (Vec<Uuid>, Vec<&str>) = delivered.iter().map(|(id, note)| (*id, note.as_str())).unzip();
		sqlx::query("UPDATE chats c SET subagent_note = NULL FROM UNNEST($1::uuid[], $2::text[]) AS d(id, note) WHERE c.id = d.id AND c.subagent_note = d.note")
			.bind(&ids)
			.bind(&notes)
			.execute(pool)
			.await?;
		Ok(())
	}

	/// The IDs of every subagent chat of `parent_chat_id`.
	///
	/// # Errors
	/// Returns an error when the chats cannot be loaded.
	pub async fn subagent_ids(pool: &PgPool, parent_chat_id: &Uuid) -> Result<Vec<Uuid>, sqlx::Error> {
		sqlx::query_scalar("SELECT id FROM chats WHERE parent_chat_id = $1").bind(parent_chat_id).fetch_all(pool).await
	}

	/// The model key the last turn of a subagent ran with, which continuing it uses again.
	///
	/// # Errors
	/// Returns an error when the messages cannot be loaded.
	pub async fn subagent_model_key(pool: &PgPool, id: &Uuid) -> Result<Option<String>, sqlx::Error> {
		sqlx::query_scalar("SELECT request_settings->>'model_key' FROM messages WHERE chat_id = $1 AND request_settings ? 'model_key' ORDER BY created_at DESC LIMIT 1")
			.bind(id)
			.fetch_optional(pool)
			.await
	}

	/// A subagent of `parent_chat_id`, the user's own.
	///
	/// # Errors
	/// Returns an error when the chat cannot be loaded.
	pub async fn find_subagent(pool: &PgPool, parent_chat_id: &Uuid, id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Chat>("SELECT * FROM chats WHERE id = $1 AND parent_chat_id = $2")
			.bind(id)
			.bind(parent_chat_id)
			.fetch_optional(pool)
			.await
	}

	/// Fixes the model this chat's subagents run on, or lets them choose again with `None`.
	///
	/// # Errors
	/// Returns an error when the chat cannot be updated.
	pub async fn set_subagent_model(pool: &PgPool, id: &Uuid, user_id: &Uuid, model_id: Option<&Uuid>) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Chat>("UPDATE chats SET subagent_model_id = $3, updated_at = NOW() WHERE id = $1 AND user_id = $2 RETURNING *")
			.bind(id)
			.bind(user_id)
			.bind(model_id)
			.fetch_optional(pool)
			.await
	}
}
