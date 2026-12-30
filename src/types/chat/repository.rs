use std::collections::HashMap;

use chrono::{DateTime, Utc};
use sqlx::PgPool;
use uuid::Uuid;

use super::rows::{ChatSearchRow, SiblingCountRow, ToolExecutionRow, WorkspaceWithCount};
use crate::i18n::Language;
use crate::types::files::CHAT_ATTACHMENT_SOURCE;
use crate::types::rag::KnowledgeBase;
use crate::types::route_pins::RoutePin;
use crate::types::{AppError, ArenaRound, BaseType, Page, PageQuery, Pagination, RunningTurns, TemporaryChatSettings};
use crate::utils::response::ErrorCode;
use super::{
	Chat, ChatListParams, ChatMessageResponse, ChatResponse, ChatSampling, ChatSearchParams, ChatSearchResultResponse, ChatStyle, ChatWithMessagesResponse, CreateChatRequest, ParentChat, CostDetails, HistoryBytes, Message, ReasoningDetails, RequestSettings, RoutedModel, StreamingAssistantMessageCreate, StreamingUserMessageCreate, ToolExecutionResponse,
	UpdatePreferencesRequest, UsageDetails, UserPreferences, Workspace, WorkspaceResponse,
};

/// `SELECT` of the columns `Message` reads. `SELECT *` would also send the `search` vector, which is about as large as
/// the text itself.
macro_rules! select_messages {
	($rest:literal) => {
		concat!(
			"SELECT id, role, content, content_parts, reasoning_content, model_id, cost_details, usage_details, reasoning_details, ",
			"request_settings, created_at, parent_id, fork_index, arena_round_id, guard_blocked, ui_state FROM messages ",
			$rest
		)
	};
}

impl Workspace {
	pub async fn list_with_counts(pool: &PgPool, user_id: &Uuid) -> Result<Vec<WorkspaceResponse>, sqlx::Error> {
		let rows = sqlx::query_as::<_, WorkspaceWithCount>(
			r#"
			SELECT w.*, COALESCE(c.chat_count, 0) AS chat_count
			FROM workspaces w
			LEFT JOIN (
				SELECT COALESCE(ch.workspace_id, d.id) AS workspace_id, COUNT(*) AS chat_count
				FROM chats ch
				LEFT JOIN workspaces d ON d.user_id = ch.user_id AND d.is_default
				WHERE ch.user_id = $1 AND ch.is_archived = false AND ch.parent_chat_id IS NULL AND ch.is_temporary = false
				GROUP BY 1
			) c ON w.id = c.workspace_id
			WHERE w.user_id = $1
			ORDER BY w.sort_order, w.name
			"#,
		)
		.bind(user_id)
		.fetch_all(pool)
		.await?;

		Ok(rows.into_iter().map(WorkspaceResponse::from).collect())
	}

	pub async fn find_with_count(pool: &PgPool, id: &Uuid, user_id: &Uuid) -> Result<Option<WorkspaceResponse>, sqlx::Error> {
		let row = sqlx::query_as::<_, WorkspaceWithCount>(
			r#"
			SELECT w.*,
				(
					SELECT COUNT(*)
					FROM chats ch
					WHERE ch.user_id = w.user_id
					  AND ch.is_archived = false
					  AND ch.parent_chat_id IS NULL
					  AND ch.is_temporary = false
					  AND (ch.workspace_id = w.id OR (w.is_default AND ch.workspace_id IS NULL))
				) AS chat_count
			FROM workspaces w
			WHERE w.id = $1 AND w.user_id = $2
			"#,
		)
		.bind(id)
		.bind(user_id)
		.fetch_optional(pool)
		.await?;

		Ok(row.map(WorkspaceResponse::from))
	}

	pub async fn find_by_id_and_user(pool: &PgPool, id: &Uuid, user_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Workspace>("SELECT * FROM workspaces WHERE id = $1 AND user_id = $2")
			.bind(id)
			.bind(user_id)
			.fetch_optional(pool)
			.await
	}

	#[allow(clippy::too_many_arguments)]
	pub async fn create(pool: &PgPool, user_id: &Uuid, name: &str, icon: Option<&str>, color: Option<&str>, is_default: bool) -> Result<Self, sqlx::Error> {
		sqlx::query_as::<_, Workspace>(
			r#"
			INSERT INTO workspaces (user_id, name, icon, color, is_default)
			VALUES ($1, $2, $3, $4, $5)
			RETURNING *
			"#,
		)
		.bind(user_id)
		.bind(name)
		.bind(icon)
		.bind(color)
		.bind(is_default)
		.fetch_one(pool)
		.await
	}
}

