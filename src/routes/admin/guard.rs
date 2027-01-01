use crate::config::Config;
use crate::types::consts::{ADMIN_GUARD_EDIT, ADMIN_GUARD_EVENTS_VIEW, ADMIN_GUARD_TEST, ADMIN_GUARD_VIEW};
use crate::types::{
	AppError, AuthUser, GuardError, GuardEvent, GuardEventQuery, GuardRule, GuardRuleInput, GuardSettings, GuardTestRequest, JobState, PageQuery, ReplaceAssignmentsRequest, json_ok,
};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{
	Json,
	extract::{Path, Query, State},
	http::StatusCode,
	response::{IntoResponse, Response},
};
use std::sync::Arc;
use uuid::Uuid;

async fn find(state: &JobState, id: &Uuid) -> Result<GuardRule, AppError> {
	GuardRule::find(&state.db, id).await?.ok_or_else(|| GuardError::NotFound.into())
}

pub async fn list_rules(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_VIEW).await?;
	json_ok(GuardRule::list_with_stats(&state.db).await?)
}

pub async fn get_rule(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_VIEW).await?;
	json_ok(find(&state, &id).await?.into_response(&state.db).await?)
}

pub async fn create_rule(State(state): State<Arc<JobState>>, auth: AuthUser, Json(input): Json<GuardRuleInput>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_EDIT).await?;
	input.validate(&state.db).await?;
	let rule = GuardRule::create(&state.db, &auth.id, &input).await?;
	Ok(ResponseBuilder::new(ResponseBody::Json(rule)).status(StatusCode::CREATED).build())
}

pub async fn update_rule(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(input): Json<GuardRuleInput>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_EDIT).await?;
	input.validate(&state.db).await?;
	json_ok(GuardRule::update(&state.db, &id, &auth.id, &input).await?)
}

pub async fn delete_rule(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_EDIT).await?;
	find(&state, &id).await?.delete(&state.db, &auth.id).await?;
	Ok((StatusCode::NO_CONTENT, "").into_response())
}

pub async fn get_assignments(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_VIEW).await?;
	find(&state, &id).await?;
	json_ok(GuardRule::assignments(&state.db, &id).await?)
}

pub async fn replace_assignments(
	State(state): State<Arc<JobState>>,
	auth: AuthUser,
	Path(id): Path<Uuid>,
	Json(req): Json<ReplaceAssignmentsRequest>,
) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_EDIT).await?;
	if !req.is_valid_for(&GuardRule::ASSIGNMENT_KINDS) {
		return Err(ErrorCode::ValidationFailed.into());
	}
	let rule = find(&state, &id).await?;
	rule.replace_assignments(&state.db, &auth.id, &req)
		.await
		.map_err(|error| match error {
			GuardError::Database(error) => AppError::foreign_key_or(error, ErrorCode::ValidationFailed),
			error => error.into(),
		})?;
	json_ok(GuardRule::assignments(&state.db, &id).await?)
}

/// Runs rules on a sample conversation without blocking or rerouting anything; only the check models run.
pub async fn test_rules(State(state): State<Arc<JobState>>, auth: AuthUser, Json(req): Json<GuardTestRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_TEST).await?;
	json_ok(req.run(&state, &auth.id).await?)
}

pub async fn list_events(
	State(state): State<Arc<JobState>>,
	auth: AuthUser,
	Query(filter): Query<GuardEventQuery>,
	Query(page): Query<PageQuery>,
) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_EVENTS_VIEW).await?;
	json_ok(GuardEvent::list(&state.db, &filter, &page).await?)
}

pub async fn get_settings(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_EVENTS_VIEW).await?;
	json_ok(Config::get().guard())
}

pub async fn update_settings(State(state): State<Arc<JobState>>, auth: AuthUser, Json(settings): Json<GuardSettings>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_GUARD_EDIT).await?;
	settings.validate()?;
	Config::get().set_guard(&state.db, settings).await?;
	json_ok(Config::get().guard())
}
