use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::types::TemporaryChatSettings;

use super::{Chat, ChatSampling, CreateWorkspaceRequest, ImportedChat, Message, UpdateChatRequest, UpdateWorkspaceRequest, Workspace, WorkspaceDeleteAction};

impl Workspace {
	pub async fn create_from_request(pool: &PgPool, user_id: &Uuid, req: &CreateWorkspaceRequest) -> Result<Self, sqlx::Error> {
		if !req.is_default {
			return Self::create(pool, user_id, &req.name, req.icon.as_deref(), req.color.as_deref(), req.is_default).await;
		}

		let mut tx = pool.begin().await?;
		Self::clear_default_for_user_tx(&mut tx, user_id, None).await?;
		let workspace = Self::create_tx(&mut tx, user_id, req).await?;
		tx.commit().await?;
		Ok(workspace)
	}

	async fn create_tx(tx: &mut Transaction<'_, Postgres>, user_id: &Uuid, req: &CreateWorkspaceRequest) -> Result<Self, sqlx::Error> {
		sqlx::query_as::<_, Workspace>(
			r#"
			INSERT INTO workspaces (user_id, name, icon, color, is_default)
			VALUES ($1, $2, $3, $4, $5)
			RETURNING *
			"#,
		)
		.bind(user_id)
		.bind(&req.name)
		.bind(req.icon.as_deref())
		.bind(req.color.as_deref())
		.bind(req.is_default)
		.fetch_one(&mut **tx)
		.await
	}

	async fn clear_default_for_user_tx(tx: &mut Transaction<'_, Postgres>, user_id: &Uuid, exclude_id: Option<&Uuid>) -> Result<(), sqlx::Error> {
		if let Some(exclude) = exclude_id {
			sqlx::query("UPDATE workspaces SET is_default = false WHERE user_id = $1 AND id != $2")
				.bind(user_id)
				.bind(exclude)
				.execute(&mut **tx)
				.await?;
		} else {
			sqlx::query("UPDATE workspaces SET is_default = false WHERE user_id = $1")
				.bind(user_id)
				.execute(&mut **tx)
				.await?;
		}
		Ok(())
	}

	#[allow(clippy::too_many_arguments)]
	pub async fn update(
		pool: &PgPool,
		id: &Uuid,
		user_id: &Uuid,
		name: Option<&str>,
		icon: Option<&str>,
		color: Option<Option<&str>>,
		sort_order: Option<i32>,
		is_default: Option<bool>,
	) -> Result<Option<Self>, sqlx::Error> {
		let update_color = color.is_some();
		let color_value = color.flatten();

		sqlx::query_as::<_, Workspace>(
			r#"
			UPDATE workspaces
			SET name = COALESCE($3, name),
			    icon = COALESCE($4, icon),
			    color = CASE WHEN $8 THEN $5 ELSE color END,
			    sort_order = COALESCE($6, sort_order),
			    is_default = COALESCE($7, is_default),
			    updated_at = NOW()
			WHERE id = $1 AND user_id = $2
			RETURNING *
			"#,
		)
		.bind(id)
		.bind(user_id)
		.bind(name)
		.bind(icon)
		.bind(color_value)
		.bind(sort_order)
		.bind(is_default)
		.bind(update_color)
		.fetch_optional(pool)
		.await
	}

	async fn update_tx(tx: &mut Transaction<'_, Postgres>, id: &Uuid, user_id: &Uuid, req: &UpdateWorkspaceRequest) -> Result<Option<Self>, sqlx::Error> {
		let update_color = req.color.is_some();
		let color_value = req.color.as_ref().and_then(Option::as_deref);

		sqlx::query_as::<_, Workspace>(
			r#"
			UPDATE workspaces
			SET name = COALESCE($3, name),
			    icon = COALESCE($4, icon),
			    color = CASE WHEN $8 THEN $5 ELSE color END,
			    sort_order = COALESCE($6, sort_order),
			    is_default = COALESCE($7, is_default),
			    updated_at = NOW()
			WHERE id = $1 AND user_id = $2
			RETURNING *
			"#,
		)
		.bind(id)
		.bind(user_id)
		.bind(req.name.as_deref())
		.bind(req.icon.as_deref())
		.bind(color_value)
		.bind(req.sort_order)
		.bind(req.is_default)
		.bind(update_color)
		.fetch_optional(&mut **tx)
		.await
	}

