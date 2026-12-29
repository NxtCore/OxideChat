//! AI Engine module for `OxideChat`.
//!
//! Manages the shared `OmniferenceEngine` instance and provides utilities
//! for AI provider operations through the SDK.
//!
//! Note: The embedded HTTP API (`/ai/*`) requires omniference to be on the same
//! axum version. Currently, we use the SDK approach only for internal operations.

use arc_swap::ArcSwap;
use omniference::{
	EndpointOptions, OmniferenceEngine,
	catalog::Catalog,
	google_auth::GoogleAuth,
	types::{AwsCredentials, ProviderConfig, ProviderEndpoint},
};
use sqlx::PgPool;
use std::{collections::BTreeMap, sync::Arc};

use crate::types::models::ModelPricing;
use crate::types::providers::{FixedModel, Provider, ProviderConfigError, ProviderKind};
use crate::types::{GatewayFallbackMiddleware, GuardMiddleware, JobState, ProviderRoutingMiddleware, StoredResponsesMiddleware};
use crate::utils::encryption::decrypt_api_key;
use crate::utils::omniference_cost::OxideCostQueue;

/// Someone kill me for this name please
pub static OF_ENGINE: std::sync::OnceLock<ArcSwap<OmniferenceEngine>> = std::sync::OnceLock::new();
static OF_COST_QUEUE: std::sync::OnceLock<Arc<OxideCostQueue>> = std::sync::OnceLock::new();
static OF_PROVIDER_ROUTING: std::sync::OnceLock<Arc<ProviderRoutingMiddleware>> = std::sync::OnceLock::new();
static OF_GUARD: std::sync::OnceLock<Arc<GuardMiddleware>> = std::sync::OnceLock::new();
static OF_STORED: std::sync::OnceLock<Arc<StoredResponsesMiddleware>> = std::sync::OnceLock::new();
static OF_FALLBACK: std::sync::OnceLock<Arc<GatewayFallbackMiddleware>> = std::sync::OnceLock::new();
static BUILT_IN_CATALOG: std::sync::OnceLock<Arc<Catalog>> = std::sync::OnceLock::new();
static GOOGLE_AUTH: std::sync::OnceLock<GoogleAuth> = std::sync::OnceLock::new();

/// The server's Google Application Default Credentials, loaded once and shared by every provider that uses them, so
/// they share one token cache and refresh task. A failed load is retried on the next call.
fn google_auth() -> Result<GoogleAuth, ProviderConfigError> {
	if let Some(auth) = GOOGLE_AUTH.get() {
		return Ok(auth.clone());
	}
	let auth = GoogleAuth::application_default().map_err(|error| ProviderConfigError::GoogleAuth(error.to_string()))?;
	Ok(GOOGLE_AUTH.get_or_init(|| auth).clone())
}

/// The endpoint options of a provider: its fixed model list, the server's Google credentials when `google_auth` is set and its AWS credentials.
///
/// # Errors
/// Returns `ProviderConfigError::GoogleAuth` when the Google credentials cannot be loaded.
pub fn endpoint_options(models: Option<&[FixedModel]>, google_auth: bool, aws: Option<AwsCredentials>) -> Result<EndpointOptions, ProviderConfigError> {
	let mut options = EndpointOptions::default();
	options.models = models.map(|models| models.iter().map(FixedModel::to_omni).collect());
	options.aws = aws;
	if google_auth {
		options.google_auth = Some(self::google_auth()?);
	}
	Ok(options)
}