impl Chat {
	/// Lists a user's main chats, pinned and recently updated first; a cursor in `params` replaces `offset`.
	///
	/// # Errors
	///
	/// Returns `ErrorCode::ValidationFailed` for an incomplete cursor, or a database error when the query fails.
	pub async fn list_by_user(
		pool: &PgPool,
		user_id: &Uuid,
		params: &ChatListParams,
		limit: i64,
		offset: i64,
	) -> Result<Vec<Self>, AppError> {
		let cursor = params.cursor()?;
		let chats = sqlx::query_as!(
			Chat,
			r#"
			SELECT
				id,
				workspace_id,
				title,
				is_pinned AS "is_pinned!",
				is_archived AS "is_archived!",
				is_temporary,
				expires_at,
				branched_from_chat_id,
				branched_from_message_id,
				sampling AS "sampling: sqlx::types::Json<ChatSampling>",
				parent_chat_id,
				subagent_status,
				subagent_agent,
				subagent_model_id,
				excluded_mcp_connections,
				created_at AS "created_at!",
				updated_at AS "updated_at!"
			FROM chats
			WHERE user_id = $1
			  AND parent_chat_id IS NULL
			  AND is_temporary = false
			  AND (
			      ($2 AND is_archived)
			      OR (NOT $2 AND ($3 OR is_archived = false))
			  )
			  AND (
			      $4::uuid IS NULL
			      OR workspace_id = $4
			      OR (workspace_id IS NULL AND EXISTS (
			          SELECT 1 FROM workspaces w WHERE w.id = $4 AND w.user_id = $1 AND w.is_default
			      ))
			  )
			  AND (
			      $5::bool IS NULL
			      OR (is_pinned, updated_at, id) < ($5, $6::timestamptz, $7::uuid)
			  )
			ORDER BY is_pinned DESC, updated_at DESC, id DESC
			LIMIT $8
			OFFSET CASE WHEN $5::bool IS NULL THEN $9 ELSE 0::bigint END
			"#,
			user_id,
			params.archived_only,
			params.include_archived,
			params.workspace_id,
			cursor.map(|c| c.pinned),
			cursor.map(|c| c.updated_at),
			cursor.map(|c| c.id),
			limit,
			offset,
		)
		.fetch_all(pool)
		.await?;
		Ok(chats)
	}

	pub async fn find_by_id_and_user(pool: &PgPool, id: &Uuid, user_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Chat>("SELECT * FROM chats WHERE id = $1 AND user_id = $2")
			.bind(id)
			.bind(user_id)
			.fetch_optional(pool)
			.await
	}

	pub async fn exists_for_user(pool: &PgPool, id: &Uuid, user_id: &Uuid) -> Result<bool, sqlx::Error> {
		let exists: (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM chats WHERE id = $1 AND user_id = $2)")
			.bind(id)
			.bind(user_id)
			.fetch_one(pool)
			.await?;
		Ok(exists.0)
	}

	pub async fn create(pool: &PgPool, user_id: &Uuid, workspace_id: Option<&Uuid>, title: Option<&str>) -> Result<Self, sqlx::Error> {
		sqlx::query_as::<_, Chat>(
			r#"
			INSERT INTO chats (user_id, workspace_id, title)
			VALUES ($1, $2, $3)
			RETURNING *
			"#,
		)
		.bind(user_id)
		.bind(workspace_id)
		.bind(title)
		.fetch_one(pool)
		.await
	}

	/// Creates a normal chat, or a temporary one that expires after the admin's retention.
	///
	/// # Errors
	///
	/// Returns a database error if the insert fails.
	pub async fn create_from_request(pool: &PgPool, user_id: &Uuid, req: &CreateChatRequest, temporary: TemporaryChatSettings) -> Result<Self, sqlx::Error> {
		if !req.is_temporary {
			return Self::create(pool, user_id, req.workspace_id.as_ref(), req.title.as_deref()).await;
		}
		sqlx::query_as::<_, Chat>(
			r#"
			INSERT INTO chats (user_id, workspace_id, title, is_temporary, expires_at)
			VALUES ($1, $2, $3, true, NOW() + INTERVAL '1 hour' * $4)
			RETURNING *
			"#,
		)
		.bind(user_id)
		.bind(req.workspace_id.as_ref())
		.bind(req.title.as_deref())
		.bind(f64::from(temporary.retention_hours))
		.fetch_one(pool)
		.await
	}

	/// Creates a chat branched from `branched_from_chat_id` at `branched_from_message_id`, copying its sampling and
	/// excluded MCP accounts; the branch of a temporary chat is temporary and starts with its remaining time.
	///
	/// # Errors
	/// Returns a database error when the chat cannot be stored.
	#[allow(clippy::too_many_arguments)]
	pub async fn create_branched_in<'e, E: sqlx::PgExecutor<'e>>(
		executor: E,
		user_id: &Uuid,
		workspace_id: Option<&Uuid>,
		title: Option<&str>,
		branched_from_chat_id: &Uuid,
		branched_from_message_id: &Uuid,
	) -> Result<Self, sqlx::Error> {
		sqlx::query_as::<_, Chat>(
			r#"
			INSERT INTO chats (user_id, workspace_id, title, branched_from_chat_id, branched_from_message_id, sampling, excluded_mcp_connections, is_temporary, expires_at, created_at)
			VALUES ($1, $2, $3, $4, $5, COALESCE((SELECT sampling FROM chats WHERE id = $4 AND user_id = $1), '{}'::jsonb),
			        COALESCE((SELECT excluded_mcp_connections FROM chats WHERE id = $4 AND user_id = $1), '{}'),
			        COALESCE((SELECT is_temporary FROM chats WHERE id = $4 AND user_id = $1), false),
			        (SELECT expires_at FROM chats WHERE id = $4 AND user_id = $1),
			        COALESCE((SELECT created_at FROM chats WHERE id = $4 AND user_id = $1 AND is_temporary), NOW()))
			RETURNING *
			"#,
		)
		.bind(user_id)
		.bind(workspace_id)
		.bind(title)
		.bind(branched_from_chat_id)
		.bind(branched_from_message_id)
		.fetch_one(executor)
		.await
	}

