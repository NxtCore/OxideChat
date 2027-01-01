use super::{Model, ModelPricing, PriceSheet, PriceSheetError};
use crate::types::config_file::{ConfigFileEntries, ModelField, ModelParameters, ModelSection};
use crate::types::models_configs::{ModelConfig, ModelConfigPatchField};
use serde_json::{Map, Value, json};
use sqlx::types::Json;
use sqlx::{PgConnection, PgExecutor};
use uuid::Uuid;

/// Keys of `extra_settings`; the other parameters are kept in `sampling`.
const REASONING_KEYS: [&str; 2] = ["reasoning_effort", "reasoning_budget_tokens"];

/// What storing a model of the configuration file did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct StoredModel {
	pub is_changed: bool,
	/// Whether the price is new but does not count, because it misses the input or output rate and none is known.
	pub is_unpriced: bool,
	/// The provider whose prices the engine must hear about.
	pub provider_name: String,
}

/// What someone set of a model, which the configuration file can set as well.
#[derive(sqlx::FromRow)]
pub struct StoredModelSettings {
	pub id: Uuid,
	model_id: String,
	display_name: String,
	display_name_edited: bool,
	pub disabled_by_admin: bool,
	provider_name: String,
	pub description: Option<String>,
	pub system_prompt: Option<String>,
	sampling: Option<Json<Map<String, Value>>>,
	extra_settings: Option<Json<Map<String, Value>>>,
	pricing: Option<Json<Value>>,
}

macro_rules! stored_settings_query {
	($rest:literal) => {
		concat!(
			r"
			SELECT m.id, m.model_id, m.display_name, m.display_name_edited, m.disabled_by_admin, p.name AS provider_name,
			       c.description, c.system_prompt, c.sampling, c.extra_settings, price.pricing
			FROM models m
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			LEFT JOIN model_pricing_overrides price ON price.model_id = m.id
			",
			$rest
		)
	};
}

impl Model {
	/// Makes the model match what the configuration file sets of it and leaves the rest alone.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed(connection: &mut PgConnection, id: &Uuid, section: &ModelSection) -> Result<StoredModel, sqlx::Error> {
		let row = StoredModelSettings::lock(connection, id).await?;
		let name = section.name.as_deref().map(str::trim).filter(|name| row.display_name != *name || !row.display_name_edited);
		let is_enabled = section.enabled.filter(|is_enabled| row.disabled_by_admin == *is_enabled);
		if name.is_some() || is_enabled.is_some() {
			Self::patch(connection, id, name, is_enabled).await?;
		}
		let has_new_texts = row.store_config(connection, id, section, name.unwrap_or(&row.display_name)).await?;
		let has_new_price = match &section.price {
			Some(price) => row.store_price(connection, id, price).await?,
			None => false,
		};
		Ok(StoredModel {
			is_changed: name.is_some() || is_enabled.is_some() || has_new_texts || has_new_price,
			is_unpriced: has_new_price && !ModelPricing::is_priced(connection, id).await?,
			provider_name: row.provider_name,
		})
	}

	/// Refuses a change of something the configuration file sets.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid, fields: &[ModelField]) -> Result<(), PriceSheetError> {
		let managed = ConfigFileEntries::model_fields(connection, id).await?;
		if fields.iter().any(|field| managed.contains(field)) {
			return Err(PriceSheetError::ManagedByConfigFile);
		}
		Ok(())
	}
}