/// Initialize the AI engine with providers from the database
pub async fn init(state: &Arc<JobState>) {
	let pool = &state.db;
	let cost_sink = Arc::clone(OF_COST_QUEUE.get_or_init(|| OxideCostQueue::spawn(Arc::clone(state))));
	let routing = Arc::clone(OF_PROVIDER_ROUTING.get_or_init(|| Arc::new(ProviderRoutingMiddleware::new(Arc::clone(state)))));
	let guard = Arc::clone(OF_GUARD.get_or_init(|| Arc::new(GuardMiddleware::new(Arc::clone(state)))));
	let fallback = Arc::clone(OF_FALLBACK.get_or_init(|| Arc::new(GatewayFallbackMiddleware::new(Arc::clone(state)))));
	let stored = Arc::clone(OF_STORED.get_or_init(|| Arc::new(StoredResponsesMiddleware::new(Arc::clone(state)))));
	let (engine, provider_count) = build_engine(pool, cost_sink, (guard, fallback), (routing, stored)).await;

	let _ = OF_ENGINE.set(ArcSwap::from_pointee(engine));
	println!("[AI] Engine initialized with {} system providers", provider_count);
}

/// The Omniference reported-cost config for a provider; warns when its currency has no rate yet.
fn reported_cost_config(provider: &Provider, usd_per_unit: &std::collections::HashMap<String, rust_decimal::Decimal>) -> Option<omniference::reported_cost::ReportedCost> {
	let config = provider.reported_cost.as_ref()?.0.to_omniference(usd_per_unit);
	if config.is_none() {
		tracing::warn!(provider_id=%provider.id, "no exchange rate for the provider's reported cost currency; using token prices");
	}
	config
}

/// Builds an engine with every enabled system provider registered and returns it with the provider count.
async fn build_engine(
	pool: &PgPool,
	cost_sink: Arc<OxideCostQueue>,
	(guard, fallback): (Arc<GuardMiddleware>, Arc<GatewayFallbackMiddleware>),
	(routing, stored): (Arc<ProviderRoutingMiddleware>, Arc<StoredResponsesMiddleware>),
) -> (OmniferenceEngine, usize) {
	let mut engine = OmniferenceEngine::with_cost_sink(cost_sink);
	// The guard runs first, so a blocked prompt never reaches routing or a provider; fallback then tries a gateway
	// model's targets, each through routing.
	engine.service().add_middleware(guard);
	engine.service().add_middleware(fallback);
	engine.service().add_middleware(routing);
	engine.service().add_middleware(stored);
	let providers = Provider::list_enabled_system(pool).await.unwrap_or_default();
	let usd_per_unit = crate::types::exchange_rates::ExchangeRate::usd_per_unit_map(pool).await.unwrap_or_default();

	for provider in &providers {
		let config = match provider_to_config(provider) {
			Ok(mut config) => {
				config.endpoint.reported_cost = reported_cost_config(provider, &usd_per_unit);
				config
			}
			Err(error) => {
				tracing::error!(provider_id=%provider.id, "Failed to configure provider: {error}");
				continue;
			}
		};

		if let Err(e) = engine.register_provider(config).await {
			eprintln!("[AI] Failed to register provider '{}': {}", provider.name, e);
		} else {
			println!("[AI] Registered provider '{}'", provider.name);
		}
	}

	load_pricing_overrides(pool, &engine).await;
	(engine, providers.len())
}

/// Loads every manual model price into the engine's catalog, so Omniference prices requests with it. Prices resolve
/// against the configs this engine registered, with the vendor it resolved from each host, since the global engine is
/// still the previous one.
async fn load_pricing_overrides(pool: &PgPool, engine: &OmniferenceEngine) {
	let catalog = engine.service().catalog();
	match ModelPricing::engine_overrides(pool, &catalog, &registered_in(engine).await).await {
		Ok(overrides) => catalog.replace_pricing_overrides(overrides).await,
		Err(error) => tracing::error!("Failed to load manual model prices: {error}"),
	}
}

async fn registered_in(engine: &OmniferenceEngine) -> std::collections::HashMap<String, ProviderConfig> {
	engine.service().provider_manager().read().await.list_providers().into_iter().map(|provider| (provider.name.clone(), provider.clone())).collect()
}