	/// Whether an answer gives this chat a generated title; a temporary one stays untitled.
	#[must_use]
	pub fn needs_title(&self) -> bool {
		self.title.is_none() && !self.is_temporary
	}

	/// Creates a branch of `source_chat` at `source_message` in one transaction: messages before a user message, or up to
	/// any other message, are copied in order with their parent links and timestamps, along with the chat's knowledge
	/// sources and route pins; the workspace and title overrides fall back to the source chat's. A branch of a temporary chat
	/// also takes over its creation time, so branching does not extend how long its messages can live.
	///
	/// # Errors
	/// Returns a database error when the branch cannot be created or copied.
	pub async fn branch(
		pool: &PgPool,
		user_id: &Uuid,
		(source_chat, source_message): (&Chat, &Message),
		(workspace_id, title): (Option<&Uuid>, Option<&str>),
	) -> Result<(Self, Vec<Message>), sqlx::Error> {
		let messages = if source_message.role == "user" {
			Message::list_active_before(pool, &source_chat.id, source_message.created_at).await?
		} else {
			Message::list_active_up_to(pool, &source_chat.id, source_message.created_at).await?
		};
		let mut tx = pool.begin().await?;
		let new_chat = Self::create_branched_in(
			&mut *tx,
			user_id,
			workspace_id.or(source_chat.workspace_id.as_ref()),
			title.or(source_chat.title.as_deref()),
			&source_chat.id,
			&source_message.id,
		)
		.await?;
		KnowledgeBase::copy_chat_sources_in(&mut tx, &source_chat.id, &new_chat.id).await?;
		RoutePin::copy_chat_in(&mut *tx, &source_chat.id, &new_chat.id).await?;
		Message::copy_to_chat_in(&mut *tx, &new_chat.id, &messages).await?;
		tx.commit().await?;
		Ok((new_chat, messages))
	}

	pub async fn message_stats(pool: &PgPool, chat_id: &Uuid) -> Result<(i64, Option<DateTime<Utc>>), sqlx::Error> {
		let row: (i64, Option<DateTime<Utc>>) = sqlx::query_as("SELECT COUNT(*), MAX(created_at) FROM messages WHERE chat_id = $1")
			.bind(chat_id)
			.fetch_one(pool)
			.await?;
		Ok(row)
	}

