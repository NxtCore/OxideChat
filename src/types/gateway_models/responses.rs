use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

/// A gateway model as the admin pages show it.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AdminGatewayModelResponse {
	pub id: Uuid,
	pub name: String,
	pub enabled: bool,
	pub retries: i32,
	pub first_chunk_timeout_ms: Option<i32>,
	pub aliases: Vec<String>,
	/// In fallback order.
	pub targets: Vec<AdminGatewayModelTarget>,
	/// The name and aliases that are also a provider model's ID, which this gateway model now answers instead.
	pub shadows: Vec<String>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
	pub managed_by_config_file: bool,
}

/// An alias that names one provider model directly.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ModelAliasResponse {
	pub alias: String,
	pub model_id: Uuid,
	pub display_name: String,
	/// The ID gateway clients call the provider model by.
	pub public_model_id: String,
	pub enabled: bool,
	pub managed_by_config_file: bool,
}

/// Every alias after a change: those of gateway models inside `gateway_models`, the others in `model_aliases`.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GatewayAliasesResponse {
	pub gateway_models: Vec<AdminGatewayModelResponse>,
	pub model_aliases: Vec<ModelAliasResponse>,
}

/// One provider model behind a gateway model.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AdminGatewayModelTarget {
	pub model_id: Uuid,
	pub display_name: String,
	pub provider_name: String,
	/// The ID gateway clients call the provider model by.
	pub public_model_id: String,
	/// Omniference's primary model type (`chat`, `embedding`, ...).
	pub model_type: String,
	pub enabled: bool,
	pub priority: i32,
	pub weight: i32,
	/// Whether the target failed recently on this server and is tried after the others until its cooldown ends.
	pub cooling_down: bool,
}
