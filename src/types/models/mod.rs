use crate::types::BaseType;
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::types::Json;
use uuid::Uuid;

mod config_file;
pub use config_file::StoredModelSettings;
mod patch;
mod pricing;
mod repository;
mod requests;
mod responses;
mod rows;

pub use pricing::*;
pub use requests::*;
pub use responses::*;

#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct Model {
	pub id: Uuid,
	pub provider_id: Uuid,
	pub model_id: String,
	pub display_name: String,
	pub capabilities: Json<Vec<String>>,
	pub input_modalities: Json<Vec<String>>,
	pub output_modalities: Json<Vec<String>>,
	pub context_length: Option<i32>,
	pub max_tokens: Option<i32>,
	pub is_enabled: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

/// A model the chat model may start subagents on, as its tool definition lists it.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct SubagentModel {
	pub id: Uuid,
	pub model_id: String,
	pub display_name: String,
	pub description: Option<String>,
	pub capabilities: Json<Vec<String>>,
	pub context_length: Option<i32>,
}

pub struct ModelViewer<'a> {
	pub user_id: &'a Uuid,
}

pub struct ModelSyncInput {
	pub provider_id: Uuid,
	pub model_id: String,
	pub display_name: String,
	pub capabilities: Value,
	pub input_modalities: Value,
	pub output_modalities: Value,
	pub context_length: Option<i32>,
	pub max_tokens: Option<i32>,
	/// The options an image model takes.
	pub image_support: Option<Value>,
}

pub struct ModelSyncSummary {
	pub added: usize,
	pub updated: usize,
	pub removed: usize,
}

/// A model's price: the catalog's, the manual override and the merged price requests are billed at.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ModelPricing {
	pub model_id: Uuid,
	#[cfg_attr(test, ts(type = "string | null"))]
	pub reported_input: Option<Decimal>,
	#[cfg_attr(test, ts(type = "string | null"))]
	pub reported_output: Option<Decimal>,
	pub override_pricing: Option<PriceSheet>,
	#[cfg_attr(test, ts(type = "string"))]
	pub effective_input: Decimal,
	#[cfg_attr(test, ts(type = "string"))]
	pub effective_output: Decimal,
	/// The price Omniference's catalog knows for the model's provider.
	pub catalog: Option<PricedSheet>,
	/// The override on top of the catalog price.
	pub effective: Option<PricedSheet>,
	/// The full price Omniference calculates costs with.
	#[serde(skip)]
	#[cfg_attr(test, ts(skip))]
	pub pricing: Option<omniference::catalog::ModelPricing>,
}

/// What a model is priced by: its provider's name, kind and stored vendor, and the fixed model list that maps a
/// listed alias to the upstream ID.
pub struct PricedModel<'a> {
	pub provider_name: &'a str,
	pub provider_kind: &'a crate::types::providers::ProviderKind,
	pub vendor: Option<&'a str>,
	/// The provider's pricing region; `None` is global.
	pub region: Option<&'a str>,
	pub models: Option<&'a [crate::types::providers::FixedModel]>,
	/// The stored `provider/model` ID.
	pub model_id: &'a str,
}

impl PricedModel<'_> {
	/// A provider config with the stored vendor, region and fixed models, for a provider the engine has not registered.
	#[must_use]
	pub fn stored_provider(&self) -> omniference::types::ProviderConfig {
		let mut provider = crate::ai::catalog_provider(self.provider_name, self.provider_kind);
		if let Some(vendor) = self.vendor {
			provider.catalog_provider_slug = Some(vendor.to_string());
		}
		provider.endpoint.options.region = self.region.map(str::to_string);
		provider.endpoint.options.models = self.models.map(|models| models.iter().map(crate::types::providers::FixedModel::to_omni).collect());
		provider
	}
}

impl BaseType for Model {}
