//! Optimized provider utility functions

use crate::ai::OF_ENGINE;
use crate::ai::parse_extra_headers;
use crate::types::catalog::{AvailabilityState, CORTECS_GATEWAY, GatewayCatalogModel, GatewayCatalogSyncInput, GatewayProviderOptionSyncInput, cortecs_options};
use crate::types::exchange_rates::ExchangeRate;
use crate::types::models::{Model, ModelSyncInput};
use crate::types::providers::{Provider, ProviderKind, ProviderSyncError, SyncProviderResponse};
use crate::utils::encryption::decrypt_api_key;
use crate::utils::outbound::validate_admin_url;
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

/// Source-gateway tag stored on catalog rows for `OpenRouter` providers.
const OPENROUTER_GATEWAY: &str = "openrouter";

pub async fn sync_provider_models(pool: &PgPool, provider: &Provider) -> Result<SyncProviderResponse, ProviderSyncError> {
	validate_admin_url(&provider.base_url).await?;
	let mut config = crate::ai::provider_to_config(provider).map_err(ProviderSyncError::Config)?;
	config.enabled = true;

	let engine = OF_ENGINE.get().ok_or(ProviderSyncError::EngineMissing)?.load();
	let engine_service = engine.service();
	if engine_service.provider_manager().read().await.get_provider(&config.name).is_none()
		&& let Err(e) = engine_service.register_provider(config.clone()).await {
			return Err(ProviderSyncError::Connection(e));
		}

	let report = engine_service.discover_models_for_provider_report(&config.name).await.map_err(ProviderSyncError::Discovery)?;
	if let Some(failure) = report.failures.into_iter().next() {
		return Err(ProviderSyncError::DiscoveryFailed(failure.message));
	}

	let discovered: Vec<_> = report.models.into_iter().filter(|m| m.provider_name == provider.name).collect();

	let mut sync_models = Vec::with_capacity(discovered.len());
	for model in discovered {
		let capabilities_json = serde_json::to_value(&model.capabilities).map_err(|source| ProviderSyncError::Serialize { field: "capabilities", model: model.id.clone(), source })?;
		let input_modalities_json =
			serde_json::to_value(&model.input_modalities).map_err(|source| ProviderSyncError::Serialize { field: "input_modalities", model: model.id.clone(), source })?;
		let output_modalities_json =
			serde_json::to_value(&model.output_modalities).map_err(|source| ProviderSyncError::Serialize { field: "output_modalities", model: model.id.clone(), source })?;
		let image_support_json = model
			.image
			.as_ref()
			.map(serde_json::to_value)
			.transpose()
			.map_err(|source| ProviderSyncError::Serialize { field: "image", model: model.id.clone(), source })?;

		sync_models.push(ModelSyncInput {
			provider_id: provider.id,
			model_id: model.id,
			display_name: model.name,
			capabilities: capabilities_json,
			input_modalities: input_modalities_json,
			output_modalities: output_modalities_json,
			context_length: model.context_length.map(|c| c as i32),
			max_tokens: model.max_tokens.map(|c| c as i32),
			image_support: image_support_json,
		});
	}

	let summary = Model::sync_provider_models(pool, &provider.id, &sync_models)
		.await
		.map_err(ProviderSyncError::SyncModels)?;

	refresh_config_file(pool, provider).await;
	push_prices(pool, provider).await;
	sync_catalog(pool, provider).await;
	sync_upstream(pool, provider).await;

	Ok(SyncProviderResponse {
		success: true,
		models_added: summary.added,
		models_updated: summary.updated,
		models_removed: summary.removed,
		message: format!("Synced {} models", sync_models.len()),
	})
}

/// Lets settings of the configuration file use the models the sync added.
async fn refresh_config_file(pool: &PgPool, provider: &Provider) {
	let refreshed = match crate::types::config_file::refresh_references(pool).await {
		Ok(true) => crate::config::Config::get().reload(pool).await,
		Ok(false) => Ok(()),
		Err(error) => Err(error),
	};
	if let Err(error) = refreshed {
		tracing::warn!(provider_id = %provider.id, %error, "failed to look up the models the configuration file names");
	}
}

/// Syncs the gateway catalog of a routing provider; failures are logged, the runnable model sync already succeeded.
/// Sends the provider's manual prices to the engine again, since the sync may have enabled, disabled or renamed models.
async fn push_prices(pool: &PgPool, provider: &Provider) {
	if let Err(error) = crate::types::models::ModelPricing::push_provider(pool, &provider.name).await {
		tracing::warn!(provider_id = %provider.id, "Failed to push model prices after a sync: {error}");
	}
}

