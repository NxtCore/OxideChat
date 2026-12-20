use crate::types::{
	AppError, ArenaRound, AuthUser, BranchFromMessageRequest, BranchResponse, Chat, ChatMessageResponse, ChatResponse, EditMessageRequest, JobState, Message, MessageListParams, ReasoningDetails,
	SendMessageRequest, SwitchForkRequest, UpdateMessageUiStateRequest, json_ok, validate_ui_state,
};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{
	Json,
	extract::{Path, Query, State},
	http::StatusCode,
	response::Response,
};
use std::sync::Arc;
use uuid::Uuid;

async fn require_chat(state: &JobState, chat_id: &Uuid, user: &AuthUser) -> Result<(), AppError> {
	if Chat::exists_for_user(&state.db, chat_id, &user.id).await? {
		Ok(())
	} else {
		Err(ErrorCode::NotFound.into())
	}
}

/// Refuses to edit, fork or branch a subagent chat, which only goes on with new messages.
async fn require_main_chat(state: &JobState, chat_id: &Uuid, user: &AuthUser) -> Result<Chat, AppError> {
	let chat = Chat::find_by_id_and_user(&state.db, chat_id, &user.id).await?.ok_or(ErrorCode::NotFound)?;
	if chat.is_subagent() { Err(ErrorCode::SubagentReadOnly.into()) } else { Ok(chat) }
}

async fn find_message(state: &JobState, chat_id: &Uuid, message_id: &Uuid) -> Result<Message, AppError> {
	Ok(Message::find_by_id_and_chat(&state.db, message_id, chat_id).await?.ok_or(ErrorCode::NotFound)?)
}

async fn require_decided(state: &JobState, message: &Message) -> Result<(), AppError> {
	if ArenaRound::is_undecided(&state.db, message.arena_round_id.as_ref()).await? {
		Err(ErrorCode::ArenaRoundPending.into())
	} else {
		Ok(())
	}
}

/// GET /`api/v1/chats/:chat_id/messages`
pub async fn list_messages(State(state): State<Arc<JobState>>, user: AuthUser, Path(chat_id): Path<Uuid>, Query(params): Query<MessageListParams>) -> Result<Response, AppError> {
	require_chat(&state, &chat_id, &user).await?;
	let messages = Message::list_by_chat(&state.db, &chat_id, params.before.as_ref(), params.after.as_ref()).await?;
	json_ok(ChatMessageResponse::list_for(&state.db, &chat_id, messages).await?)
}

/// POST /`api/v1/chats/:chat_id/messages`
pub async fn send_message(State(state): State<Arc<JobState>>, user: AuthUser, Path(chat_id): Path<Uuid>, Json(req): Json<SendMessageRequest>) -> Result<Response, AppError> {
	Chat::find_by_id_and_user(&state.db, &chat_id, &user.id).await?.ok_or(ErrorCode::NotFound)?;

	let reasoning_details = ReasoningDetails {
		effort: req.reasoning_effort,
		budget_tokens: req.reasoning_budget_tokens,
	};

	let message = Message::create_user_message(&state.db, &chat_id, &req.content, req.model_id.as_ref(), &reasoning_details).await;
	let _ = Chat::touch(&state.db, &chat_id).await;

	let response = ChatMessageResponse::from(message?);
	Ok(ResponseBuilder::new(ResponseBody::Json(response)).status(StatusCode::CREATED).build())
}

/// POST /`api/v1/chats/:chat_id/messages/:message_id/edit`
pub async fn edit_message(State(state): State<Arc<JobState>>, user: AuthUser, Path((chat_id, message_id)): Path<(Uuid, Uuid)>, Json(req): Json<EditMessageRequest>) -> Result<Response, AppError> {
	require_main_chat(&state, &chat_id, &user).await?;
	let original = find_message(&state, &chat_id, &message_id).await?;
	let new_message = Message::create_fork(&state.db, &chat_id, &original, &req.content).await?;
	let _ = Chat::touch(&state.db, &chat_id).await;
	let sibling_count = Message::sibling_count(&state.db, &chat_id, new_message.parent_id.as_ref()).await?;

	let mut response = ChatMessageResponse::from(new_message);
	response.sibling_count = sibling_count as i32;
	Ok(ResponseBuilder::new(ResponseBody::Json(response)).status(StatusCode::CREATED).build())
}

/// POST /api/v1/chats/:chat_id/messages/:message_id/switch-fork
pub async fn switch_fork(State(state): State<Arc<JobState>>, user: AuthUser, Path((chat_id, message_id)): Path<(Uuid, Uuid)>, Json(req): Json<SwitchForkRequest>) -> Result<Response, AppError> {
	require_chat(&state, &chat_id, &user).await?;
	let msg = find_message(&state, &chat_id, &message_id).await?;
	require_decided(&state, &msg).await?;
	let target = Message::switch_to_fork(&state.db, &chat_id, msg.parent_id.as_ref(), req.fork_index).await?.ok_or(ErrorCode::NotFound)?;
	json_ok(ChatMessageResponse::from(target))
}