/// The running engine's model catalog, or the built-in models.dev snapshot before the engine starts.
#[must_use]
pub fn catalog() -> Arc<Catalog> {
	match OF_ENGINE.get() {
		Some(engine) => engine.load().service().catalog(),
		None => Arc::clone(BUILT_IN_CATALOG.get_or_init(|| Arc::new(Catalog::from_env().unwrap_or_default()))),
	}
}

/// The vendor Omniference prices a provider by: `vendor`, else its kind's, else the vendor profile its host names.
#[must_use]
pub fn priced_vendor(kind: &ProviderKind, base_url: &str, vendor: Option<&str>) -> Option<String> {
	let mut provider = catalog_provider("", kind);
	provider.endpoint.base_url = base_url.to_string();
	provider.catalog_provider_slug = vendor.map(str::to_string).or_else(|| kind.catalog_slug());
	let provider = omniference::catalog::providers::resolve_provider(provider).ok()?;
	omniference::catalog::modelsdev::provider_slug(&provider.endpoint.kind, provider.vendor_slug())
}

/// A provider config with only what catalog lookups read: the provider's name and kind.
#[must_use]
pub fn catalog_provider(name: &str, kind: &ProviderKind) -> ProviderConfig {
	ProviderConfig {
		name: name.to_string(),
		endpoint: ProviderEndpoint {
			kind: kind.to_omni_kind(),
			base_url: String::new(),
			api_key: None,
			extra_headers: BTreeMap::new(),
			timeout: None,
			reported_cost: None,
			protocols: Vec::new(),
			paths: Default::default(),
			chat_protocol: None,
			options: EndpointOptions::default(),
		},
		enabled: true,
		catalog_provider_slug: kind.catalog_slug(),
		profile: None,
		resolved_profile: None,
	}
}

/// The config the running engine registered under `name`, with the vendor it resolved, for catalog lookups.
pub async fn registered_provider(name: &str) -> Option<ProviderConfig> {
	let engine = OF_ENGINE.get()?.load_full();
	let manager = engine.service().provider_manager().read().await;
	manager.get_provider(name).cloned()
}

/// The model of the first of `models`, each a provider and its model, whose provider serves `protocol`, else the first,
/// whose refusal then says why.
pub async fn first_serving(models: Vec<(String, String)>, protocol: omniference::types::Protocol) -> Option<String> {
	for (provider, model) in &models {
		if registered_provider(provider).await.is_some_and(|provider| provider.route(protocol).is_some()) {
			return Some(model.clone());
		}
	}
	models.into_iter().next().map(|(_, model)| model)
}

/// The request target the running engine resolves `model_key` (`provider/model`) to; a fixed model listed under an
/// alias is sent as its upstream ID.
pub async fn resolve_model(model_key: &str) -> Option<omniference::types::ModelRef> {
	let engine = OF_ENGINE.get()?.load_full();
	let manager = engine.service().provider_manager().read().await;
	manager.resolve_model(model_key).map(|(_, model)| model)
}

/// Looks up the provider's model by its bare or qualified ID.
pub async fn discovered_model(engine: &OmniferenceEngine, provider: &str, model_id: &str) -> Option<omniference::types::DiscoveredModel> {
	engine.get_model(&qualified_model_id(provider, model_id)).await
}

/// The model the provider named in discovery as the one behind `model_id`, such as the one a Cortecs alias resolves to.
pub async fn source_model(provider: &str, model_id: &str) -> Option<String> {
	let engine = OF_ENGINE.get()?.load_full();
	discovered_model(&engine, provider, model_id).await?.source_model
}

/// The ID the engine lists the provider's model under (`provider/model`), from its bare or qualified ID.
#[must_use]
pub fn qualified_model_id(provider: &str, model_id: &str) -> String {
	let prefix = format!("{}/", provider.to_lowercase());
	let bare = model_id.strip_prefix(&prefix).unwrap_or(model_id);
	format!("{prefix}{bare}")
}

/// Whether the running engine resolves `model_id` the way the gateway skins do; `true` before the engine starts.
pub async fn knows_model(model_id: &str) -> bool {
	match OF_ENGINE.get() {
		Some(engine) => engine.load().get_model(model_id).await.is_some(),
		None => true,
	}
}

