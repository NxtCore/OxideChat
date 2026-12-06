use super::{
	GATEWAY_MODEL_TIMEOUT_RANGE_MS, GATEWAY_MODEL_WEIGHT_RANGE, GatewayModelError, MAX_GATEWAY_MODEL_ALIASES, MAX_GATEWAY_MODEL_RETRIES, MAX_GATEWAY_MODEL_TARGETS,
	valid_gateway_model_name,
};
use serde::Deserialize;
use std::collections::HashSet;
use uuid::Uuid;

/// The whole gateway model as it should be stored; targets in fallback order.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SaveGatewayModelRequest {
	pub name: String,
	#[serde(default = "default_true")]
	pub enabled: bool,
	#[serde(default)]
	pub retries: i32,
	#[serde(default)]
	pub first_chunk_timeout_ms: Option<i32>,
	#[serde(default)]
	pub aliases: Vec<String>,
	pub targets: Vec<SaveGatewayModelTarget>,
}

/// Puts `alias` on a gateway model or a provider model (`model_id`) and takes it from the one that had it; both
/// `null` removes it.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SetGatewayModelAliasRequest {
	pub alias: String,
	#[serde(default)]
	pub gateway_model_id: Option<Uuid>,
	#[serde(default)]
	#[cfg_attr(test, ts(optional))]
	pub model_id: Option<Uuid>,
}

/// Turns a gateway model on or off without touching anything else.
#[derive(Debug, Clone, Copy, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SetGatewayModelEnabledRequest {
	pub enabled: bool,
}

/// One target; neighbours with the same `priority` share the load by `weight`.
#[derive(Debug, Clone, Copy, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SaveGatewayModelTarget {
	pub model_id: Uuid,
	pub priority: i32,
	#[serde(default = "default_weight")]
	pub weight: i32,
}

const fn default_true() -> bool {
	true
}

const fn default_weight() -> i32 {
	1
}

impl SaveGatewayModelRequest {
	/// Trims the name and aliases and checks everything that needs no database.
	///
	/// # Errors
	///
	/// The first [`GatewayModelError`] found.
	pub fn normalized(mut self) -> Result<Self, GatewayModelError> {
		self.name = self.name.trim().to_owned();
		if !valid_gateway_model_name(&self.name) {
			return Err(GatewayModelError::InvalidName);
		}
		self.aliases = self.aliases.iter().map(|alias| alias.trim().to_owned()).collect();
		if self.aliases.len() > MAX_GATEWAY_MODEL_ALIASES || !self.aliases.iter().all(|alias| valid_gateway_model_name(alias)) {
			return Err(GatewayModelError::InvalidAlias);
		}
		let mut names = HashSet::with_capacity(self.aliases.len() + 1);
		if !self.lowercase_names().all(|name| names.insert(name)) {
			return Err(GatewayModelError::NameTaken);
		}
		if !(0..=MAX_GATEWAY_MODEL_RETRIES).contains(&self.retries) {
			return Err(GatewayModelError::RetriesRange);
		}
		if self.first_chunk_timeout_ms.is_some_and(|timeout| !GATEWAY_MODEL_TIMEOUT_RANGE_MS.contains(&timeout)) {
			return Err(GatewayModelError::TimeoutRange);
		}
		if self.targets.is_empty() || self.targets.len() > MAX_GATEWAY_MODEL_TARGETS {
			return Err(GatewayModelError::TargetCount);
		}
		let mut models = HashSet::with_capacity(self.targets.len());
		if !self.targets.iter().all(|target| models.insert(target.model_id)) {
			return Err(GatewayModelError::DuplicateTarget);
		}
		let ordered = self.targets.windows(2).all(|pair| pair[0].priority <= pair[1].priority);
		let valid = self
			.targets
			.iter()
			.all(|target| target.priority >= 0 && GATEWAY_MODEL_WEIGHT_RANGE.contains(&target.weight));
		if !ordered || !valid {
			return Err(GatewayModelError::InvalidTarget);
		}
		Ok(self)
	}

	/// The name and every alias, lowercased, as they are compared for uniqueness.
	pub fn lowercase_names(&self) -> impl Iterator<Item = String> + '_ {
		std::iter::once(&self.name).chain(&self.aliases).map(|name| name.to_lowercase())
	}
}
