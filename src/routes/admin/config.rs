//! Global configuration admin routes.
//!
//! Admin endpoints for managing instance-wide settings like default theme.

use crate::config::Config;
use crate::types::config_file::{CheckConfigFileRequest, ConfigFileEntries, ConfigFileExport, ConfigFileExportQuery, ConfigFileResponse, ConfigFileStatus};
use crate::types::consts::{ADMIN_CONFIG_EDIT, ADMIN_CONFIG_VIEW};
use crate::types::permissions::FULL_ADMIN;
use crate::utils::response::ErrorCode;
use crate::types::{
	AppError, AuthUser, GlobalConfigResponse, ImagesPageAccess, InteractiveUiSettings, JobState, MAX_INSTANCE_NAME_CHARS, ReplaceAssignmentsRequest, UpdateGlobalConfigRequest, is_safe_stored_image, json_ok,
	normalize_starters,
};
use axum::{
	Json,
	extract::{Query, State},
	response::Response,
};
use std::sync::Arc;

/// GET /api/v1/config
///
/// Get global configuration (requires an authenticated session).
pub async fn get_global_config(_: AuthUser) -> Result<Response, AppError> {
	let config = Config::get();
	json_ok(GlobalConfigResponse {
		default_theme: config.default_theme(),
		provider_routing: config.provider_routing(),
		default_model_id: config.default_model_id(),
	})
}

/// PATCH /api/v1/admin/config
///
/// Update global configuration (admin only).
pub async fn update_global_config(State(state): State<Arc<JobState>>, auth: AuthUser, Json(mut req): Json<UpdateGlobalConfigRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_CONFIG_EDIT).await?;
	let instance = req.instance.as_ref();
	if instance.and_then(|i| i.name.as_ref()).and_then(Option::as_deref).is_some_and(|name| name.trim().chars().count() > MAX_INSTANCE_NAME_CHARS) {
		return Err(ErrorCode::BadRequest.into());
	}
	if let Some(Some(icon_id)) = instance.and_then(|i| i.icon_id)
		&& !is_safe_stored_image(&state.db, icon_id).await.map_err(|e| {
			tracing::error!(image_id = %icon_id, error = %e, "failed to read instance icon");
			ErrorCode::InternalError
		})? {
		return Err(ErrorCode::BadRequest.into());
	}

	if req.subagents.is_some_and(|subagents| !subagents.is_valid()) {
		return Err(ErrorCode::ValidationFailed.into());
	}
	if req.temporary_chats.is_some_and(|temporary| !temporary.is_valid()) {
		return Err(ErrorCode::ValidationFailed.into());
	}
	if req.storage.is_some_and(|storage| storage.quota_mb == Some(0)) {
		return Err(ErrorCode::ValidationFailed.into());
	}

	if let Some(routing) = &req.provider_routing {
		req.provider_routing = Some(routing.normalized().ok_or(ErrorCode::ValidationFailed)?);
	}
	if let Some(Some(starters)) = &req.default_starters {
		req.default_starters = Some(Some(normalize_starters(starters).ok_or(ErrorCode::ValidationFailed)?));
	}

	Config::get().apply_update(&state.db, &auth.id, &req).await?;

	let config = Config::get();
	json_ok(GlobalConfigResponse {
		default_theme: config.default_theme(),
		provider_routing: config.provider_routing(),
		default_model_id: config.default_model_id(),
	})
}

/// GET /api/v1/admin/config/file
///
/// Lists the settings the configuration file sets, which cannot be changed here.
pub async fn get_config_file(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require_any(&state.db, &[ADMIN_CONFIG_VIEW, ADMIN_CONFIG_EDIT]).await?;
	json_ok(ConfigFileResponse {
		settings: ConfigFileEntries::settings(&state.db).await?,
	})
}

/// GET /api/v1/admin/config/file/status
///
/// Shows which configuration file the server uses, what it sets and what is wrong with it.
pub async fn get_config_file_status(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require_any(&state.db, &[ADMIN_CONFIG_VIEW, ADMIN_CONFIG_EDIT]).await?;
	json_ok(ConfigFileStatus::load(&state.db, state.config_file.as_ref()).await?)
}

/// POST /api/v1/admin/config/file/check
///
/// Lists what is wrong with a configuration file before the server uses it. Nothing is stored.
pub async fn check_config_file(State(state): State<Arc<JobState>>, auth: AuthUser, Json(req): Json<CheckConfigFileRequest>) -> Result<Response, AppError> {
	auth.require_any(&state.db, &[ADMIN_CONFIG_VIEW, ADMIN_CONFIG_EDIT]).await?;
	let result = tokio::task::spawn_blocking(move || req.check()).await.map_err(|error| {
		tracing::error!(%error, "failed to check a configuration file");
		ErrorCode::InternalError
	})?;
	json_ok(result.ok_or(ErrorCode::ValidationFailed)?)
}

/// GET /api/v1/admin/config/file/export
///
/// Describes the settings of the installation as a configuration file without secrets. It contains settings of every
/// area, so only full administrators may have it.
pub async fn export_config_file(State(state): State<Arc<JobState>>, auth: AuthUser, Query(query): Query<ConfigFileExportQuery>) -> Result<Response, AppError> {
	auth.require(&state.db, FULL_ADMIN).await?;
	json_ok(ConfigFileExport::create(&state.db, &query).await?)
}

/// GET /api/v1/admin/config/interactive-ui/assignments
///
/// Lists the providers and models enabled for native interactive UI answers.
pub async fn get_interactive_ui_assignments(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require_any(&state.db, &[ADMIN_CONFIG_VIEW, ADMIN_CONFIG_EDIT]).await?;
	let settings = Config::get().interactive_ui();
	json_ok(Config::interactive_ui_assignments(&state.db, &settings).await?)
}

/// PUT /api/v1/admin/config/interactive-ui/assignments
///
/// Replaces the providers and models enabled for native interactive UI answers.
pub async fn replace_interactive_ui_assignments(
	State(state): State<Arc<JobState>>,
	auth: AuthUser,
	Json(req): Json<ReplaceAssignmentsRequest>,
) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_CONFIG_EDIT).await?;
	if !req.is_valid_for(&InteractiveUiSettings::ASSIGNMENT_KINDS) {
		return Err(ErrorCode::ValidationFailed.into());
	}
	let settings = Config::replace_interactive_ui_assignments(&state.db, &auth.id, &req).await?;
	json_ok(Config::interactive_ui_assignments(&state.db, &settings).await?)
}

/// GET /api/v1/admin/config/images/assignments
///
/// Lists who may use the Images page.
pub async fn get_image_assignments(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require_any(&state.db, &[ADMIN_CONFIG_VIEW, ADMIN_CONFIG_EDIT]).await?;
	json_ok(Config::get().image_access().assignments(&state.db).await?)
}

/// PUT /api/v1/admin/config/images/assignments
///
/// Replaces who may use the Images page.
pub async fn replace_image_assignments(State(state): State<Arc<JobState>>, auth: AuthUser, Json(req): Json<ReplaceAssignmentsRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_CONFIG_EDIT).await?;
	if !req.is_valid_for(&ImagesPageAccess::ASSIGNMENT_KINDS) {
		return Err(ErrorCode::ValidationFailed.into());
	}
	let access = ImagesPageAccess::from(&req);
	Config::get().replace_image_access(&state.db, &auth.id, &access).await?;
	json_ok(access.assignments(&state.db).await?)
}
