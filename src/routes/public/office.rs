use crate::logging::{AuditLog, EntityType, LogEvent};
use crate::types::{AppError, AuthUser, JobState};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{extract::State, http::StatusCode, response::Response};
use std::sync::Arc;

/// POST /api/v1/office/sessions
///
/// Starts a session for the Office add-in of the signed-in user and returns its token.
pub async fn create_session(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	let session = auth.create_office_session(&state.db).await?.ok_or(ErrorCode::AccountDisabled)?;
	AuditLog::log(&state.db, LogEvent::OfficeSessionCreated, Some(auth.id), Some(EntityType::Session), None);
	Ok(ResponseBuilder::new(ResponseBody::Json(session)).status(StatusCode::CREATED).build())
}