	pub async fn update_from_request(pool: &PgPool, id: &Uuid, user_id: &Uuid, req: &UpdateWorkspaceRequest) -> Result<Option<Self>, sqlx::Error> {
		if req.is_default != Some(true) {
			return Self::update(
				pool,
				id,
				user_id,
				req.name.as_deref(),
				req.icon.as_deref(),
				req.color.as_ref().map(Option::as_deref),
				req.sort_order,
				req.is_default,
			)
			.await;
		}

		let mut tx = pool.begin().await?;
		Self::clear_default_for_user_tx(&mut tx, user_id, Some(id)).await?;
		let updated = Self::update_tx(&mut tx, id, user_id, req).await?;
		if updated.is_some() {
			tx.commit().await?;
		}
		Ok(updated)
	}

	async fn delete_tx(tx: &mut Transaction<'_, Postgres>, id: &Uuid, user_id: &Uuid) -> Result<bool, sqlx::Error> {
		let result = sqlx::query("DELETE FROM workspaces WHERE id = $1 AND user_id = $2")
			.bind(id)
			.bind(user_id)
			.execute(&mut **tx)
			.await?;
		Ok(result.rows_affected() > 0)
	}

	/// Deletes a workspace and returns the IDs of the chats that went with it, subagent chats included; `None` when the user has no such workspace.
	pub async fn delete_with_chat_disposition(
		pool: &PgPool,
		id: &Uuid,
		user_id: &Uuid,
		action: WorkspaceDeleteAction,
		target_workspace_id: Option<&Uuid>,
	) -> Result<Option<Vec<Uuid>>, sqlx::Error> {
		let mut tx = pool.begin().await?;
		let mut deleted_chats = Vec::new();
		match action {
			WorkspaceDeleteAction::Move => {
				if let Some(target) = target_workspace_id {
					Chat::move_all_to_workspace_tx(&mut tx, user_id, id, target).await?;
				}
			}
			WorkspaceDeleteAction::Archive => {
				Chat::archive_all_in_workspace_tx(&mut tx, user_id, id).await?;
			}
			WorkspaceDeleteAction::Delete => {
				deleted_chats = Chat::delete_all_in_workspace_tx(&mut tx, user_id, id).await?;
			}
		}
		if !Self::delete_tx(&mut tx, id, user_id).await? {
			return Ok(None);
		}
		tx.commit().await?;
		Ok(Some(deleted_chats))
	}
}

