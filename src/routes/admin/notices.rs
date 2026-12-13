use crate::types::consts::{ADMIN_NOTICES_EDIT, ADMIN_NOTICES_VIEW};
use crate::types::notices::{MuteNotice, Notice, NoticeQuery};
use crate::types::{AppError, AuthUser, JobState, PageQuery, json_ok};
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
