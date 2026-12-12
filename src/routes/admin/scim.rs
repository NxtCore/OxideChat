//! Admin routes for SCIM provisioning tokens.

use crate::types::consts::ADMIN_SCIM_EDIT;
use crate::types::{AppError, AuthUser, CreateScimTokenRequest, JobState, ScimToken, json_ok};
use crate::utils::response::ErrorCode;
use axum::{
	Json,
	extract::{Path, State},
	http::StatusCode,
	response::{IntoResponse, Response},
};
use std::sync::Arc;
use uuid::Uuid;

/// GET /api/v1/admin/scim/tokens
pub async fn list_tokens(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_SCIM_EDIT).await?;
	json_ok(ScimToken::list(&state.db).await?)
}

/// POST /api/v1/admin/scim/tokens
pub async fn create_token(State(state): State<Arc<JobState>>, auth: AuthUser, Json(request): Json<CreateScimTokenRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_SCIM_EDIT).await?;
	let created = ScimToken::create(&state.db, &auth.id, &request)
		.await
		.map_err(|error| AppError::foreign_key_or(error, ErrorCode::ValidationFailed))?
		.ok_or(ErrorCode::ValidationFailed)?;
	json_ok(created)
}

/// DELETE /api/v1/admin/scim/tokens/{id}
pub async fn revoke_token(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_SCIM_EDIT).await?;
	if !ScimToken::revoke(&state.db, &auth.id, &id).await? {
		return Err(ErrorCode::NotFound.into());
	}
	Ok(StatusCode::NO_CONTENT.into_response())
}