impl StoredModelSettings {
	/// The models of the installation.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn list(executor: impl PgExecutor<'_>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as(stored_settings_query!("WHERE p.owner_id IS NULL")).fetch_all(executor).await
	}

	/// The name someone gave the model.
	#[must_use]
	pub fn own_name(&self) -> Option<&str> {
		self.display_name_edited.then_some(self.display_name.as_str())
	}

	/// The sampling and reasoning parameters, named as in the configuration file.
	#[must_use]
	pub fn parameters(&self) -> Option<Value> {
		let sampling = self.sampling.iter().flat_map(|sampling| sampling.iter());
		let reasoning = self.extra_settings.iter().flat_map(|settings| settings.iter()).filter(|(key, _)| REASONING_KEYS.contains(&key.as_str()));
		let parameters: Map<String, Value> = sampling.chain(reasoning).filter(|(_, value)| !value.is_null()).map(|(key, value)| (key.clone(), value.clone())).collect();
		(!parameters.is_empty()).then_some(Value::Object(parameters))
	}

	/// The price someone set.
	#[must_use]
	pub fn price(&self) -> Option<PriceSheet> {
		ModelPricing::override_sheet(self.pricing.as_deref())
	}

	async fn lock(connection: &mut PgConnection, id: &Uuid) -> Result<Self, sqlx::Error> {
		sqlx::query_as(stored_settings_query!("WHERE m.id = $1 FOR UPDATE OF m")).bind(id).fetch_one(connection).await
	}

	/// Stores the texts and parameters that differ and returns whether there were any.
	async fn store_config(&self, connection: &mut PgConnection, id: &Uuid, section: &ModelSection, name: &str) -> Result<bool, sqlx::Error> {
		let description = section.description.as_deref().map(text);
		let system_prompt = section.system_prompt.as_deref().map(text);
		let sampling = section.parameters.as_ref().map(|parameters| self.new_sampling(parameters)).transpose()?;
		let extra_settings = section.parameters.as_ref().map(|parameters| self.new_extra_settings(parameters));
		let fields: Vec<ModelConfigPatchField<'_>> = [
			description.filter(|text| *text != self.description.as_deref()).map(ModelConfigPatchField::Description),
			system_prompt.filter(|text| *text != self.system_prompt.as_deref()).map(ModelConfigPatchField::SystemPrompt),
			sampling.as_ref().and_then(Option::as_ref).map(ModelConfigPatchField::SamplingMerge),
			extra_settings.as_ref().and_then(Option::as_ref).map(|value| ModelConfigPatchField::ExtraSettings(Some(value))),
		]
		.into_iter()
		.flatten()
		.collect();
		if fields.is_empty() {
			return Ok(false);
		}
		ModelConfig::ensure_system_config(connection, id, &self.model_id, name).await?;
		ModelConfig::patch_system_config(connection, id, &fields).await?;
		Ok(true)
	}

	/// The sampling options to merge into the stored ones, where `null` removes one; `None` when they are the same.
	fn new_sampling(&self, parameters: &ModelParameters) -> Result<Option<Value>, sqlx::Error> {
		let mut wanted = match serde_json::to_value(parameters) {
			Ok(Value::Object(wanted)) => wanted,
			Ok(_) => Map::new(),
			Err(error) => return Err(sqlx::Error::Protocol(error.to_string())),
		};
		wanted.retain(|key, _| !REASONING_KEYS.contains(&key.as_str()));
		let empty = Map::new();
		let stored = self.sampling.as_ref().map_or(&empty, |sampling| &sampling.0);
		let is_same = wanted.iter().all(|(key, value)| same_value(stored.get(key).unwrap_or(&Value::Null), value));
		Ok((!is_same).then_some(Value::Object(wanted)))
	}

	fn new_extra_settings(&self, parameters: &ModelParameters) -> Option<Value> {
		let stored = self.extra_settings.as_ref().map(|settings| settings.0.clone()).unwrap_or_default();
		let mut wanted = stored.clone();
		for (key, value) in REASONING_KEYS.into_iter().zip([json!(parameters.reasoning_effort), json!(parameters.reasoning_budget_tokens)]) {
			if value.is_null() {
				wanted.remove(key);
			} else {
				wanted.insert(key.to_owned(), value);
			}
		}
		(wanted != stored).then_some(Value::Object(wanted))
	}

	/// Stores the price when it differs and returns whether it did; an empty one leaves the known price in place.
	async fn store_price(&self, connection: &mut PgConnection, id: &Uuid, price: &PriceSheet) -> Result<bool, sqlx::Error> {
		if *price == PriceSheet::default() {
			return ModelPricing::remove_override(connection, id).await;
		}
		let price = price.clone().normalized();
		if ModelPricing::override_sheet(self.pricing.as_deref()).as_ref() == Some(&price) {
			return Ok(false);
		}
		let price = serde_json::to_value(price).map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
		ModelPricing::write_override(connection, id, &price).await?;
		Ok(true)
	}
}

/// The text to store; an empty one is stored as none.
fn text(value: &str) -> Option<&str> {
	Some(value).filter(|text| !text.trim().is_empty())
}

/// Whether both are the same, no matter whether a number was written as `1` or `1.0`.
fn same_value(one: &Value, other: &Value) -> bool {
	match (one.as_f64(), other.as_f64()) {
		(Some(one), Some(other)) => one == other,
		_ => one == other,
	}
}
