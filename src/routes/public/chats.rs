use crate::types::{
	AppError, AuthUser, BaseType, Chat, ChatListParams, ChatSampling, ChatSearchParams, ChatShare, CreateChatRequest, CreateChatShareRequest, DeletedChatsResponse, ImportChatsParams, JobState,
	Page, PageQuery, RequestContext, UpdateChatRequest, UpdateChatShareRequest, json_ok,
};
use crate::types::models::Model;
use crate::types::UpdateSubagentModelRequest;
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{
	Json,
	body::Bytes,
	extract::{Extension, Path, Query, State},
	http::StatusCode,
	response::{IntoResponse, Response},
};
use std::sync::Arc;
use uuid::Uuid;

/// GET /api/v1/chats
pub async fn list_chats(State(state): State<Arc<JobState>>, user: AuthUser, Query(page): Query<PageQuery>, Query(params): Query<ChatListParams>) -> Result<Response, AppError> {
	let pagination = Chat::pagination(&page);
	let mut chats = Chat::list_by_user(&state.db, &user.id, &params, pagination.limit, pagination.offset).await?;
	let has_more = chats.len() > pagination.page_size;
	chats.truncate(pagination.page_size);
	let chat_ids: Vec<Uuid> = chats.iter().map(|c| c.id).collect();
	let stats = Chat::message_stats_batch(&state.db, &chat_ids).await?;
	let responses = chats
		.iter()
		.map(|chat| {
			let (count, last) = stats.get(&chat.id).copied().unwrap_or((0, None));
			chat.to_response(count, last)
		})
		.collect::<Vec<_>>();
	json_ok(Page { has_more, items: responses })
}

/// GET /api/v1/chats/search
pub async fn search_chats(State(state): State<Arc<JobState>>, user: AuthUser, Query(page): Query<PageQuery>, Query(params): Query<ChatSearchParams>) -> Result<Response, AppError> {
	json_ok(Chat::search_for_user(&state.db, &user.id, &params, &page).await?)
}

/// POST /api/v1/chats/import
pub async fn import_chats(State(state): State<Arc<JobState>>, user: AuthUser, Query(params): Query<ImportChatsParams>, body: Bytes) -> Result<Response, AppError> {
	json_ok(Chat::import_from_bytes(&state.db, &user.id, params.workspace_id.as_ref(), &body).await?)
}

/// POST /api/v1/chats
pub async fn create_chat(State(state): State<Arc<JobState>>, user: AuthUser, Json(req): Json<CreateChatRequest>) -> Result<Response, AppError> {
	if let Some(workspace_id) = req.workspace_id
		&& !Chat::verify_workspace_belongs_to_user(&state.db, &workspace_id, &user.id).await? {
			return Err(ErrorCode::NotFound.into());
		}

	let chat = Chat::create_from_request(&state.db, &user.id, &req).await?;
	let response = chat.response(&state.db).await?;
	Ok(ResponseBuilder::new(ResponseBody::Json(response)).status(StatusCode::CREATED).build())
}

/// GET /api/v1/chats/:id
pub async fn get_chat(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	json_ok(Chat::with_messages(&state.db, &id, &user.id, &state.running_turns).await?.ok_or(ErrorCode::NotFound)?)
}

/// PATCH /api/v1/chats/:id
pub async fn update_chat(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>, Json(req): Json<UpdateChatRequest>) -> Result<Response, AppError> {
	refuse_running_subagent(&state, &id, &user).await?;
	if req.is_temporary == Some(true) {
		return Err(ErrorCode::ValidationFailed.into());
	}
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
		req.is_temporary,
	)
	.await?
	.ok_or(ErrorCode::NotFound)?;
	json_ok(chat.response(&state.db).await?)
}

/// PUT /api/v1/chats/:id/sampling
pub async fn update_chat_sampling(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>, Json(req): Json<ChatSampling>) -> Result<Response, AppError> {
	if !req.is_valid() {
		return Err(ErrorCode::ChatSamplingInvalid.into());
	}
	refuse_running_subagent(&state, &id, &user).await?;
	let chat = Chat::set_sampling(&state.db, &id, &user.id, &req).await?.ok_or(ErrorCode::NotFound)?;
	json_ok(chat.response(&state.db).await?)
}

/// A subagent chat whose turn runs right now is not changed or deleted.
async fn refuse_running_subagent(state: &JobState, id: &Uuid, user: &AuthUser) -> Result<(), AppError> {
	let chat = Chat::find_by_id_and_user(&state.db, id, &user.id).await?.ok_or(ErrorCode::NotFound)?;
	if chat.is_running_subagent(&state.running_turns) {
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
	json_ok(chat.response(&state.db).await?)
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
	let chat_ids = Chat::delete(&state.db, &id, &user.id).await?;
	if chat_ids.is_empty() {
		return Err(ErrorCode::NotFound.into());
	}
	json_ok(DeletedChatsResponse { chat_ids })
}

/// `GET /api/v1/chats/{id}/share`
pub async fn get_chat_share(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	json_ok(ChatShare::find_active_for_chat(&state.db, &id, &user.id).await?)
}

/// `POST /api/v1/chats/{id}/share`
pub async fn create_chat_share(
	State(state): State<Arc<JobState>>,
	user: AuthUser,
	Path(id): Path<Uuid>,
	Json(req): Json<CreateChatShareRequest>,
) -> Result<Response, AppError> {
	let share = ChatShare::create_or_update(&state.db, &id, &user.id, req.visibility).await?;
	Ok(ResponseBuilder::new(ResponseBody::Json(share)).status(StatusCode::CREATED).build())
}

/// `PATCH /api/v1/chats/{id}/share`
pub async fn update_chat_share(
	State(state): State<Arc<JobState>>,
	user: AuthUser,
	Path(id): Path<Uuid>,
	Json(req): Json<UpdateChatShareRequest>,
) -> Result<Response, AppError> {
	json_ok(ChatShare::update_for_chat(&state.db, &id, &user.id, &req).await?)
}

/// `DELETE /api/v1/chats/{id}/share`
pub async fn revoke_chat_share(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	ChatShare::revoke_for_chat(&state.db, &id, &user.id).await?;
	Ok((StatusCode::NO_CONTENT, "").into_response())
}

/// `GET /api/v1/shares/{token}`
pub async fn get_shared_chat(
	State(state): State<Arc<JobState>>,
	Extension(RequestContext { user }): Extension<RequestContext>,
	Path(token): Path<String>,
) -> Result<Response, AppError> {
	json_ok(ChatShare::fetch_by_token(&state.db, &token, user.as_ref()).await?)
}