	pub async fn message_stats_batch(pool: &PgPool, chat_ids: &[Uuid]) -> Result<HashMap<Uuid, (i64, Option<DateTime<Utc>>)>, sqlx::Error> {
		if chat_ids.is_empty() {
			return Ok(HashMap::new());
		}
		let rows: Vec<(Uuid, i64, Option<DateTime<Utc>>)> = sqlx::query_as(
			r#"
			SELECT chat_id, COUNT(*)::int8, MAX(created_at)
			FROM messages
			WHERE chat_id = ANY($1)
			GROUP BY chat_id
			"#,
		)
		.bind(chat_ids)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|(id, count, last)| (id, (count, last))).collect())
	}

	pub async fn verify_workspace_belongs_to_user(pool: &PgPool, workspace_id: &Uuid, user_id: &Uuid) -> Result<bool, sqlx::Error> {
		let exists: (bool,) = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM workspaces WHERE id = $1 AND user_id = $2)")
			.bind(workspace_id)
			.bind(user_id)
			.fetch_one(pool)
			.await?;
		Ok(exists.0)
	}

	/// Full-text searches a user's chats across `chats.title` and active-fork `messages.content`.
	///
	/// Excludes subagent chats (`parent_chat_id IS NULL`), respects `workspace_id` and `include_archived`,
	/// and returns paginated results with matched text snippets. The last word matches as a prefix, so results
	/// appear while the user types, unless it is quoted or excluded.
	///
	/// # Errors
	///
	/// Returns `ErrorCode::ValidationFailed` if the search query is empty or exceeds `MAX_SEARCH_QUERY_LEN`,
	/// or a database error if the query fails.
	pub async fn search_for_user(
		pool: &PgPool,
		user_id: &Uuid,
		params: &ChatSearchParams,
		page: &PageQuery,
	) -> Result<Page<ChatSearchResultResponse>, AppError> {
		let query = params.validated_query().ok_or(ErrorCode::ValidationFailed)?;
		let pagination = Self::pagination(page);
		let mut rows = Self::search_rows(pool, user_id, query, params, &pagination).await?;
		let has_more = rows.len() > pagination.page_size;
		rows.truncate(pagination.page_size);
		let chat_ids: Vec<Uuid> = rows.iter().map(|r| r.id).collect();
		let stats = Self::message_stats_batch(pool, &chat_ids).await?;
		let items = rows
			.into_iter()
			.map(|row| {
				let (chat, highlights) = row.into_parts();
				let (count, last) = stats.get(&chat.id).copied().unwrap_or((0, None));
				ChatSearchResultResponse { chat: chat.to_response(count, last), highlights }
			})
			.collect();
		Ok(Page { has_more, items })
	}

	/// Forces a plan per query: a cached generic plan ignores how common the searched words are and scans every
	/// message of the user.
	async fn search_rows(
		pool: &PgPool,
		user_id: &Uuid,
		query: &str,
		params: &ChatSearchParams,
		pagination: &Pagination,
	) -> Result<Vec<ChatSearchRow>, sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query("SET LOCAL plan_cache_mode = force_custom_plan").execute(&mut *tx).await?;
		let rows = sqlx::query_as!(
			ChatSearchRow,
			r#"
			WITH q AS NOT MATERIALIZED (
				SELECT CASE WHEN typed::text ~ '(^|[ (])''[^'' ]+''$' AND $2 NOT LIKE '%"' THEN (typed::text || ':*')::tsquery ELSE typed END AS tsq
				FROM (SELECT websearch_to_tsquery('simple', $2) AS typed) AS input
			),
			scope AS NOT MATERIALIZED (
				SELECT c.id, c.search, c.updated_at
				FROM chats c
				WHERE c.user_id = $1
				  AND c.parent_chat_id IS NULL
				  AND c.is_temporary = false
				  AND ($4::bool OR c.is_archived = false)
				  AND ($3::uuid IS NULL OR c.workspace_id = $3 OR (c.workspace_id IS NULL AND EXISTS (
				      SELECT 1 FROM workspaces w WHERE w.id = $3 AND w.user_id = $1 AND w.is_default
				  )))
			),
			hits AS (
				SELECT s.id AS chat_id, s.updated_at, NULL::uuid AS message_id, ts_rank_cd(s.search, q.tsq) * 2 AS rank
				FROM scope s
				CROSS JOIN q
				WHERE s.search @@ q.tsq
				UNION ALL
				SELECT s.id, s.updated_at, m.id, ts_rank_cd(m.search, q.tsq)
				FROM messages m
				JOIN scope s ON s.id = m.chat_id
				CROSS JOIN q
				WHERE m.search @@ q.tsq AND m.is_active_fork
			),
			page AS (
				SELECT chat_id, updated_at, MAX(rank) AS rank, BOOL_OR(message_id IS NULL) AS title_matched,
					(ARRAY_AGG(message_id ORDER BY rank DESC, message_id) FILTER (WHERE message_id IS NOT NULL))[1] AS message_id
				FROM hits
				GROUP BY chat_id, updated_at
				ORDER BY rank DESC, updated_at DESC, chat_id DESC
				LIMIT $5 OFFSET $6
			)
			SELECT
				c.id AS "id!",
				c.workspace_id,
				c.title,
				c.is_pinned AS "is_pinned!",
				c.is_archived AS "is_archived!",
				c.is_temporary AS "is_temporary!",
				c.expires_at,
				c.branched_from_chat_id,
				c.branched_from_message_id,
				c.sampling AS "sampling!: sqlx::types::Json<ChatSampling>",
				c.parent_chat_id,
				c.subagent_status,
				c.subagent_agent,
				c.subagent_model_id,
				c.excluded_mcp_connections AS "excluded_mcp_connections!",
				c.created_at AS "created_at!",
				c.updated_at AS "updated_at!",
				CASE WHEN p.title_matched THEN ts_headline('simple', c.title, q.tsq, 'HighlightAll=true, StartSel=' || chr(2) || ', StopSel=' || chr(3)) END AS title_headline,
				ts_headline('simple', m.content, q.tsq, 'MaxWords=24, MinWords=8, MaxFragments=1, FragmentDelimiter=" ... ", StartSel=' || chr(2) || ', StopSel=' || chr(3)) AS snippet
			FROM page p
			JOIN chats c ON c.id = p.chat_id
			LEFT JOIN messages m ON m.id = p.message_id
			CROSS JOIN q
			ORDER BY p.rank DESC, p.updated_at DESC, c.id DESC
			"#,
			user_id,
			query,
			params.workspace_id,
			params.include_archived,
			pagination.limit,
			pagination.offset,
		)
		.fetch_all(&mut *tx)
		.await?;
		tx.commit().await?;
		Ok(rows)
	}
}

impl Message {
	pub async fn last_active_id(pool: &PgPool, chat_id: &Uuid) -> Result<Option<Uuid>, sqlx::Error> {
		sqlx::query_scalar("SELECT id FROM messages WHERE chat_id = $1 AND is_active_fork = TRUE ORDER BY created_at DESC LIMIT 1")
			.bind(chat_id)
			.fetch_optional(pool)
			.await
	}

