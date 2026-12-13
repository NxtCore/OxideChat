use crate::types::{AppError, AssignmentOptionsQuery, AuthUser, JobState, PageQuery, json_ok};
use axum::{
	extract::{Query, State},
	response::Response,
};
use std::sync::Arc;

pub async fn options(
	State(state): State<Arc<JobState>>,
	auth: AuthUser,
	Query(search): Query<AssignmentOptionsQuery>,
	Query(page): Query<PageQuery>,
) -> Result<Response, AppError> {
	let permissions = auth.require_permissions(&state.db, search.context.edit_permission()).await?;
	json_ok(search.options(&state.db, &permissions, &page).await?)
}
