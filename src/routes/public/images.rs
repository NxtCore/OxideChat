//! The Images page: models, runs and the versions of a result.

use crate::types::{AppError, AuthUser, ImageAccess, ImageModel, ImageModelParams, ImageRun, JobState, Page, PageQuery, SaveSvgRequest, StartImageRunRequest, json_ok};
use crate::utils::response::{ResponseBody, ResponseBuilder};
use axum::Json;
use axum::extract::{Path, Query, State};
use axum::response::Response;
use std::sync::Arc;
use uuid::Uuid;

/// GET /api/v1/image-models
///
/// The image models the user may use and what each can do; always complete, so there is never a second page.
pub async fn list_models(State(state): State<Arc<JobState>>, user: AuthUser, Query(params): Query<ImageModelParams>) -> Result<Response, AppError> {
	ImageAccess::require(&state.db, &user).await?;
	json_ok(Page {
		has_more: false,
		items: ImageModel::search(&state.db, &user.id, &params).await?,
	})
}

/// GET /api/v1/image-runs
///
/// The user's runs that made new images, newest first.
pub async fn list_runs(State(state): State<Arc<JobState>>, user: AuthUser, Query(page): Query<PageQuery>) -> Result<Response, AppError> {
	ImageAccess::require(&state.db, &user).await?;
	json_ok(ImageRun::list(&state.db, &user.id, &page).await?)
}

/// POST /api/v1/image-runs
///
/// Starts a run in the background and returns it as `running`.
pub async fn start_run(State(state): State<Arc<JobState>>, user: AuthUser, Json(request): Json<StartImageRunRequest>) -> Result<Response, AppError> {
	ImageAccess::require(&state.db, &user).await?;
	json_ok(ImageRun::start(&state, &user.id, request).await?)
}

/// GET /api/v1/image-runs/:id
pub async fn get_run(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	ImageAccess::require(&state.db, &user).await?;
	json_ok(ImageRun::find(&state.db, &user.id, &id).await?)
}

/// DELETE /api/v1/image-runs/:id
///
/// Deletes a run with all results and their versions.
pub async fn delete_run(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	ImageAccess::require(&state.db, &user).await?;
	ImageRun::delete(&state.db, &user.id, &id).await?;
	Ok(ResponseBuilder::<()>::new(ResponseBody::Empty).build())
}

/// GET /api/v1/image-versions/:id
///
/// The original of a result and every change made to it, oldest first.
pub async fn list_versions(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	ImageAccess::require(&state.db, &user).await?;
	json_ok(ImageRun::versions(&state.db, &user.id, &id).await?)
}

/// POST /api/v1/image-versions/:id
///
/// Saves an SVG edited in the browser as a new version of a result.
pub async fn save_svg(State(state): State<Arc<JobState>>, user: AuthUser, Path(id): Path<Uuid>, Json(request): Json<SaveSvgRequest>) -> Result<Response, AppError> {
	ImageAccess::require(&state.db, &user).await?;
	json_ok(ImageRun::save_svg(&state.db, &user.id, &id, &request.svg).await?)
}