	/// Bytes of stored text in the chat's active messages, as sent to the model, attached files included.
	///
	/// # Errors
	/// Returns an error when messages cannot be queried.
	pub async fn active_prompt_bytes(pool: &PgPool, chat_id: &Uuid) -> Result<HistoryBytes, sqlx::Error> {
		let (messages, attached): (i64, i64) = sqlx::query_as(
			r#"
			SELECT (
				SELECT COALESCE(SUM(octet_length(content) + octet_length(COALESCE(content_parts::text, ''))), 0)
				FROM messages WHERE chat_id = $1 AND is_active_fork = true AND NOT guard_blocked
			)::bigint, (
				SELECT COALESCE(SUM(octet_length(a.text)), 0)
				FROM messages m
				CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(m.content_parts) = 'array' THEN m.content_parts ELSE '[]'::jsonb END) AS part
				JOIN files a ON a.id = (part->>'attachment_id')::uuid AND a.source = $2 AND a.user_id = (SELECT user_id FROM chats WHERE id = $1)
				WHERE m.chat_id = $1 AND m.is_active_fork = true AND NOT m.guard_blocked AND m.role = 'user' AND part->>'type' = 'file'
			)::bigint
			"#,
		)
		.bind(chat_id)
		.bind(CHAT_ATTACHMENT_SOURCE)
		.fetch_one(pool)
		.await?;
		let attached = u64::try_from(attached).unwrap_or(0);
		Ok(HistoryBytes {
			total: u64::try_from(messages).unwrap_or(0).saturating_add(attached),
			attached,
		})
	}

	/// Marks a user message a guard rule refused, so it stays visible but leaves the history sent to models.
	///
	/// # Errors
	/// Returns an error when the message cannot be updated.
	pub async fn mark_guard_blocked(pool: &PgPool, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE messages SET guard_blocked = TRUE WHERE id = $1").bind(id).execute(pool).await?;
		Ok(())
	}

	pub async fn list_active_by_chat(pool: &PgPool, chat_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Message>(select_messages!("WHERE chat_id = $1 AND is_active_fork = true ORDER BY created_at ASC"))
			.bind(chat_id)
			.fetch_all(pool)
			.await
	}

	pub async fn list_by_chat(pool: &PgPool, chat_id: &Uuid, before: Option<&Uuid>, after: Option<&Uuid>) -> Result<Vec<Self>, sqlx::Error> {
		if let Some(before_id) = before {
			return sqlx::query_as::<_, Message>(select_messages!("WHERE chat_id = $1 AND is_active_fork = TRUE AND created_at < (SELECT created_at FROM messages WHERE id = $2) ORDER BY created_at DESC"))
				.bind(chat_id)
				.bind(before_id)
				.fetch_all(pool)
				.await;
		}
		if let Some(after_id) = after {
			return sqlx::query_as::<_, Message>(select_messages!("WHERE chat_id = $1 AND is_active_fork = TRUE AND created_at > (SELECT created_at FROM messages WHERE id = $2) ORDER BY created_at ASC"))
				.bind(chat_id)
				.bind(after_id)
				.fetch_all(pool)
				.await;
		}
		sqlx::query_as::<_, Message>(select_messages!("WHERE chat_id = $1 AND is_active_fork = TRUE ORDER BY created_at ASC"))
			.bind(chat_id)
			.fetch_all(pool)
			.await
	}

	pub async fn list_active_before(pool: &PgPool, chat_id: &Uuid, before_at: DateTime<Utc>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Message>(select_messages!("WHERE chat_id = $1 AND is_active_fork = TRUE AND created_at < $2 ORDER BY created_at ASC"))
			.bind(chat_id)
			.bind(before_at)
			.fetch_all(pool)
			.await
	}

	pub async fn list_active_up_to(pool: &PgPool, chat_id: &Uuid, up_to_at: DateTime<Utc>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Message>(select_messages!("WHERE chat_id = $1 AND is_active_fork = TRUE AND created_at <= $2 ORDER BY created_at ASC"))
			.bind(chat_id)
			.bind(up_to_at)
			.fetch_all(pool)
			.await
	}

	pub async fn find_by_id_and_chat(pool: &PgPool, id: &Uuid, chat_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Message>(select_messages!("WHERE id = $1 AND chat_id = $2"))
			.bind(id)
			.bind(chat_id)
			.fetch_optional(pool)
			.await
	}

	pub async fn create_streaming_user(pool: &PgPool, params: StreamingUserMessageCreate<'_>) -> Result<Self, sqlx::Error> {
		sqlx::query_as::<_, Message>(
			r#"
			INSERT INTO messages (chat_id, role, content, content_parts, model_id, reasoning_details, usage_details, cost_details, request_settings, parent_id)
			VALUES ($1, 'user', $2, $3, $4, $5, $6, $7, $8, $9)
			RETURNING *
			"#,
		)
		.bind(params.chat_id)
		.bind(params.content)
		.bind(params.content_parts)
		.bind(params.model_id)
		.bind(sqlx::types::Json(params.reasoning_details))
		.bind(sqlx::types::Json(params.usage_details))
		.bind(sqlx::types::Json(params.cost_details))
		.bind(sqlx::types::Json(params.request_settings))
		.bind(params.parent_id)
		.fetch_one(pool)
		.await
	}

	pub async fn next_assistant_fork_index(pool: &PgPool, chat_id: &Uuid, parent_id: Option<Uuid>) -> Result<i32, sqlx::Error> {
		let next = sqlx::query_scalar::<_, Option<i32>>(
			r#"SELECT COALESCE(MAX(fork_index), 0) + 1 FROM messages WHERE chat_id = $1 AND parent_id IS NOT DISTINCT FROM $2 AND role = 'assistant'"#,
		)
		.bind(chat_id)
		.bind(parent_id)
		.fetch_one(pool)
		.await?;
		Ok(next.unwrap_or(1))
	}

	pub async fn create_streaming_assistant(pool: &PgPool, params: StreamingAssistantMessageCreate<'_>) -> Result<Self, sqlx::Error> {
		let mut tx = pool.begin().await?;
		if params.is_active_fork {
			Self::deactivate_active_assistant_forks(&mut tx, params.chat_id, params.parent_id).await?;
		}
		let message = sqlx::query_as::<_, Message>(
			r#"
			INSERT INTO messages (
				chat_id, role, content, content_parts, reasoning_content,
				model_id, reasoning_details, usage_details, cost_details, request_settings, parent_id, fork_index, is_active_fork, arena_round_id
			)
			VALUES ($1, 'assistant', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
			RETURNING *
			"#,
		)
		.bind(params.chat_id)
		.bind(params.content)
		.bind(params.content_parts)
		.bind(params.reasoning_content)
		.bind(params.model_id)
		.bind(sqlx::types::Json(params.reasoning_details))
		.bind(sqlx::types::Json(params.usage_details))
		.bind(sqlx::types::Json(params.cost_details))
		.bind(sqlx::types::Json(params.request_settings))
		.bind(params.parent_id)
		.bind(params.fork_index)
		.bind(params.is_active_fork)
		.bind(params.arena_round_id)
		.fetch_one(&mut *tx)
		.await?;
		tx.commit().await?;
		Chat::touch(pool, params.chat_id).await?;
		Ok(message)
	}

	/// The ID and text of the messages a turn would send that no turn was checked with, oldest first.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn guard_unchecked(pool: &PgPool, chat_id: &Uuid) -> Result<Vec<(Uuid, String)>, sqlx::Error> {
		sqlx::query_as("SELECT id, content FROM messages WHERE chat_id = $1 AND guard_unchecked AND is_active_fork AND NOT guard_blocked ORDER BY created_at")
			.bind(chat_id)
			.fetch_all(pool)
			.await
	}

	/// Notes that the guard rules let these messages through.
	///
	/// # Errors
	///
	/// Returns a database error when the update fails.
	pub async fn mark_guard_checked(pool: &PgPool, ids: &[Uuid]) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE messages SET guard_unchecked = FALSE WHERE id = ANY($1)").bind(ids).execute(pool).await?;
		Ok(())
	}

	/// Stores a user message without answering it.
	///
	/// # Errors
	///
	/// Returns a database error when the insert fails.
	pub async fn create_user_message(
		pool: &PgPool,
		chat_id: &Uuid,
		content: &str,
		model_id: Option<&Uuid>,
		reasoning_details: &ReasoningDetails,
	) -> Result<Self, sqlx::Error> {
		let cost_details = CostDetails::default();
		let usage_details = UsageDetails::default();
		let request_settings = RequestSettings::default();
		sqlx::query_as::<_, Message>(
			r#"
			INSERT INTO messages (chat_id, role, content, model_id, reasoning_details, usage_details, cost_details, request_settings, guard_unchecked)
			VALUES ($1, 'user', $2, $3, $4, $5, $6, $7, TRUE)
			RETURNING *
			"#,
		)
		.bind(chat_id)
		.bind(content)
		.bind(model_id)
		.bind(sqlx::types::Json(reasoning_details))
		.bind(sqlx::types::Json(usage_details))
		.bind(sqlx::types::Json(cost_details))
		.bind(sqlx::types::Json(request_settings))
		.fetch_one(pool)
		.await
	}

	pub async fn sibling_count(pool: &PgPool, chat_id: &Uuid, parent_id: Option<&Uuid>) -> Result<i64, sqlx::Error> {
		let row: (i64,) = sqlx::query_as("SELECT COUNT(*) FROM messages WHERE chat_id = $1 AND parent_id IS NOT DISTINCT FROM $2")
			.bind(chat_id)
			.bind(parent_id)
			.fetch_one(pool)
			.await?;
		Ok(row.0)
	}

	pub async fn siblings(pool: &PgPool, chat_id: &Uuid, parent_id: Option<&Uuid>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Message>(select_messages!("WHERE chat_id = $1 AND parent_id IS NOT DISTINCT FROM $2 ORDER BY fork_index"))
			.bind(chat_id)
			.bind(parent_id)
			.fetch_all(pool)
			.await
	}

	pub async fn sibling_counts_for_chat(pool: &PgPool, chat_id: &Uuid) -> Result<HashMap<(Option<Uuid>, String), i64>, sqlx::Error> {
		let (counts, _, _) = Self::sibling_counts_and_stats(pool, chat_id).await?;
		Ok(counts)
	}

	/// Counts siblings per parent and role, the total number of messages and the newest message's time in one query.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub(super) async fn sibling_counts_and_stats(
		pool: &PgPool,
		chat_id: &Uuid,
	) -> Result<(HashMap<(Option<Uuid>, String), i64>, i64, Option<DateTime<Utc>>), sqlx::Error> {
		let rows = sqlx::query_as::<_, SiblingCountRow>(
			r#"
			SELECT parent_id, role, COUNT(*) AS count, MAX(created_at) AS last_created_at
			FROM messages
			WHERE chat_id = $1
			GROUP BY parent_id, role
			"#,
		)
		.bind(chat_id)
		.fetch_all(pool)
		.await?;

		let mut counts = HashMap::with_capacity(rows.len());
		let mut total: i64 = 0;
		let mut last_message_at: Option<DateTime<Utc>> = None;
		for r in rows {
			total += r.count;
			if let Some(ts) = r.last_created_at
				&& last_message_at.is_none_or(|cur| ts > cur)
			{
				last_message_at = Some(ts);
			}
			counts.insert((r.parent_id, r.role), r.count);
		}
		Ok((counts, total, last_message_at))
	}

	/// The models guard rules answered these messages with, by message.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn routed_models(pool: &PgPool, message_ids: &[Uuid]) -> Result<HashMap<Uuid, RoutedModel>, sqlx::Error> {
		if message_ids.is_empty() {
			return Ok(HashMap::new());
		}
		let rows = sqlx::query!(
			r#"SELECT m.id AS message_id, r.id, r.display_name AS name FROM messages m JOIN models r ON r.id = m.routed_model_id WHERE m.id = ANY($1)"#,
			message_ids
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|row| (row.message_id, RoutedModel { id: row.id, name: row.name })).collect())
	}

	/// Marks an answer of a chat that a guard rule pinned to another model as answered by that model.
	///
	/// # Errors
	///
	/// Returns the database error when the update fails.
	pub async fn note_route(pool: &PgPool, chat_id: &Uuid, message_id: &Uuid) -> Result<Option<RoutedModel>, sqlx::Error> {
		sqlx::query_as!(
			RoutedModel,
			r#"UPDATE messages m SET routed_model_id = p.model_id
			 FROM route_pins p JOIN models r ON r.id = p.model_id
			 WHERE m.id = $2 AND p.chat_id = $1 AND p.reason = $3
			 RETURNING r.id AS "id!", r.display_name AS "name!""#,
			chat_id,
			message_id,
			crate::types::route_pins::PIN_REASON_GUARD
		)
		.fetch_optional(pool)
		.await
	}

	pub async fn tool_executions_for_messages(pool: &PgPool, message_ids: &[Uuid]) -> Result<HashMap<Uuid, Vec<ToolExecutionResponse>>, sqlx::Error> {
		if message_ids.is_empty() {
			return Ok(HashMap::new());
		}

		let rows = sqlx::query_as::<_, ToolExecutionRow>(
			r#"
			SELECT te.id, te.message_id, te.tool_call_id, te.input_args, te.output, te.error, te.execution_ms, te.tool_id, te.tool_function, t.name AS tool_name
			FROM tool_executions te
			LEFT JOIN tools t ON te.tool_id = t.id
			WHERE te.message_id = ANY($1)
			ORDER BY te.created_at ASC
			"#,
		)
		.bind(message_ids)
		.fetch_all(pool)
		.await?;

		let mut by_message: HashMap<Uuid, Vec<ToolExecutionResponse>> = HashMap::new();
		for row in rows {
			if let Some(msg_id) = row.message_id {
				by_message.entry(msg_id).or_default().push(ToolExecutionResponse {
					tool_call_id: row.tool_call_id,
					tool_name: row.tool_name.unwrap_or_else(|| format!("tool_{}", row.id)),
					input_args: row.input_args,
					output: row.output,
					error: row.error,
					execution_ms: row.execution_ms,
					tool_id: row.tool_id,
					tool_function: row.tool_function,
				});
			}
		}
		Ok(by_message)
	}
}

