use crate::types::{AppError, ArenaRound, AuthUser, BaseType, Chat, ChatListParams, ChatMessageResponse, ChatSampling, ChatResponse, ChatWithMessagesResponse, CreateChatRequest, JobState, Message, Page, PageQuery, ParentChat, SubagentSummary, UpdateChatRequest, json_ok};
use crate::types::models::Model;
use crate::types::UpdateSubagentModelRequest;
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{
	Json,
	extract::{Path, Query, State},
	http::StatusCode,
	response::{IntoResponse, Response},
};
use chrono::{DateTime, Utc};
use sqlx::PgPool;
use std::sync::Arc;
use uuid::Uuid;

fn chat_response_with_stats(chat: &Chat, message_count: i64, last_message_at: Option<DateTime<Utc>>) -> ChatResponse {
	ChatResponse {
		id: chat.id,
		workspace_id: chat.workspace_id,
		title: chat.title.clone(),
		is_pinned: chat.is_pinned,
		is_archived: chat.is_archived,
		branched_from_chat_id: chat.branched_from_chat_id,
		branched_from_message_id: chat.branched_from_message_id,
		sampling: chat.sampling.0.clone(),
		subagent: chat.subagent_info(true),
		subagent_model_id: chat.subagent_model_id,
		message_count,
		last_message_at,
		created_at: chat.created_at,
		updated_at: chat.updated_at,
	}
}

async fn build_chat_response(pool: &PgPool, chat: &Chat) -> Result<ChatResponse, sqlx::Error> {
	let (message_count, last_message_at) = Chat::message_stats(pool, &chat.id).await?;
	Ok(chat_response_with_stats(chat, message_count, last_message_at))
}

/// GET /api/v1/chats
pub async fn list_chats(State(state): State<Arc<JobState>>, user: AuthUser, Query(page): Query<PageQuery>, Query(params): Query<ChatListParams>) -> Result<Response, AppError> {
	let pagination = Chat::pagination(&page);
	let mut chats = Chat::list_by_user(&state.db, &user.id, params.workspace_id.as_ref(), params.include_archived, pagination.limit, pagination.offset).await?;
	let has_more = chats.len() > pagination.page_size;
	chats.truncate(pagination.page_size);
	let chat_ids: Vec<Uuid> = chats.iter().map(|c| c.id).collect();
	let stats = Chat::message_stats_batch(&state.db, &chat_ids).await?;
	let responses = chats
		.iter()
		.map(|chat| {
			let (count, last) = stats.get(&chat.id).copied().unwrap_or((0, None));
			chat_response_with_stats(chat, count, last)
		})
		.collect::<Vec<_>>();
	json_ok(Page { has_more, items: responses })
}

/// POST /api/v1/chats
pub async fn create_chat(State(state): State<Arc<JobState>>, user: AuthUser, Json(req): Json<CreateChatRequest>) -> Result<Response, AppError> {
	if let Some(workspace_id) = req.workspace_id
		&& !Chat::verify_workspace_belongs_to_user(&state.db, &workspace_id, &user.id).await? {
			return Err(ErrorCode::NotFound.into());
		}

	let chat = Chat::create(&state.db, &user.id, req.workspace_id.as_ref(), req.title.as_deref()).await?;
	let response = build_chat_response(&state.db, &chat).await?;
	Ok(ResponseBuilder::new(ResponseBody::Json(response)).status(StatusCode::CREATED).build())
}

/// GET /api/v1/chats/:id
pub async fn get_chat(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	let chat = Chat::find_by_id_and_user(&state.db, &id, &user.id).await?.ok_or(ErrorCode::NotFound)?;
	let messages = Message::list_active_by_chat(&state.db, &id).await?;
	let mut chat_response = build_chat_response(&state.db, &chat).await?;
	chat_response.subagent = chat.subagent_info(state.running_turns.is_running(&id));
	let parent = match chat.parent_chat_id {
		Some(parent_id) => Chat::find_by_id_and_user(&state.db, &parent_id, &user.id).await?.map(|parent| ParentChat { id: parent.id, title: parent.title }),
		None => None,
	};
	let subagents = subagent_summaries(&state, parent.as_ref().map_or(id, |parent| parent.id)).await?;
	let messages = ChatMessageResponse::list_for(&state.db, &id, messages).await?;
	let pending_arena_round = match ArenaRound::pending_for_chat(&state.db, &id).await? {
		Some(round) => Some(round.to_response(&state.db).await?),
		None => None,
	};
	json_ok(ChatWithMessagesResponse {
		chat: chat_response,
		messages,
		pending_arena_round,
		knowledge_base_ids: crate::types::rag::KnowledgeBase::chat_ids(&state.db, &id).await?,
		subagents,
		parent,
	})
}

