use crate::utils::encryption::EncryptionError;
use crate::utils::outbound::OutboundError;
use omniference::adapters::AdapterError;
use omniference::service::{DiscoveryError, ProviderRegistrationError};

/// Why a provider's models, catalog or endpoint options could not be synced or tested; `to_string()` is the message shown to admins and logged.
#[derive(Debug, thiserror::Error)]
pub enum ProviderSyncError {
	#[error("Provider URL is not allowed: {0}")]
	OutboundUrl(#[from] OutboundError),
	#[error("Failed to decrypt provider credential: {0}")]
	Credential(EncryptionError),
	#[error("Failed to decrypt provider headers: {0}")]
	Headers(EncryptionError),
	#[error("{0}")]
	Config(super::ProviderConfigError),
	#[error("AI engine not initialized")]
	EngineMissing,
	#[error("Connection failed: {0}")]
	Connection(ProviderRegistrationError),
	#[error("Discovery failed: {0}")]
	Discovery(DiscoveryError),
	#[error("Discovery failed: {0}")]
	DiscoveryFailed(String),
	#[error("Failed to serialize {field} for model {model}: {source}")]
	Serialize {
		field: &'static str,
		model: String,
		source: serde_json::Error,
	},
	#[error("Failed to sync provider models: {0}")]
	SyncModels(sqlx::Error),
	#[error("Public catalog fetch failed: {0}")]
	PublicFetch(AdapterError),
	#[error("User catalog fetch failed: {0}")]
	UserFetch(AdapterError),
	#[error("Catalog upsert failed: {0}")]
	CatalogUpsert(sqlx::Error),
	#[error("Catalog availability update failed: {0}")]
	CatalogAvailability(sqlx::Error),
	#[error("Catalog prune failed: {0}")]
	CatalogPrune(sqlx::Error),
	#[error("Catalog relink failed: {0}")]
	CatalogRelink(sqlx::Error),
	#[error("Failed to resolve catalog model: {0}")]
	CatalogResolve(sqlx::Error),
	#[error("Failed to load provider: {0}")]
	ProviderLoad(sqlx::Error),
	#[error("Provider not found")]
	ProviderMissing,
	#[error("Invalid gateway model id: {0}")]
	InvalidModelId(String),
	#[error("Endpoint fetch failed: {0}")]
	EndpointFetch(AdapterError),
	#[error("Failed to store provider options: {0}")]
	ProviderOptions(sqlx::Error),
	#[error("Cortecs catalog fetch failed: {0}")]
	CortecsFetch(AdapterError),
	#[error("Exchange rate lookup failed: {0}")]
	ExchangeRates(sqlx::Error),
}