impl UserPreferences {
	pub async fn find_by_user_id(pool: &PgPool, user_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, UserPreferences>("SELECT * FROM user_preferences WHERE user_id = $1")
			.bind(user_id)
			.fetch_optional(pool)
			.await
	}

	pub async fn upsert(pool: &PgPool, user_id: &Uuid, prefs: &UpdatePreferencesRequest) -> Result<Self, sqlx::Error> {
		fn json_or_null<T: serde::Serialize>(v: &Option<T>) -> serde_json::Value {
			v.as_ref()
				.map(|x| serde_json::to_value(x).unwrap_or(serde_json::Value::Null))
				.unwrap_or(serde_json::Value::Null)
		}

		sqlx::query_as::<_, UserPreferences>(
			r#"
			INSERT INTO user_preferences (user_id, default_model_key, favorite_model_keys,
			                              streaming_animation, use_remend, theme_css_vars, custom_theme_urls,
			                              default_provider_slug, default_tools, language, easter_eggs, easter_eggs_found, chat_style)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $12, COALESCE($14, true), ARRAY(SELECT DISTINCT unnest(COALESCE($15::text[], '{}'))), COALESCE($16, 'log'))
			ON CONFLICT (user_id) DO UPDATE
				SET default_model_key = CASE WHEN $10 THEN $2 ELSE user_preferences.default_model_key END,
				    favorite_model_keys = CASE WHEN $3::jsonb = 'null'::jsonb THEN user_preferences.favorite_model_keys ELSE $3::jsonb END,
				    streaming_animation = COALESCE($4, user_preferences.streaming_animation),
				    use_remend = COALESCE($5, user_preferences.use_remend),
				    theme_css_vars = CASE WHEN $6::jsonb = 'null'::jsonb THEN user_preferences.theme_css_vars ELSE $6::jsonb END,
				    custom_theme_urls = CASE WHEN $7::jsonb = 'null'::jsonb THEN user_preferences.custom_theme_urls ELSE $7::jsonb END,
				    default_provider_slug = CASE WHEN $11 THEN $8 ELSE user_preferences.default_provider_slug END,
				    default_tools = CASE WHEN $9::jsonb = 'null'::jsonb THEN user_preferences.default_tools ELSE $9::jsonb END,
				    language = CASE WHEN $13 THEN $12 ELSE user_preferences.language END,
				    easter_eggs = COALESCE($14, user_preferences.easter_eggs),
				    easter_eggs_found = ARRAY(SELECT DISTINCT unnest(user_preferences.easter_eggs_found || COALESCE($15::text[], '{}'))),
				    chat_style = COALESCE($16, user_preferences.chat_style),
				    updated_at = NOW()
			RETURNING *
			"#,
		)
		.bind(user_id)
		.bind(prefs.default_model_key.as_ref().and_then(|v| v.as_deref()))
		.bind(json_or_null(&prefs.favorite_model_keys))
		.bind(&prefs.streaming_animation)
		.bind(prefs.use_remend)
		.bind(json_or_null(&prefs.theme_css_vars))
		.bind(json_or_null(&prefs.custom_theme_urls))
		.bind(prefs.default_provider_slug.as_ref().and_then(|v| v.as_deref()))
		.bind(json_or_null(&prefs.default_tools))
		.bind(prefs.default_model_key.is_some())
		.bind(prefs.default_provider_slug.is_some())
		.bind(prefs.language.flatten().map(|language| language.as_str()))
		.bind(prefs.language.is_some())
		.bind(prefs.easter_eggs.as_ref().and_then(|eggs| eggs.enabled))
		.bind(prefs.easter_eggs.as_ref().and_then(|eggs| eggs.found.as_ref()).map(|found| found.iter().map(|egg| egg.as_str()).collect::<Vec<_>>()))
		.bind(prefs.chat_style.map(ChatStyle::as_str))
		.fetch_one(pool)
		.await
	}

	/// The language a user picked, or `None` when they follow the installation default.
	///
	/// # Errors
	///
	/// Returns an error if the query fails.
	pub async fn language_for(pool: &PgPool, user_id: &Uuid) -> Result<Option<Language>, sqlx::Error> {
		let language: Option<Option<String>> = sqlx::query_scalar("SELECT language FROM user_preferences WHERE user_id = $1")
			.bind(user_id)
			.fetch_optional(pool)
			.await?;
		Ok(language.flatten().as_deref().map(Language::from_str))
	}
}

