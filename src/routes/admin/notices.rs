use crate::types::consts::{ADMIN_NOTICES_EDIT, ADMIN_NOTICES_VIEW};
use crate::types::notices::{ManualNoticeInput, MuteNotice, Notice, NoticeQuery, NoticeSearch};
use crate::types::{AppError, AuthUser, JobState, PageQuery, ReplaceAssignmentsRequest, json_ok};
use axum::{
	Json,
	extract::{Path, Query, State},
	response::Response,
};
use std::sync::Arc;
use uuid::Uuid;

pub async fn list(State(state): State<Arc<JobState>>, auth: AuthUser, Query(filters): Query<NoticeQuery>, Query(page): Query<PageQuery>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_VIEW).await?;
	json_ok(Notice::list_admin(&state.db, &filters, &page).await?)
}

pub async fn providers(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_VIEW).await?;
	json_ok(Notice::providers(&state.db).await?)
}

pub async fn mute(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(input): Json<MuteNotice>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_EDIT).await?;
	Notice::set_muted(&state.db, &auth.id, &id, input.muted, false).await?;
	json_ok(())
}

pub async fn mute_provider(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(input): Json<MuteNotice>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_EDIT).await?;
	Notice::set_muted(&state.db, &auth.id, &id, input.muted, true).await?;
	json_ok(())
}

pub async fn create(State(state): State<Arc<JobState>>, auth: AuthUser, Json(input): Json<ManualNoticeInput>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_EDIT).await?;
	json_ok(Notice::save(&state.db, &auth.id, None, &input).await?)
}

pub async fn update(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(input): Json<ManualNoticeInput>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_EDIT).await?;
	json_ok(Notice::save(&state.db, &auth.id, Some(id), &input).await?)
}

pub async fn delete(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_EDIT).await?;
	Notice::delete(&state.db, &auth.id, &id).await?;
	json_ok(())
}

pub async fn options(State(state): State<Arc<JobState>>, auth: AuthUser, Query(search): Query<NoticeSearch>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_EDIT).await?;
	json_ok(Notice::options(&state.db, search.q.as_deref().unwrap_or_default()).await?)
}

pub async fn assignments(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_VIEW).await?;
	json_ok(Notice::assignments(&state.db, &id).await?)
}

pub async fn replace_assignments(
	State(state): State<Arc<JobState>>,
	auth: AuthUser,
	Path(id): Path<Uuid>,
	Json(input): Json<ReplaceAssignmentsRequest>,
) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_NOTICES_EDIT).await?;
	Notice::replace_assignments(&state.db, &auth.id, &id, &input).await?;
	json_ok(Notice::assignments(&state.db, &id).await?)
}
