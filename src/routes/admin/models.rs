use crate::types::consts::{ADMIN_DEVELOPER_MODELS_EDIT, ADMIN_GUARD_VIEW, ADMIN_PROVIDERS_EDIT, ADMIN_PROVIDERS_VIEW, ADMIN_TEAMS_EDIT, ADMIN_TEAMS_VIEW};
use crate::types::{AppError, AssignmentKind, AuthUser, JobState, PageQuery, ReplaceAssignmentsRequest, json_ok};
use crate::types::models::{AdminModelPatchBody, BulkSetModelsEnabledRequest, Model, ModelListParams, ModelPricing, ModelPricingOverrideRequest, SetModelEnabledRequest};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::extract::Query;
use axum::{
	Json,
	extract::{Path, State},
	response::Response,
};
use std::sync::Arc;
use uuid::Uuid;

/// GET /api/v1/admin/models; guardrail admins may list the check and chat models their rules pick from.
pub async fn list_models(State(state): State<Arc<JobState>>, auth: AuthUser, Query(page): Query<PageQuery>, Query(params): Query<ModelListParams>) -> Result<Response, AppError> {
	if matches!(params.model_type.as_deref(), Some("guard" | "chat")) {
		auth.require_any(&state.db, &[ADMIN_PROVIDERS_VIEW, ADMIN_GUARD_VIEW, ADMIN_DEVELOPER_MODELS_EDIT]).await?;
	} else {
		auth.require_any(&state.db, &[ADMIN_PROVIDERS_VIEW, ADMIN_DEVELOPER_MODELS_EDIT]).await?;
	}

	let models = Model::list_for_admin(&state.db, &page, &params).await?;

	Ok(ResponseBuilder::new(ResponseBody::Json(models)).build())
}

pub async fn list_image_models(State(state): State<Arc<JobState>>, auth: AuthUser, Query(page): Query<PageQuery>, Query(params): Query<ModelListParams>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_VIEW).await?;

	let models = Model::list_image_models_for_admin(&state.db, &page, params.query, params.provider_id).await?;

	Ok(ResponseBuilder::new(ResponseBody::Json(models)).build())
}

/// GET /api/v1/admin/models/:id
pub async fn get_model(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require_any(&state.db, &[ADMIN_PROVIDERS_VIEW, ADMIN_GUARD_VIEW, ADMIN_DEVELOPER_MODELS_EDIT]).await?;

	let row = Model::find_for_admin(&state.db, &id).await?.ok_or(ErrorCode::NotFound)?;

	Ok(ResponseBuilder::new(ResponseBody::Json(row)).build())
}

pub async fn list_image_model_providers(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_VIEW).await?;

	let providers = Model::list_image_providers_for_admin(&state.db).await?;

	Ok(ResponseBuilder::new(ResponseBody::Json(providers)).build())
}

pub async fn get_model_pricing(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_VIEW).await?;

	let pricing = ModelPricing::effective(&state.db, &id).await?.ok_or(ErrorCode::NotFound)?;

	Ok(ResponseBuilder::new(ResponseBody::Json(pricing)).build())
}

pub async fn put_model_pricing(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(req): Json<ModelPricingOverrideRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;

	json_ok(ModelPricing::save_override(&state.db, &id, req.pricing, &auth.id).await?)
}

pub async fn delete_model_pricing(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;

	Model::find_by_id(&state.db, &id).await?.ok_or(ErrorCode::NotFound)?;
	ModelPricing::delete_override(&state.db, &id, &auth.id).await?;

	Ok(ResponseBuilder::<()>::new(ResponseBody::Empty).build())
}

/// PATCH /api/v1/admin/models/:id
pub async fn patch_model(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(req): Json<AdminModelPatchBody>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;

	Model::apply_admin_patch(&state.db, &id, req, &auth.id).await?;

	Ok(ResponseBuilder::<()>::new(ResponseBody::Empty).build())
}

/// PATCH /api/v1/admin/models/:id/enabled
pub async fn set_model_enabled(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(req): Json<SetModelEnabledRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;

	Model::set_enabled(&state.db, &id, req.is_enabled).await?;

	Ok(ResponseBuilder::<()>::new(ResponseBody::Empty).build())
}

/// PATCH /api/v1/admin/models/bulk-enabled
pub async fn bulk_set_models_enabled(State(state): State<Arc<JobState>>, auth: AuthUser, Json(req): Json<BulkSetModelsEnabledRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;

	json_ok(Model::bulk_set_enabled(&state.db, &req).await?)
}

/// GET /api/v1/admin/models/:id/assignments
///
/// The teams that may use the model.
pub async fn get_model_assignments(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TEAMS_VIEW).await?;

	json_ok(Model::assignments(&state.db, &id).await?)
}

/// PUT /api/v1/admin/models/:id/assignments
///
/// Replaces the teams that have their own grant for the model; it changes team access, so it needs the teams permission.
pub async fn replace_model_assignments(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(req): Json<ReplaceAssignmentsRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_TEAMS_EDIT).await?;

	if !req.is_valid_for(&Model::ASSIGNMENT_KINDS) {
		return Err(ErrorCode::ValidationFailed.into());
	}
	Model::find_by_id(&state.db, &id).await?.ok_or(ErrorCode::NotFound)?;
	Model::replace_assignments(&state.db, &auth.id, &id, &req.ids(AssignmentKind::Team))
		.await
		.map_err(|error| AppError::foreign_key_or(error, ErrorCode::ValidationFailed))?;
	json_ok(Model::assignments(&state.db, &id).await?)
}