async fn sync_catalog(pool: &PgPool, provider: &Provider) {
	let catalog = match provider.kind {
		ProviderKind::Openrouter => sync_gateway_catalog(pool, provider).await,
		ProviderKind::Cortecs => sync_cortecs_catalog(pool, provider).await,
		_ => Ok(()),
	};
	if let Err(e) = catalog {
		tracing::warn!(provider_id = %provider.id, error = %e, "gateway catalog sync failed");
	}
}

/// Refreshes the upstream providers a routing provider can send requests to; failures keep the previous snapshot.
async fn sync_upstream(pool: &PgPool, provider: &Provider) {
	if provider.kind.routes_upstream()
		&& let Err(error) = crate::types::sync_upstream_providers(pool, provider).await
	{
		tracing::warn!(provider_id = %provider.id, %error, "upstream provider sync after model sync failed");
	}
}

/// Sync the `OpenRouter` gateway catalog: upsert the public catalog, flag models the configured
/// key cannot run as `USER_UNAVAILABLE`, prune rows absent from the public catalog, and relink
/// `local_model_id` to runnable `models`.
pub async fn sync_gateway_catalog(pool: &PgPool, provider: &Provider) -> Result<(), ProviderSyncError> {
	validate_admin_url(&provider.base_url).await?;
	let api_key = provider
		.api_key
		.as_deref()
		.map(decrypt_api_key)
		.transpose()
		.map_err(ProviderSyncError::Credential)?;
	let extra_headers = parse_extra_headers(&provider.extra_headers.0).map_err(ProviderSyncError::Headers)?;
	let base_url = provider.base_url.as_str();

	let public = omniference::catalog::fetch_public_models(base_url, api_key.as_deref(), &extra_headers, None)
		.await
		.map_err(ProviderSyncError::PublicFetch)?;
	let user = omniference::catalog::fetch_user_models(base_url, api_key.as_deref(), &extra_headers, None)
		.await
		.map_err(ProviderSyncError::UserFetch)?;

	// Never wipe the catalog on an empty/failed public response.
	if public.is_empty() {
		return Ok(());
	}

	let inputs: Vec<GatewayCatalogSyncInput> = public
		.iter()
		.map(|model| GatewayCatalogSyncInput {
			gateway_model_id: model.id.clone(),
			display_name: if model.name.is_empty() { model.id.clone() } else { model.name.clone() },
			raw: serde_json::to_value(model).unwrap_or(Value::Null),
		})
		.collect();
	let public_ids: Vec<String> = public.iter().map(|model| model.id.clone()).collect();
	let user_ids: Vec<String> = user.iter().map(|model| model.id.clone()).collect();

	GatewayCatalogModel::upsert_public_catalog(pool, &provider.id, OPENROUTER_GATEWAY, &inputs)
		.await
		.map_err(ProviderSyncError::CatalogUpsert)?;
	GatewayCatalogModel::mark_availability(pool, &provider.id, OPENROUTER_GATEWAY, &user_ids)
		.await
		.map_err(ProviderSyncError::CatalogAvailability)?;
	GatewayCatalogModel::delete_absent(pool, &provider.id, OPENROUTER_GATEWAY, &public_ids)
		.await
		.map_err(ProviderSyncError::CatalogPrune)?;
	GatewayCatalogModel::refresh_local_model_ids(pool, &provider.id, OPENROUTER_GATEWAY, &provider.name)
		.await
		.map_err(ProviderSyncError::CatalogRelink)?;

	Ok(())
}