impl Chat {
	/// Changes the fields set in `req`; `is_temporary: false` saves a temporary chat for good.
	///
	/// # Errors
	/// Returns a database error when the update fails.
	pub async fn update(pool: &PgPool, id: &Uuid, user_id: &Uuid, req: &UpdateChatRequest) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Chat>(
			r#"
			UPDATE chats
			SET title = COALESCE($3, title),
			    workspace_id = CASE WHEN $7 THEN $4 ELSE workspace_id END,
			    is_pinned = COALESCE($5, is_pinned),
			    is_archived = COALESCE($6, is_archived),
			    is_temporary = CASE WHEN $8 THEN false ELSE is_temporary END,
			    expires_at = CASE WHEN $8 THEN NULL ELSE expires_at END,
			    updated_at = NOW()
			WHERE id = $1 AND user_id = $2
			RETURNING *
			"#,
		)
		.bind(id)
		.bind(user_id)
		.bind(req.title.as_deref())
		.bind(req.workspace_id.flatten())
		.bind(req.is_pinned)
		.bind(req.is_archived)
		.bind(req.workspace_id.is_some())
		.bind(req.is_temporary == Some(false))
		.fetch_optional(pool)
		.await
	}

	/// Sets a generated title unless the chat got one meanwhile or is temporary, without moving the chat in the list.
	///
	/// # Errors
	/// Returns an error if the update fails.
	pub async fn set_generated_title(pool: &PgPool, id: &Uuid, title: &str) -> Result<bool, sqlx::Error> {
		let result = sqlx::query("UPDATE chats SET title = $2 WHERE id = $1 AND title IS NULL AND is_temporary = false")
			.bind(id)
			.bind(title)
			.execute(pool)
			.await?;
		Ok(result.rows_affected() > 0)
	}

	/// Replaces the chat's sampling options without changing its position in the chat list.
	///
	/// # Errors
	/// Returns a database error when the update fails.
	pub async fn set_sampling(pool: &PgPool, id: &Uuid, user_id: &Uuid, sampling: &ChatSampling) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Chat>("UPDATE chats SET sampling = $3 WHERE id = $1 AND user_id = $2 RETURNING *")
			.bind(id)
			.bind(user_id)
			.bind(sqlx::types::Json(sampling))
			.fetch_optional(pool)
			.await
	}

	pub async fn touch(pool: &PgPool, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE chats SET updated_at = NOW() WHERE id = $1").bind(id).execute(pool).await?;
		Ok(())
	}

	async fn move_all_to_workspace_tx(tx: &mut Transaction<'_, Postgres>, user_id: &Uuid, from: &Uuid, to: &Uuid) -> Result<u64, sqlx::Error> {
		let result = sqlx::query("UPDATE chats SET workspace_id = $3, updated_at = NOW() WHERE user_id = $1 AND workspace_id = $2")
			.bind(user_id)
			.bind(from)
			.bind(to)
			.execute(&mut **tx)
			.await?;
		Ok(result.rows_affected())
	}

	async fn archive_all_in_workspace_tx(tx: &mut Transaction<'_, Postgres>, user_id: &Uuid, workspace_id: &Uuid) -> Result<u64, sqlx::Error> {
		let result = sqlx::query("UPDATE chats SET is_archived = true, workspace_id = NULL, updated_at = NOW() WHERE user_id = $1 AND workspace_id = $2")
			.bind(user_id)
			.bind(workspace_id)
			.execute(&mut **tx)
			.await?;
		Ok(result.rows_affected())
	}

	async fn delete_all_in_workspace_tx(tx: &mut Transaction<'_, Postgres>, user_id: &Uuid, workspace_id: &Uuid) -> Result<Vec<Uuid>, sqlx::Error> {
		sqlx::query_scalar(
			r#"
			DELETE FROM chats
			WHERE user_id = $1
			  AND (workspace_id = $2 OR parent_chat_id IN (SELECT id FROM chats WHERE user_id = $1 AND workspace_id = $2))
			RETURNING id
			"#,
		)
		.bind(user_id)
		.bind(workspace_id)
		.fetch_all(&mut **tx)
		.await
	}

	/// Deletes a chat with its subagent chats and returns the IDs of all of them; empty when the user has no such chat.
	pub async fn delete(pool: &PgPool, id: &Uuid, user_id: &Uuid) -> Result<Vec<Uuid>, sqlx::Error> {
		sqlx::query_scalar("DELETE FROM chats WHERE user_id = $2 AND (id = $1 OR parent_chat_id = $1) RETURNING id")
			.bind(id)
			.bind(user_id)
			.fetch_all(pool)
			.await
	}

	/// Restarts the retention of a temporary chat for a new message, also from one of its subagent chats. In constant use
	/// it still ends [`TemporaryChatSettings::MAX_HOURS`] after it was created.
	///
	/// # Errors
	///
	/// Returns a database error if the update fails.
	pub async fn renew_temporary(&self, pool: &PgPool, temporary: TemporaryChatSettings) -> Result<(), sqlx::Error> {
		if !self.is_temporary && !self.is_subagent() {
			return Ok(());
		}
		sqlx::query("UPDATE chats SET expires_at = LEAST(NOW() + INTERVAL '1 hour' * $2, created_at + INTERVAL '1 hour' * $3) WHERE id = $1 AND is_temporary")
			.bind(self.parent_chat_id.unwrap_or(self.id))
			.bind(f64::from(temporary.retention_hours))
			.bind(f64::from(TemporaryChatSettings::MAX_HOURS))
			.execute(pool)
			.await?;
		Ok(())
	}

	/// Applies a shorter retention to existing temporary chats, counted from their last message, also one in a subagent chat,
	/// so chats idle for longer are due at once; a longer one counts from their next message.
	///
	/// # Errors
	///
	/// Returns a database error if the update fails.
	pub async fn shorten_temporary<'e, E: sqlx::PgExecutor<'e>>(executor: E, temporary: TemporaryChatSettings) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
			UPDATE chats c
			SET expires_at = LEAST(c.expires_at, INTERVAL '1 hour' * $1 + COALESCE((
				SELECT MAX(m.created_at) FROM messages m JOIN chats owner ON owner.id = m.chat_id WHERE owner.id = c.id OR owner.parent_chat_id = c.id
			), c.created_at))
			WHERE c.is_temporary
			"#,
		)
		.bind(f64::from(temporary.retention_hours))
		.execute(executor)
		.await?;
		Ok(())
	}

	/// Hard-deletes expired temporary chats, cascading to their messages, subagents, and shares.
	///
	/// # Errors
	///
	/// Returns a database error if the delete fails.
	pub async fn purge_expired_temporary(pool: &PgPool) -> Result<u64, sqlx::Error> {
		let result = sqlx::query!("DELETE FROM chats WHERE is_temporary = true AND expires_at <= NOW()")
			.execute(pool)
			.await?;
		Ok(result.rows_affected())
	}

	/// Inserts all imported chats in one UNNEST statement, generating UUIDs in Rust.
	/// Returns the generated chat IDs in the same order as `chats`.
	///
	/// # Errors
	/// Returns a database error when the insert fails.
	pub async fn insert_imported_batch<'e, E: sqlx::PgExecutor<'e>>(
		executor: E,
		user_id: &Uuid,
		workspace_id: Option<&Uuid>,
		chats: &[ImportedChat],
	) -> Result<Vec<Uuid>, sqlx::Error> {
		if chats.is_empty() {
			return Ok(Vec::new());
		}

		let len = chats.len();
		let mut ids = Vec::with_capacity(len);
		let mut titles = Vec::with_capacity(len);
		let mut is_pinned = Vec::with_capacity(len);
		let mut is_archived = Vec::with_capacity(len);
		let mut created_ats = Vec::with_capacity(len);
		let mut updated_ats = Vec::with_capacity(len);

		for chat in chats {
			ids.push(Uuid::new_v4());
			titles.push(chat.title.as_deref());
			is_pinned.push(chat.is_pinned);
			is_archived.push(chat.is_archived);
			created_ats.push(chat.created_at);
			updated_ats.push(chat.updated_at);
		}

		sqlx::query(
			r#"
			INSERT INTO chats (id, user_id, workspace_id, title, is_pinned, is_archived, created_at, updated_at)
			SELECT u.id, $1, $2, u.title, u.is_pinned, u.is_archived, u.created_at, u.updated_at
			FROM UNNEST(
				$3::uuid[], $4::text[], $5::bool[], $6::bool[], $7::timestamptz[], $8::timestamptz[]
			) AS u(id, title, is_pinned, is_archived, created_at, updated_at)
			"#,
		)
		.bind(user_id)
		.bind(workspace_id)
		.bind(&ids)
		.bind(&titles)
		.bind(&is_pinned)
		.bind(&is_archived)
		.bind(&created_ats)
		.bind(&updated_ats)
		.execute(executor)
		.await?;

		Ok(ids)
	}
}