/// The global AI engine, or `None` before it starts.
#[must_use]
pub fn try_get() -> Option<Arc<OmniferenceEngine>> {
	OF_ENGINE.get().map(arc_swap::ArcSwapAny::load_full)
}

/// Get the global AI engine
#[must_use]
pub fn get() -> Arc<OmniferenceEngine> {
	OF_ENGINE.get().expect("AI engine not initialized").load_full()
}

/// The guard every request passes; image requests call it themselves. `None` before the engine starts.
pub fn guard() -> Option<Arc<GuardMiddleware>> {
	OF_GUARD.get().cloned()
}

/// Drains pending inference usage before application state is closed.
pub async fn shutdown() {
	crate::types::close_job_records().await;
	if let Some(cost_queue) = OF_COST_QUEUE.get() {
		cost_queue.shutdown().await;
	}
}

/// Rebuilds the engine from the providers in the database and swaps it in.
///
/// Call this after a provider is created, updated or deleted so the next request uses the
/// stored configuration. Discovery runs before the swap, so in-flight requests are not blocked.
pub async fn reload_providers(pool: &PgPool) {
	let (Some(cost_sink), Some(guard), Some(fallback), Some(routing), Some(stored), Some(engine_arc)) = (
		OF_COST_QUEUE.get().map(Arc::clone),
		OF_GUARD.get().map(Arc::clone),
		OF_FALLBACK.get().map(Arc::clone),
		OF_PROVIDER_ROUTING.get().map(Arc::clone),
		OF_STORED.get().map(Arc::clone),
		OF_ENGINE.get(),
	) else {
		tracing::error!("cannot reload providers before the AI engine is initialized");
		return;
	};
	let (new_engine, provider_count) = build_engine(pool, cost_sink, (guard, fallback), (routing, stored)).await;
	engine_arc.store(Arc::new(new_engine));
	load_pricing_overrides(pool, &engine_arc.load()).await;
	crate::types::gateway::cache::invalidate_models();
	println!("[AI] Reloaded {} providers", provider_count);
}

/// Convert a database provider to omniference config
///
/// # Errors
/// Returns an error when a stored secret cannot be decrypted or the Google credentials cannot be loaded.
pub fn provider_to_config(provider: &Provider) -> Result<ProviderConfig, ProviderConfigError> {
	let api_key = if provider.google_auth { None } else { provider.api_key.as_deref().map(decrypt_api_key).transpose()? };
	let extra_headers = parse_extra_headers(&provider.extra_headers.0)?;
	let mut options = endpoint_options(provider.models.as_deref().map(Vec::as_slice), provider.google_auth, provider.aws()?)?;
	options.region.clone_from(&provider.region);

	Ok(ProviderConfig {
		name: provider.name.clone(),
		endpoint: ProviderEndpoint {
			kind: provider.kind.to_omni_kind(),
			base_url: provider.base_url.clone(),
			api_key,
			extra_headers,
			timeout: None,
			reported_cost: None,
			protocols: provider.protocols.iter().map(|protocol| protocol.to_omni()).collect(),
			paths: provider.paths.0.clone(),
			chat_protocol: provider.chat_protocol.map(crate::types::providers::Protocol::to_omni),
			options,
		},
		enabled: provider.is_enabled,
		catalog_provider_slug: provider.vendor_slug(),
		profile: None,
		resolved_profile: None,
	})
}

pub fn parse_extra_headers(value: &serde_json::Value) -> Result<BTreeMap<String, String>, crate::utils::encryption::EncryptionError> {
	if let Some(obj) = value.as_object() {
		obj.iter()
			.filter_map(|(key, value)| value.as_str().map(|secret| (key, secret)))
			.map(|(key, secret)| crate::utils::encryption::decrypt_api_key(secret).map(|value| (key.clone(), value)))
			.collect()
	} else {
		Ok(BTreeMap::new())
	}
}
