//! Admin AI Provider management routes.
//!
//! CRUD operations for system-wide AI providers.

use crate::ai::{endpoint_options, parse_extra_headers, provider_to_config, reload_providers};
use crate::types::consts::{ADMIN_PROVIDERS_EDIT, ADMIN_PROVIDERS_VIEW};
use crate::types::{AppError, AuthUser, JobState, is_reserved_provider_name};
use crate::types::models::Model;
use crate::types::providers::{
	CreateProviderRequest, Protocol, Provider, ProviderPatch, ProviderResponse, ProviderSyncError, SyncProviderResponse, TestProviderRequest, TestProviderResponse, UpdateProviderRequest,
	google_auth_allowed, valid_paths, valid_settings,
};

use crate::utils::encryption::encrypt_api_key;
use crate::utils::outbound::validate_outbound_url;
use crate::utils::providers::sync_provider_models;
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{
	Json,
	extract::{Path, State},
	http::StatusCode,
	response::{IntoResponse, Response},
};
use omniference::types::{ProviderConfig, ProviderEndpoint};
use std::sync::Arc;
use uuid::Uuid;

/// List all system providers
pub async fn list_providers(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_VIEW).await?;

	let responses: Vec<ProviderResponse> = Provider::list_for_admin(&state.db).await?.into_iter().map(Into::into).collect();

	Ok(ResponseBuilder::new(ResponseBody::Json(responses)).build())
}

/// Get a single provider by ID
pub async fn get_provider(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_VIEW).await?;

	let provider = Provider::find_for_admin(&state.db, &id).await?.ok_or(ErrorCode::NotFound)?;
	let response: ProviderResponse = provider.into();

	Ok(ResponseBuilder::new(ResponseBody::Json(response)).build())
}

async fn validate_create_provider(req: &CreateProviderRequest, base_url: &str) -> Result<(), AppError> {
	if is_reserved_provider_name(&req.name) {
		return Err(ErrorCode::ProviderNameReserved.into());
	}
	if req.reported_cost.as_ref().is_some_and(|cost| !cost.is_valid())
		|| !valid_paths(&req.paths)
		|| req.chat_protocol.is_some_and(|protocol| !protocol.is_chat())
		|| !valid_settings(req.vendor.as_deref(), req.models.as_deref())
		|| (req.google_auth && (req.api_key.is_some() || !google_auth_allowed(base_url, &req.extra_headers)))
	{
		return Err(ErrorCode::ValidationFailed.into());
	}
	validate_outbound_url(base_url).await.map_err(|_| ErrorCode::ValidationFailed)?;
	Ok(())
}

/// Create a new system provider
pub async fn create_provider(State(state): State<Arc<JobState>>, auth: AuthUser, Json(req): Json<CreateProviderRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;
	let base_url = req.base_url.trim_end_matches('/').to_string();
	validate_create_provider(&req, &base_url).await?;

	let api_key = req.api_key.as_deref().map(encrypt_api_key).transpose().map_err(|error| {
		tracing::error!("Failed to encrypt provider credential: {error}");
		ErrorCode::InternalError
	})?;

	let mut provider = Provider::create_system(&state.db, &req, &base_url, api_key.as_deref())
		.await
		.map_err(|e| AppError::unique_or(e, ErrorCode::AlreadyExists))?;
	if req.reported_cost.is_some() {
		provider = Provider::set_reported_cost(&state.db, &provider.id, req.reported_cost.as_ref()).await?.ok_or(ErrorCode::NotFound)?;
	}

	reload_and_sync_new_provider(&state.db, &provider).await;
	let response: ProviderResponse = provider.into();

	Ok(ResponseBuilder::new(ResponseBody::Json(response)).status(StatusCode::CREATED).build())
}

async fn reload_and_sync_new_provider(db: &sqlx::PgPool, provider: &Provider) {
	reload_providers(db).await;
	if provider.is_enabled
		&& let Err(e) = sync_provider_models(db, provider).await
	{
		tracing::warn!("Failed to sync models for new provider: {e}");
	}
}

/// Update an existing provider
pub async fn update_provider(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>, Json(req): Json<UpdateProviderRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;
	if req.chat_protocol.flatten().is_some_and(|protocol| !protocol.is_chat()) {
		return Err(ErrorCode::ValidationFailed.into());
	}

	let base_url = req.base_url.as_deref().map(|url| url.trim_end_matches('/'));
	if let Some(url) = base_url {
		validate_outbound_url(url).await.map_err(|_| ErrorCode::ValidationFailed)?;
	}
	let api_key = Provider::checked_api_key(&req)?;
	let protocols = req.protocols.clone().map(Protocol::normalized);
	let patch = ProviderPatch {
		kind: req.kind.as_ref(),
		name: req.name.as_deref(),
		base_url,
		api_key: api_key.as_deref().map(Some),
		extra_headers: req.extra_headers.as_ref(),
		is_enabled: req.is_enabled,
		protocols: protocols.as_deref(),
		paths: req.paths.as_ref(),
		chat_protocol: req.chat_protocol,
		vendor: req.vendor.as_ref().map(Option::as_deref),
		models: req.models.as_ref().map(Option::as_deref),
		google_auth: req.google_auth,
	};
	let mut provider = Provider::patch_system(&state.db, &id, &patch).await?.ok_or(ErrorCode::NotFound)?;
	if let Some(reported_cost) = &req.reported_cost {
		provider = Provider::set_reported_cost(&state.db, &id, reported_cost.as_ref()).await?.ok_or(ErrorCode::NotFound)?;
	}

	provider.reload_and_sync(&state.db).await;
	let response: ProviderResponse = provider.into();

	Ok(ResponseBuilder::new(ResponseBody::Json(response)).build())
}

