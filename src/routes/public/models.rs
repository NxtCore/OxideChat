//! Models routes.
//!
//! Public endpoint for listing available AI models.

use crate::types::catalog::GatewayCatalogModel;
use crate::types::models::{Model, ModelListParams, ModelViewer, SetFavoriteRequest};
use crate::types::models_configs::ModelConfig;
use crate::types::{AppError, AuthUser, EffectiveProviderRouting, JobState, PageQuery, json_ok};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::response::Response;
use std::sync::Arc;
use uuid::Uuid;

/// GET /api/v1/models
///
/// List all available AI models from the database.
pub async fn list_models(State(state): State<Arc<JobState>>, user: AuthUser, Query(page): Query<PageQuery>, Query(params): Query<ModelListParams>) -> Result<Response, AppError> {
	let viewer = ModelViewer { user_id: &user.id };
	let mut models = Model::list_for_user(
		&state.db,
		viewer,
		&page,
		false,
		params.query.as_deref(),
		params.is_favorite.unwrap_or(false),
		params.provider_id.as_ref(),
	)
	.await?;

	Model::mark_budget_blocked(&state.db, user.id, &mut models.items).await;

	json_ok(models)
}

/// GET /api/v1/models/:id/provider-options
///
/// Upstream provider options for a runnable model, used by the chat provider selector. Only users who
/// get the selector may call it, and only the upstream providers they may use are listed. Endpoints are
/// fetched lazily on first open (when nothing is stored yet and the parent catalog model is available),
/// mirroring the admin endpoint but available to any authenticated user.
pub async fn get_provider_options(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	let routing = EffectiveProviderRouting::for_user(&state.db, &user.id).await?;
	if !routing.selector_enabled {
		return Err(ErrorCode::InsufficientPermissions.into());
	}

	if !Model::can_user_use_model(&state.db, &user.id, &id).await? {
		return Err(ErrorCode::InsufficientPermissions.into());
	}

	json_ok(GatewayCatalogModel::provider_options_for_user(&state.db, &id, &routing).await?)
}

/// POST /api/v1/models/:id/favorite
///
/// Toggle or set the favorite status of a model for the current user.
pub async fn set_model_favorite(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>, Json(body): Json<SetFavoriteRequest>) -> Result<Response, AppError> {
	if !Model::can_user_use_model(&state.db, &user.id, &id).await? {
		return Err(ErrorCode::InsufficientPermissions.into());
	}

	ModelConfig::set_user_favorite(&state.db, &user.id, &id, body.is_favorite).await?;

	Ok(ResponseBuilder::<()>::new(ResponseBody::Empty).build())
}
