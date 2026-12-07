//! Gateway models: public names for gateway clients served by one or more provider models.

use crate::types::consts::{ADMIN_DEVELOPER_MODELS_EDIT, ADMIN_DEVELOPER_VIEW};
use crate::types::{AppError, AuthUser, GatewayModel, JobState, SaveGatewayModelRequest, SetGatewayModelAliasRequest, SetGatewayModelEnabledRequest, json_ok};
use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use std::sync::Arc;
use uuid::Uuid;

/// GET /api/v1/admin/gateway-models
pub async fn list_gateway_models(State(state): State<Arc<JobState>>, user: AuthUser) -> Result<Response, AppError> {
	user.require(&state.db, ADMIN_DEVELOPER_VIEW).await?;
	json_ok(GatewayModel::list(&state.db).await?)
}

/// GET /api/v1/admin/gateway-models/{id}
pub async fn get_gateway_model(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	user.require(&state.db, ADMIN_DEVELOPER_VIEW).await?;
	json_ok(GatewayModel::find(&state.db, &id).await?)
}

/// POST /api/v1/admin/gateway-models
pub async fn create_gateway_model(State(state): State<Arc<JobState>>, user: AuthUser, Json(request): Json<SaveGatewayModelRequest>) -> Result<Response, AppError> {
	user.require(&state.db, ADMIN_DEVELOPER_MODELS_EDIT).await?;
	json_ok(GatewayModel::create(&state.db, &user.id, request).await?)
}

/// PUT /api/v1/admin/gateway-models/{id}
pub async fn update_gateway_model(
	State(state): State<Arc<JobState>>,
	user: AuthUser,
	Path(id): Path<Uuid>,
	Json(request): Json<SaveGatewayModelRequest>,
) -> Result<Response, AppError> {
	user.require(&state.db, ADMIN_DEVELOPER_MODELS_EDIT).await?;
	json_ok(GatewayModel::update(&state.db, &user.id, &id, request).await?)
}

/// PUT /api/v1/admin/gateway-models/{id}/enabled
pub async fn set_gateway_model_enabled(
	State(state): State<Arc<JobState>>,
	user: AuthUser,
	Path(id): Path<Uuid>,
	Json(request): Json<SetGatewayModelEnabledRequest>,
) -> Result<Response, AppError> {
	user.require(&state.db, ADMIN_DEVELOPER_MODELS_EDIT).await?;
	json_ok(GatewayModel::set_enabled(&state.db, &user.id, &id, request.enabled).await?)
}

/// GET /api/v1/admin/gateway-models/aliases: the aliases that name a provider model directly.
pub async fn list_model_aliases(State(state): State<Arc<JobState>>, user: AuthUser) -> Result<Response, AppError> {
	user.require(&state.db, ADMIN_DEVELOPER_VIEW).await?;
	json_ok(GatewayModel::model_aliases(&state.db).await?)
}

/// PUT /api/v1/admin/gateway-models/aliases
pub async fn set_gateway_model_alias(State(state): State<Arc<JobState>>, user: AuthUser, Json(request): Json<SetGatewayModelAliasRequest>) -> Result<Response, AppError> {
	user.require(&state.db, ADMIN_DEVELOPER_MODELS_EDIT).await?;
	json_ok(GatewayModel::set_alias(&state.db, &user.id, request).await?)
}

/// DELETE /api/v1/admin/gateway-models/{id}
pub async fn delete_gateway_model(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	user.require(&state.db, ADMIN_DEVELOPER_MODELS_EDIT).await?;
	GatewayModel::delete(&state.db, &user.id, &id).await?;
	Ok((StatusCode::NO_CONTENT, "").into_response())
}