/// GET /api/v1/admin/exchange-rates
pub async fn list_exchange_rates(State(state): State<Arc<JobState>>, auth: AuthUser) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_VIEW).await?;
	let rates = crate::types::exchange_rates::ExchangeRate::list(&state.db).await?;
	Ok(ResponseBuilder::new(ResponseBody::Json(rates)).build())
}

/// Delete a provider
pub async fn delete_provider(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;

	if !Provider::delete_system(&state.db, &id).await? {
		return Err(ErrorCode::NotFound.into());
	}
	reload_providers(&state.db).await;

	Ok((StatusCode::NO_CONTENT, "").into_response())
}

/// Test a provider connection (can use either an existing provider ID or inline config)
pub async fn test_provider(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_VIEW).await?;

	let provider = Provider::find_for_admin(&state.db, &id).await?.ok_or(ErrorCode::NotFound)?;
	validate_outbound_url(&provider.base_url).await.map_err(|_| ErrorCode::ValidationFailed)?;

	let result = match provider_to_config(&provider) {
		Ok(mut config) => {
			config.enabled = true;
			Provider::test_connection(config).await
		}
		Err(error) => Err(ProviderSyncError::Config(error)),
	}
	.unwrap_or_else(|message| TestProviderResponse {
		success: false,
		models_found: 0,
		message: message.to_string(),
		endpoint_checked: false,
	});

	Ok(ResponseBuilder::new(ResponseBody::Json(result)).build())
}

/// Test a provider with inline configuration (doesn't require existing provider)
pub async fn test_provider_inline(State(state): State<Arc<JobState>>, auth: AuthUser, Json(req): Json<TestProviderRequest>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;
	if !valid_paths(&req.paths)
		|| req.chat_protocol.is_some_and(|protocol| !protocol.is_chat())
		|| !valid_settings(req.vendor.as_deref(), req.models.as_deref())
		|| (req.google_auth && (req.api_key.is_some() || !google_auth_allowed(&req.base_url, &req.extra_headers)))
	{
		return Err(ErrorCode::ValidationFailed.into());
	}
	validate_outbound_url(&req.base_url).await.map_err(|_| ErrorCode::ValidationFailed)?;

	let extra_headers = parse_extra_headers(&req.extra_headers).map_err(|error| {
		tracing::error!("Failed to read provider headers: {error}");
		ErrorCode::InternalError
	})?;

	let options = match endpoint_options(req.models.as_deref(), req.google_auth) {
		Ok(options) => options,
		Err(error) => {
			let result = TestProviderResponse {
				success: false,
				models_found: 0,
				message: error.to_string(),
				endpoint_checked: false,
			};
			return Ok(ResponseBuilder::new(ResponseBody::Json(result)).build());
		}
	};
	let config = ProviderConfig {
		name: "test".to_string(),
		endpoint: ProviderEndpoint {
			kind: req.kind.to_omni_kind(),
			base_url: req.base_url,
			api_key: req.api_key,
			extra_headers,
			timeout: None,
			reported_cost: None,
			protocols: req.protocols.iter().map(|protocol| protocol.to_omni()).collect(),
			paths: req.paths,
			chat_protocol: req.chat_protocol.map(Protocol::to_omni),
			options,
		},
		enabled: true,
		catalog_provider_slug: req.vendor.or_else(|| req.kind.catalog_slug()),
		profile: None,
		resolved_profile: None,
	};

	let result = Provider::test_connection(config).await.unwrap_or_else(|message| TestProviderResponse {
		success: false,
		models_found: 0,
		message: message.to_string(),
		endpoint_checked: false,
	});

	Ok(ResponseBuilder::new(ResponseBody::Json(result)).build())
}

/// Sync models from a provider
pub async fn sync_provider(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_EDIT).await?;

	let provider = Provider::find_for_admin(&state.db, &id).await?.ok_or(ErrorCode::NotFound)?;
	validate_outbound_url(&provider.base_url).await.map_err(|_| ErrorCode::ValidationFailed)?;

	let response = sync_provider_models(&state.db, &provider).await.unwrap_or_else(|message| SyncProviderResponse {
		success: false,
		models_added: 0,
		models_updated: 0,
		models_removed: 0,
		message: message.to_string(),
	});

	Ok(ResponseBuilder::new(ResponseBody::Json(response)).build())
}

/// List models for a provider
pub async fn list_models(State(state): State<Arc<JobState>>, auth: AuthUser, Path(id): Path<Uuid>) -> Result<Response, AppError> {
	auth.require(&state.db, ADMIN_PROVIDERS_VIEW).await?;

	let models = Model::list_by_provider_for_admin(&state.db, &id).await?;

	Ok(ResponseBuilder::new(ResponseBody::Json(models)).build())
}