/// GET /`api/v1/chats/:chat_id/messages/:message_id/siblings`
pub async fn get_siblings(State(state): State<Arc<JobState>>, user: AuthUser, Path((chat_id, message_id)): Path<(Uuid, Uuid)>) -> Result<Response, AppError> {
	require_chat(&state, &chat_id, &user).await?;
	let msg = find_message(&state, &chat_id, &message_id).await?;
	require_decided(&state, &msg).await?;
	let siblings = Message::siblings(&state.db, &chat_id, msg.parent_id.as_ref()).await?;
	let count = siblings.len() as i32;
	let responses: Vec<ChatMessageResponse> = siblings
		.into_iter()
		.map(|m| {
			let mut r = ChatMessageResponse::from(m);
			r.sibling_count = count;
			r
		})
		.collect();
	json_ok(responses)
}

/// PUT /`api/v1/chats/:chat_id/messages/:message_id/ui-state`
pub async fn update_message_ui_state(
	State(state): State<Arc<JobState>>,
	user: AuthUser,
	Path((chat_id, message_id)): Path<(Uuid, Uuid)>,
	Json(req): Json<UpdateMessageUiStateRequest>,
) -> Result<Response, AppError> {
	require_chat(&state, &chat_id, &user).await?;
	if !validate_ui_state(&req.ui_state) {
		return Err(ErrorCode::ValidationFailed.into());
	}
	let scope = crate::config::Config::get().interactive_ui();
	let updated = Message::update_ui_state(&state.db, &message_id, &chat_id, &req.ui_state, &scope).await?.ok_or(ErrorCode::NotFound)?;
	json_ok(serde_json::json!({ "ui_state": updated.ui_state.0 }))
}

/// DELETE /`api/v1/chats/:chat_id/messages/:message_id/fork`
pub async fn delete_fork(State(state): State<Arc<JobState>>, user: AuthUser, Path((chat_id, message_id)): Path<(Uuid, Uuid)>) -> Result<Response, AppError> {
	require_chat(&state, &chat_id, &user).await?;
	if Message::delete(&state.db, &message_id, &chat_id).await? {
		Ok(ResponseBuilder::new(ResponseBody::<()>::Empty).status(StatusCode::NO_CONTENT).build())
	} else {
		Err(ErrorCode::NotFound.into())
	}
}

/// POST /`api/v1/chats/:chat_id/messages/:message_id/branch`
pub async fn branch_from_message(State(state): State<Arc<JobState>>, user: AuthUser, Path((chat_id, message_id)): Path<(Uuid, Uuid)>, Json(req): Json<BranchFromMessageRequest>) -> Result<Response, AppError> {
	let source_chat = require_main_chat(&state, &chat_id, &user).await?;
	let source_message = find_message(&state, &chat_id, &message_id).await?;
	if let Some(workspace_id) = &req.workspace_id
		&& !Chat::verify_workspace_belongs_to_user(&state.db, workspace_id, &user.id).await?
	{
		return Err(ErrorCode::NotFound.into());
	}

	let new_chat = Chat::create_branched(
		&state.db,
		&user.id,
		req.workspace_id.or(source_chat.workspace_id).as_ref(),
		req.title.as_deref().or(source_chat.title.as_deref()),
		&chat_id,
		&message_id,
	)
	.await?;

	crate::types::rag::KnowledgeBase::copy_chat_sources(&state.db, &chat_id, &new_chat.id).await?;
	crate::types::route_pins::RoutePin::copy_chat(&state.db, &chat_id, &new_chat.id).await?;

	let is_user_message = source_message.role == "user";

	let messages_to_copy = if is_user_message {
		Message::list_active_before(&state.db, &chat_id, source_message.created_at).await?
	} else {
		Message::list_active_up_to(&state.db, &chat_id, source_message.created_at).await?
	};

	Message::copy_to_chat(&state.db, &new_chat.id, &messages_to_copy).await?;

	let message_count = messages_to_copy.len() as i64;
	let last_message_at = messages_to_copy.last().map(|m| m.created_at);

	let chat_response = ChatResponse {
		id: new_chat.id,
		workspace_id: new_chat.workspace_id,
		title: new_chat.title,
		is_pinned: new_chat.is_pinned,
		is_archived: new_chat.is_archived,
		is_temporary: new_chat.is_temporary,
		expires_at: new_chat.expires_at,
		branched_from_chat_id: new_chat.branched_from_chat_id,
		branched_from_message_id: new_chat.branched_from_message_id,
		sampling: new_chat.sampling.0,
		subagent: None,
		subagent_model_id: new_chat.subagent_model_id,
		message_count,
		last_message_at,
		created_at: new_chat.created_at,
		updated_at: new_chat.updated_at,
	};

	let (prefill_content, prefill_parts) = if is_user_message {
		(Some(source_message.content), source_message.content_parts)
	} else {
		(None, None)
	};

	Ok(ResponseBuilder::new(ResponseBody::Json(BranchResponse {
		chat: chat_response,
		prefill_content,
		prefill_parts,
	}))
	.status(StatusCode::CREATED)
	.build())
}
