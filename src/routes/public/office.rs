use crate::logging::{AuditLog, EntityType, LogEvent};
use crate::types::office::OfficeToolsQuery;
use crate::types::{AppError, AuthUser, JobState, json_ok};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{
	extract::{Query, State},
	http::{HeaderName, StatusCode, header},
	response::{IntoResponse, Response},
};
use std::sync::Arc;

const MANIFEST_HEADERS: [(HeaderName, &str); 3] = [
	(header::CONTENT_TYPE, "application/xml; charset=utf-8"),
	(header::CONTENT_DISPOSITION, "attachment; filename=\"office-add-in.xml\""),
	(header::CACHE_CONTROL, "no-cache"),
];

/// GET /api/v1/office/manifest.xml
///
/// The file that installs the Office add-in. Public, because Microsoft 365 may load it from this address itself.
pub async fn get_manifest() -> Result<Response, AppError> {
	let manifest = crate::types::office::instance_manifest().await?;
	Ok((MANIFEST_HEADERS, manifest).into_response())
}

/// POST /api/v1/office/sessions
///
/// Starts a session for the Office add-in of the signed-in user and returns its token.
pub async fn create_session(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	let session = auth.create_office_session(&state.db).await?.ok_or(ErrorCode::AccountDisabled)?;
	AuditLog::log(&state.db, LogEvent::OfficeSessionCreated, Some(auth.id), Some(EntityType::Session), None);
	Ok(ResponseBuilder::new(ResponseBody::Json(session)).status(StatusCode::CREATED).build())
}

/// GET /api/v1/office/tools?app=word
///
/// The document tools every chat in the app's pane has, for the tool selector.
pub async fn list_tools(_auth: AuthUser, Query(query): Query<OfficeToolsQuery>) -> Result<Response, AppError> {
	json_ok(query.app.tool_list())
}