async fn subagent_summaries(state: &JobState, parent_chat_id: Uuid) -> Result<Vec<SubagentSummary>, sqlx::Error> {
	let ids = Chat::subagent_ids(&state.db, &parent_chat_id).await?;
	let live = state.running_turns.running_among(&ids);
	Chat::subagents(&state.db, &parent_chat_id, &live).await
}

/// PATCH /api/v1/chats/:id
pub async fn update_chat(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>, Json(req): Json<UpdateChatRequest>) -> Result<Response, AppError> {
	refuse_running_subagent(&state, &id, &user).await?;
	if let Some(Some(workspace_id)) = &req.workspace_id
		&& !Chat::verify_workspace_belongs_to_user(&state.db, workspace_id, &user.id).await? {
			return Err(ErrorCode::NotFound.into());
		}

	let chat = Chat::update(
		&state.db,
		&id,
		&user.id,
		req.title.as_deref(),
		req.workspace_id.as_ref().map(|w| w.as_ref()),
		req.is_pinned,
		req.is_archived,
	)
	.await?
	.ok_or(ErrorCode::NotFound)?;
	json_ok(build_chat_response(&state.db, &chat).await?)
}

/// PUT /api/v1/chats/:id/sampling
pub async fn update_chat_sampling(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>, Json(req): Json<ChatSampling>) -> Result<Response, AppError> {
	if !req.is_valid() {
		return Err(ErrorCode::ChatSamplingInvalid.into());
	}
	refuse_running_subagent(&state, &id, &user).await?;
	let chat = Chat::set_sampling(&state.db, &id, &user.id, &req).await?.ok_or(ErrorCode::NotFound)?;
	json_ok(build_chat_response(&state.db, &chat).await?)
}

/// A subagent chat whose turn runs right now is not changed or deleted.
async fn refuse_running_subagent(state: &JobState, id: &Uuid, user: &AuthUser) -> Result<(), AppError> {
	let chat = Chat::find_by_id_and_user(&state.db, id, &user.id).await?.ok_or(ErrorCode::NotFound)?;
	if chat.is_subagent() && state.running_turns.is_running(id) {
		return Err(ErrorCode::SubagentRunning.into());
	}
	Ok(())
}

/// `PUT /api/v1/chats/:id/subagent-model`
///
/// Fixes the model this chat's subagents run on, or lets the chat model choose again with `null`.
pub async fn update_subagent_model(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>, Json(req): Json<UpdateSubagentModelRequest>) -> Result<Response, AppError> {
	if let Some(model_id) = &req.model_id
		&& !(Model::serves_chat(&state.db, model_id).await? && Model::can_user_use_model(&state.db, &user.id, model_id).await?)
	{
		return Err(ErrorCode::ValidationFailed.into());
	}
	let chat = Chat::set_subagent_model(&state.db, &id, &user.id, req.model_id.as_ref()).await?.ok_or(ErrorCode::NotFound)?;
	json_ok(build_chat_response(&state.db, &chat).await?)
}

/// `POST /api/v1/chats/:id/stop`
///
/// Stops the chat's running turn and its subagents; what they wrote so far is saved.
pub async fn stop_chat(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	if !Chat::exists_for_user(&state.db, &id, &user.id).await? {
		return Err(ErrorCode::NotFound.into());
	}
	json_ok(serde_json::json!({"stopped": state.running_turns.stop(&id)}))
}

/// `POST /api/v1/chats/:chat_id/subagents/:agent_id/cancel`
pub async fn cancel_subagent(State(state): State<Arc<JobState>>, user: AuthUser, Path((chat_id, agent_id)): Path<(Uuid, Uuid)>) -> Result<Response, AppError> {
	if !Chat::exists_for_user(&state.db, &chat_id, &user.id).await? || Chat::find_subagent(&state.db, &chat_id, &agent_id).await?.is_none() {
		return Err(ErrorCode::NotFound.into());
	}
	json_ok(serde_json::json!({"stopped": state.running_turns.stop(&agent_id)}))
}

/// DELETE /api/v1/chats/:id
pub async fn delete_chat(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	refuse_running_subagent(&state, &id, &user).await?;
	if Chat::delete(&state.db, &id, &user.id).await? {
		Ok((StatusCode::NO_CONTENT, "").into_response())
	} else {
		Err(ErrorCode::NotFound.into())
	}
}