impl Chat {
	/// The chat as a response with the given message statistics.
	#[must_use]
	pub fn to_response(&self, message_count: i64, last_message_at: Option<DateTime<Utc>>) -> ChatResponse {
		ChatResponse {
			id: self.id,
			workspace_id: self.workspace_id,
			title: self.title.clone(),
			is_pinned: self.is_pinned,
			is_archived: self.is_archived,
			is_temporary: self.is_temporary,
			expires_at: self.expires_at,
			branched_from_chat_id: self.branched_from_chat_id,
			branched_from_message_id: self.branched_from_message_id,
			sampling: self.sampling.0.clone(),
			subagent: self.subagent_info(true),
			subagent_model_id: self.subagent_model_id,
			message_count,
			last_message_at,
			created_at: self.created_at,
			updated_at: self.updated_at,
		}
	}

	/// The chat as a response, with its message statistics loaded.
	///
	/// # Errors
	/// Returns an error when the statistics cannot be loaded.
	pub async fn response(&self, pool: &PgPool) -> Result<ChatResponse, sqlx::Error> {
		let (message_count, last_message_at) = Self::message_stats(pool, &self.id).await?;
		Ok(self.to_response(message_count, last_message_at))
	}

	/// The chat with its active messages, as the chat page shows it; `None` when the user has no such chat.
	///
	/// # Errors
	/// Returns an error when the chat or one of its parts cannot be loaded.
	pub async fn with_messages(pool: &PgPool, id: &Uuid, user_id: &Uuid, running: &RunningTurns) -> Result<Option<ChatWithMessagesResponse>, sqlx::Error> {
		let Some(chat) = Self::find_by_id_and_user(pool, id, user_id).await? else {
			return Ok(None);
		};
		let parent_and_subagents = async {
			let parent = match chat.parent_chat_id {
				Some(parent_id) => Self::find_by_id_and_user(pool, &parent_id, user_id).await?.map(|parent| ParentChat { id: parent.id, title: parent.title }),
				None => None,
			};
			let parent_chat_id = parent.as_ref().map_or(*id, |parent| parent.id);
			let subagents = Self::subagents_for(pool, &parent_chat_id, None, running).await?;
			Ok::<_, sqlx::Error>((parent, subagents))
		};
		let (messages, (sibling_counts, message_count, last_message_at), knowledge_base_ids, pending_round, (parent, subagents)) = tokio::try_join!(
			Message::list_active_by_chat(pool, id),
			Message::sibling_counts_and_stats(pool, id),
			crate::types::rag::KnowledgeBase::chat_ids(pool, id),
			ArenaRound::pending_for_chat(pool, id),
			parent_and_subagents,
		)?;
		let (messages, pending_arena_round) = tokio::try_join!(
			ChatMessageResponse::list_for_with_siblings(pool, messages, &sibling_counts),
			async {
				match pending_round {
					Some(round) => round.to_response(pool).await.map(Some),
					None => Ok(None),
				}
			},
		)?;
		let mut chat_response = chat.to_response(message_count, last_message_at);
		chat_response.subagent = chat.subagent_info(running.is_running(id));
		Ok(Some(ChatWithMessagesResponse {
			chat: chat_response,
			messages,
			pending_arena_round,
			knowledge_base_ids,
			excluded_mcp_connection_ids: chat.excluded_mcp_connections,
			subagents,
			parent,
		}))
	}

	/// Whether this chat is a subagent whose turn runs right now, so it is not changed or deleted.
	#[must_use]
	pub fn is_running_subagent(&self, running: &RunningTurns) -> bool {
		self.is_subagent() && running.is_running(&self.id)
	}
}