/// Lazily fetch and store provider endpoint options for a runnable model. Skips models whose
/// parent catalog row is `USER_UNAVAILABLE` (no point fetching endpoints for a disabled model)
/// and models with no linked catalog row.
pub async fn sync_endpoint_options(pool: &PgPool, model_id: &Uuid) -> Result<(), ProviderSyncError> {
	let Some(target) = GatewayCatalogModel::find_catalog_for_model(pool, model_id)
		.await
		.map_err(ProviderSyncError::CatalogResolve)?
	else {
		return Ok(());
	};

	if target.availability_state == AvailabilityState::UserUnavailable {
		return Ok(());
	}

	let provider = Provider::find_for_admin(pool, &target.provider_id)
		.await
		.map_err(ProviderSyncError::ProviderLoad)?
		.ok_or(ProviderSyncError::ProviderMissing)?;

	if provider.kind == ProviderKind::Cortecs {
		return sync_cortecs_catalog(pool, &provider).await;
	}
	validate_admin_url(&provider.base_url).await?;

	let api_key = provider
		.api_key
		.as_deref()
		.map(decrypt_api_key)
		.transpose()
		.map_err(ProviderSyncError::Credential)?;
	let extra_headers = parse_extra_headers(&provider.extra_headers.0).map_err(ProviderSyncError::Headers)?;

	let (author, slug) = target
		.gateway_model_id
		.split_once('/')
		.ok_or_else(|| ProviderSyncError::InvalidModelId(target.gateway_model_id.clone()))?;

	let endpoints = omniference::catalog::fetch_model_endpoints(&provider.base_url, author, slug, api_key.as_deref(), &extra_headers, None)
		.await
		.map_err(ProviderSyncError::EndpointFetch)?;

	let items: Vec<GatewayProviderOptionSyncInput> = endpoints
		.endpoints
		.iter()
		.map(|endpoint| {
			let pricing = endpoint.pricing.as_ref().and_then(omniference::catalog::pricing_from_catalog);
			let latency_median = endpoint
				.latency_last_30m
				.as_ref()
				.and_then(|p| p.p50.or_else(|| p.p75.or_else(|| p.p90.or(p.p99))));
			let throughput_median = endpoint
				.throughput_last_30m
				.as_ref()
				.and_then(|p| p.p50.or_else(|| p.p75.or_else(|| p.p90.or(p.p99))));
			GatewayProviderOptionSyncInput {
				provider_slug: endpoint.tag.clone(),
				provider_name: endpoint.provider_name.clone(),
				endpoint_name: endpoint.name.clone(),
				status: endpoint.status,
				quantization: endpoint.quantization.clone(),
				context_length: endpoint.context_length.map(|c| c as i32),
				max_completion_tokens: endpoint.max_completion_tokens.map(|c| c as i32),
				latency: latency_median,
				throughput: throughput_median,
				uptime: endpoint.uptime_last_30m,
				price_input: pricing.as_ref().map(|p| p.input),
				price_output: pricing.as_ref().map(|p| p.output),
				raw: serde_json::to_value(endpoint).unwrap_or(Value::Null),
			}
		})
		.collect();

	GatewayCatalogModel::upsert_provider_options(pool, &target.catalog_id, &items)
		.await
		.map_err(ProviderSyncError::ProviderOptions)?;

	Ok(())
}

/// Sync the Cortecs catalog: one `/v1/models?extended=true` call lists every model the key can run with its
/// upstream providers, so the catalog rows and every model's provider options are written together.
pub async fn sync_cortecs_catalog(pool: &PgPool, provider: &Provider) -> Result<(), ProviderSyncError> {
	validate_admin_url(&provider.base_url).await?;
	let api_key = provider
		.api_key
		.as_deref()
		.map(decrypt_api_key)
		.transpose()
		.map_err(ProviderSyncError::Credential)?;
	let extra_headers = parse_extra_headers(&provider.extra_headers.0).map_err(ProviderSyncError::Headers)?;

	let models = omniference::catalog::fetch_cortecs_models(&provider.base_url, api_key.as_deref(), &extra_headers, None)
		.await
		.map_err(ProviderSyncError::CortecsFetch)?;
	if models.is_empty() {
		return Ok(());
	}

	let inputs: Vec<GatewayCatalogSyncInput> = models
		.iter()
		.map(|model| GatewayCatalogSyncInput {
			gateway_model_id: model.id.clone(),
			display_name: model.id.clone(),
			raw: serde_json::to_value(model).unwrap_or(Value::Null),
		})
		.collect();
	let ids: Vec<String> = models.iter().map(|model| model.id.clone()).collect();
	let usd_per_unit = ExchangeRate::usd_per_unit_map(pool).await.map_err(ProviderSyncError::ExchangeRates)?;
	let options: Vec<(&str, GatewayProviderOptionSyncInput)> = models
		.iter()
		.flat_map(|model| cortecs_options(model, &usd_per_unit).into_iter().map(|option| (model.id.as_str(), option)))
		.collect();

	GatewayCatalogModel::upsert_public_catalog(pool, &provider.id, CORTECS_GATEWAY, &inputs)
		.await
		.map_err(ProviderSyncError::CatalogUpsert)?;
	GatewayCatalogModel::mark_availability(pool, &provider.id, CORTECS_GATEWAY, &ids)
		.await
		.map_err(ProviderSyncError::CatalogAvailability)?;
	GatewayCatalogModel::delete_absent(pool, &provider.id, CORTECS_GATEWAY, &ids)
		.await
		.map_err(ProviderSyncError::CatalogPrune)?;
	GatewayCatalogModel::refresh_local_model_ids(pool, &provider.id, CORTECS_GATEWAY, &provider.name)
		.await
		.map_err(ProviderSyncError::CatalogRelink)?;
	GatewayCatalogModel::replace_gateway_provider_options(pool, &provider.id, CORTECS_GATEWAY, &options)
		.await
		.map_err(ProviderSyncError::ProviderOptions)
}
