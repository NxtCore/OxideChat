//! Notices routes.

use crate::types::notices::Notice;
use crate::types::{AppError, AuthUser, JobState, json_ok};
use axum::{extract::State, response::Response};
use std::sync::Arc;

/// GET /api/v1/notices
///
/// The notices for the chat composer that concern the user.
pub async fn list_notices(State(state): State<Arc<JobState>>, user: AuthUser) -> Result<Response, AppError> {
	json_ok(Notice::list_for_user(&state.db, &user.id).await?)
}
