use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Default, Deserialize)]
pub struct ModelListParams {
	pub query: Option<String>,
	pub is_favorite: Option<bool>,
	pub is_enabled: Option<bool>,
	pub provider_id: Option<Uuid>,
	/// Only models whose every output modality is this one, e.g. `text`.
	pub output_only: Option<String>,
	/// Only `embedding` or `reranking` models, `document_reader`: OCR models and chat models that take images, or `guard`:
	/// enabled chat and decision models that can check prompts, or `chat`: enabled chat models; other types match
	/// nothing.
	#[serde(rename = "type")]
	pub model_type: Option<String>,
	/// Only models of this primary type, one of [`omniference::types::MODEL_TYPES`] (see [`crate::types::gateway::model_type`]).
	pub kind: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct AdminModelPatchBody {
	pub display_name: Option<String>,
	pub is_enabled: Option<bool>,
	pub system_prompt: Option<Option<String>>,
	pub sampling: Option<Option<Value>>,
	pub icon: Option<Option<String>>,
	pub description: Option<Option<String>>,
	pub input_modalities: Option<Option<Value>>,
	pub output_modalities: Option<Option<Value>>,
	pub context_length: Option<Option<i32>>,
	pub max_output_tokens: Option<Option<i32>>,
	pub enabled_tools: Option<Option<Value>>,
	pub is_public: Option<bool>,
	pub is_featured: Option<bool>,
	pub is_default: Option<bool>,
	pub is_favorite: Option<bool>,
	pub category: Option<Option<String>>,
	pub tags: Option<Option<Value>>,
	pub extra_settings: Option<Option<Value>>,
	pub reasoning_effort: Option<Option<String>>,
	pub reasoning_budget_tokens: Option<Option<u32>>,
	pub pricing: Option<super::PriceSheet>,
}

#[derive(Debug, Deserialize)]
pub struct ModelPricingOverrideRequest {
	pub pricing: super::PriceSheet,
}

#[derive(Deserialize)]
pub struct SetFavoriteRequest {
	pub is_favorite: bool,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SetModelEnabledRequest {
	pub is_enabled: bool,
}

#[derive(Debug, Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BulkModelFilter {
	pub query: Option<String>,
	pub provider_id: Option<Uuid>,
	pub is_enabled: Option<bool>,
	pub kind: Option<String>,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct BulkSetModelsEnabledRequest {
	pub is_enabled: bool,
	pub model_ids: Option<Vec<Uuid>>,
	pub filter: Option<BulkModelFilter>,
}