impl Message {
	/// Deactivate all siblings at the given `parent_id` level and their entire subtrees.
	pub async fn deactivate_fork_level(pool: &PgPool, chat_id: &Uuid, parent_id: Option<&Uuid>) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
			WITH RECURSIVE descendants AS (
				SELECT id FROM messages
				WHERE chat_id = $1 AND parent_id IS NOT DISTINCT FROM $2
				UNION ALL
				SELECT m.id FROM messages m
				INNER JOIN descendants d ON m.parent_id = d.id
				WHERE m.chat_id = $1
			)
			UPDATE messages SET is_active_fork = FALSE
			WHERE id IN (SELECT id FROM descendants)
			"#,
		)
		.bind(chat_id)
		.bind(parent_id)
		.execute(pool)
		.await?;
		Ok(())
	}

	/// Deactivates the active replies to `parent_id` and everything below them, for the reply that replaces them.
	///
	/// # Errors
	/// Returns an error when the messages cannot be updated.
	pub async fn deactivate_active_assistant_forks(conn: &mut PgConnection, chat_id: &Uuid, parent_id: Option<Uuid>) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
			WITH RECURSIVE descendants AS (
				SELECT id FROM messages
				WHERE chat_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND role = 'assistant' AND is_active_fork = TRUE
				UNION ALL
				SELECT m.id FROM messages m
				INNER JOIN descendants d ON m.parent_id = d.id
				WHERE m.chat_id = $1
			)
			UPDATE messages SET is_active_fork = FALSE
			WHERE id IN (SELECT id FROM descendants)
			"#,
		)
		.bind(chat_id)
		.bind(parent_id)
		.execute(conn)
		.await?;
		Ok(())
	}

	/// Create a new fork of the given message with different content.
	/// Deactivates all current siblings and their subtrees, then inserts the new fork.
	pub async fn create_fork(pool: &PgPool, chat_id: &Uuid, original: &Message, new_content: &str) -> Result<Self, sqlx::Error> {
		let next_fork_index: i32 = {
			let row: (Option<i32>,) = sqlx::query_as("SELECT COALESCE(MAX(fork_index), 0) + 1 FROM messages WHERE chat_id = $1 AND parent_id IS NOT DISTINCT FROM $2")
				.bind(chat_id)
				.bind(original.parent_id)
				.fetch_one(pool)
				.await?;
			row.0.unwrap_or(1)
		};

		Self::deactivate_fork_level(pool, chat_id, original.parent_id.as_ref()).await?;

		sqlx::query_as::<_, Message>(
			r#"
			INSERT INTO messages (chat_id, role, content, content_parts, model_id, reasoning_details, usage_details, cost_details, request_settings, parent_id, fork_index, is_active_fork, guard_unchecked)
			VALUES ($1, $2, $3, COALESCE($11, '[]'::jsonb), $4, $5, $6, $7, $8, $9, $10, TRUE, TRUE)
			RETURNING *
			"#,
		)
		.bind(chat_id)
		.bind(&original.role)
		.bind(new_content)
		.bind(original.model_id)
		.bind(&original.reasoning_details)
		.bind(&original.usage_details)
		.bind(original.cost_details)
		.bind(&original.request_settings)
		.bind(original.parent_id)
		.bind(next_fork_index)
		.bind(edited_parts(original, new_content))
		.fetch_one(pool)
		.await
	}

	/// Switch the active fork at the given `parent_id` level to the specified `fork_index`.
	/// Deactivates the currently active subtree and activates the target + its descendants (following `fork_index` = 1).
	pub async fn switch_to_fork(pool: &PgPool, chat_id: &Uuid, parent_id: Option<&Uuid>, fork_index: i32) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query(
			r#"
			WITH RECURSIVE descendants AS (
				SELECT id FROM messages
				WHERE chat_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND is_active_fork = TRUE
				UNION ALL
				SELECT m.id FROM messages m
				INNER JOIN descendants d ON m.parent_id = d.id
				WHERE m.chat_id = $1
			)
			UPDATE messages SET is_active_fork = FALSE
			WHERE id IN (SELECT id FROM descendants)
			"#,
		)
		.bind(chat_id)
		.bind(parent_id)
		.execute(pool)
		.await?;

		let target = sqlx::query_as::<_, Message>("SELECT * FROM messages WHERE chat_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND fork_index = $3")
			.bind(chat_id)
			.bind(parent_id)
			.bind(fork_index)
			.fetch_optional(pool)
			.await?;

		if let Some(ref msg) = target {
			sqlx::query(
				r#"
				WITH RECURSIVE descendants AS (
					SELECT id FROM messages WHERE id = $1
					UNION ALL
					SELECT m.id FROM messages m
					INNER JOIN descendants d ON m.parent_id = d.id
					WHERE m.chat_id = $2 AND m.fork_index = 1
				)
				UPDATE messages SET is_active_fork = TRUE
				WHERE id IN (SELECT id FROM descendants)
				"#,
			)
			.bind(msg.id)
			.bind(chat_id)
			.execute(pool)
			.await?;
		}

		Ok(target)
	}

	/// Copies `messages` into `new_chat_id` in one statement, remapping their parent links onto the new IDs and keeping
	/// their order, timestamps, guard blocks and routed models; returns the map from old message ID to new ID.
	///
	/// # Errors
	/// Returns a database error when the insert fails or a message cannot be serialized.
	pub async fn copy_to_chat_in<'e, E: sqlx::PgExecutor<'e>>(
		executor: E,
		new_chat_id: &Uuid,
		messages: &[Message],
	) -> Result<std::collections::HashMap<Uuid, Uuid>, sqlx::Error> {
		if messages.is_empty() {
			return Ok(std::collections::HashMap::new());
		}

		let len = messages.len();
		let mut old_to_new: std::collections::HashMap<Uuid, Uuid> = std::collections::HashMap::with_capacity(len);
		let mut ids = Vec::with_capacity(len);
		for msg in messages {
			let new_id = Uuid::new_v4();
			old_to_new.insert(msg.id, new_id);
			ids.push(new_id);
		}

		let mut roles = Vec::with_capacity(len);
		let mut contents = Vec::with_capacity(len);
		let mut content_parts = Vec::with_capacity(len);
		let mut reasoning_contents = Vec::with_capacity(len);
		let mut model_ids = Vec::with_capacity(len);
		let mut cost_details = Vec::with_capacity(len);
		let mut usage_details = Vec::with_capacity(len);
		let mut reasoning_details = Vec::with_capacity(len);
		let mut request_settings = Vec::with_capacity(len);
		let mut ui_states = Vec::with_capacity(len);
		let mut parent_ids = Vec::with_capacity(len);
		let mut created_ats = Vec::with_capacity(len);
		let mut guard_blocked = Vec::with_capacity(len);
		let mut source_ids = Vec::with_capacity(len);

		for msg in messages {
			roles.push(msg.role.as_str());
			contents.push(msg.content.as_str());
			content_parts.push(msg.content_parts.as_ref());
			reasoning_contents.push(msg.reasoning_content.as_deref());
			model_ids.push(msg.model_id);
			cost_details.push(&msg.cost_details);
			usage_details.push(&msg.usage_details);
			reasoning_details.push(&msg.reasoning_details);
			request_settings.push(&msg.request_settings);
			ui_states.push(&msg.ui_state);
			parent_ids.push(msg.parent_id.and_then(|pid| old_to_new.get(&pid).copied()));
			created_ats.push(msg.created_at);
			guard_blocked.push(msg.guard_blocked);
			source_ids.push(msg.id);
		}

		sqlx::query(
			r#"
			INSERT INTO messages (
				id, chat_id, role, content, content_parts, reasoning_content, model_id,
				cost_details, usage_details, reasoning_details, request_settings, ui_state,
				parent_id, fork_index, is_active_fork, created_at, guard_blocked, routed_model_id, guard_unchecked
			)
			SELECT
				u.id, $1, u.role, u.content, u.content_parts, u.reasoning_content, u.model_id,
				u.cost_details, u.usage_details, u.reasoning_details, u.request_settings, u.ui_state,
				u.parent_id, 1, TRUE, u.created_at, u.guard_blocked, source.routed_model_id, COALESCE(source.guard_unchecked, TRUE)
			FROM UNNEST(
				$2::uuid[], $3::text[], $4::text[], $5::jsonb[], $6::text[], $7::uuid[],
				$8::jsonb[], $9::jsonb[], $10::jsonb[], $11::jsonb[], $12::jsonb[], $13::uuid[], $14::timestamptz[],
				$15::boolean[], $16::uuid[]
			) AS u(
				id, role, content, content_parts, reasoning_content, model_id,
				cost_details, usage_details, reasoning_details, request_settings, ui_state, parent_id, created_at,
				guard_blocked, source_id
			)
			LEFT JOIN messages source ON source.id = u.source_id
			"#,
		)
		.bind(new_chat_id)
		.bind(&ids)
		.bind(&roles)
		.bind(&contents)
		.bind(&content_parts)
		.bind(&reasoning_contents)
		.bind(&model_ids)
		.bind(&cost_details)
		.bind(&usage_details)
		.bind(&reasoning_details)
		.bind(&request_settings)
		.bind(&ui_states)
		.bind(&parent_ids)
		.bind(&created_ats)
		.bind(&guard_blocked)
		.bind(&source_ids)
		.execute(executor)
		.await?;

		Ok(old_to_new)
	}

	/// Replaces the saved interactive UI state of an assistant message in `chat_id`.
	///
	/// # Errors
	///
	/// Returns the database error when the update fails.
	pub async fn update_ui_state(pool: &PgPool, id: &Uuid, chat_id: &Uuid, ui_state: &serde_json::Value, scope: &crate::types::InteractiveUiSettings) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Message>(
			r#"
			UPDATE messages
			SET ui_state = $3, updated_at = NOW()
			WHERE id = $1 AND chat_id = $2 AND role = 'assistant' AND arena_round_id IS NULL
			  AND request_settings->>'interactive_ui_provider_id' IS NOT NULL
			  AND ($4 OR COALESCE(routed_model_id, model_id) = ANY($5) OR (request_settings->>'interactive_ui_provider_id')::uuid = ANY($6))
			RETURNING *
			"#,
		)
		.bind(id)
		.bind(chat_id)
		.bind(sqlx::types::Json(ui_state))
		.bind(scope.all_models)
		.bind(&scope.model_ids)
		.bind(&scope.provider_ids)
		.fetch_optional(pool)
		.await
	}

	pub async fn delete(pool: &PgPool, id: &Uuid, chat_id: &Uuid) -> Result<bool, sqlx::Error> {
		let result = sqlx::query("DELETE FROM messages WHERE id = $1 AND chat_id = $2")
			.bind(id)
			.bind(chat_id)
			.execute(pool)
			.await?;
		Ok(result.rows_affected() > 0)
	}

	/// Inserts all messages of imported chats in one UNNEST statement, generating UUIDs in Rust
	/// and linking each message to the one before it via `parent_id`.
	///
	/// # Errors
	/// Returns a database error when the insert fails.
	pub async fn insert_imported_batch<'e, E: sqlx::PgExecutor<'e>>(
		executor: E,
		chat_ids: &[Uuid],
		chats: &[ImportedChat],
	) -> Result<(), sqlx::Error> {
		let total: usize = chats.iter().map(|c| c.messages.len()).sum();
		if total == 0 {
			return Ok(());
		}

		let mut ids = Vec::with_capacity(total);
		let mut chat_id_col = Vec::with_capacity(total);
		let mut roles = Vec::with_capacity(total);
		let mut contents = Vec::with_capacity(total);
		let mut reasoning_contents = Vec::with_capacity(total);
		let mut parent_ids = Vec::with_capacity(total);
		let mut guard_blocked = Vec::with_capacity(total);
		let mut created_ats = Vec::with_capacity(total);

		for (chat_id, chat) in chat_ids.iter().zip(chats.iter()) {
			let mut prev_id: Option<Uuid> = None;
			for msg in &chat.messages {
				let msg_id = Uuid::new_v4();
				ids.push(msg_id);
				chat_id_col.push(*chat_id);
				roles.push(msg.role.as_str());
				contents.push(msg.content.as_str());
				reasoning_contents.push(msg.reasoning_content.as_deref());
				parent_ids.push(prev_id);
				guard_blocked.push(msg.guard_blocked);
				created_ats.push(msg.created_at);
				prev_id = Some(msg_id);
			}
		}

		sqlx::query(
			r#"
			INSERT INTO messages (id, chat_id, role, content, reasoning_content, parent_id, guard_blocked, fork_index, is_active_fork, created_at, updated_at, guard_unchecked)
			SELECT u.id, u.chat_id, u.role, u.content, u.reasoning_content, u.parent_id, u.guard_blocked, 1, TRUE, u.created_at, u.created_at, TRUE
			FROM UNNEST(
				$1::uuid[], $2::uuid[], $3::text[], $4::text[], $5::text[], $6::uuid[], $7::bool[], $8::timestamptz[]
			) AS u(id, chat_id, role, content, reasoning_content, parent_id, guard_blocked, created_at)
			"#,
		)
		.bind(&ids)
		.bind(&chat_id_col)
		.bind(&roles)
		.bind(&contents)
		.bind(&reasoning_contents)
		.bind(&parent_ids)
		.bind(&guard_blocked)
		.bind(&created_ats)
		.execute(executor)
		.await?;

		Ok(())
	}
}

/// The parts of an edited user message: its images and files stay, its text becomes the new content.
fn edited_parts(original: &Message, new_content: &str) -> Option<serde_json::Value> {
	if original.role != "user" {
		return None;
	}
	let parts = original.content_parts.as_ref()?.as_array()?;
	let text = (!new_content.is_empty()).then(|| serde_json::json!({"type": "text", "text": new_content}));
	let kept = parts.iter().filter(|part| part.get("type").and_then(serde_json::Value::as_str) != Some("text")).cloned();
	Some(serde_json::Value::Array(text.into_iter().chain(kept).collect()))
}
