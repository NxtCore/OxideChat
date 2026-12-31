//! Gateway models: a public name for gateway clients that one or more provider models serve, with aliases.
//!
//! The gateway resolves `presets/…` first, then a gateway model's name or alias, then a provider model, so a
//! gateway model wins over a provider model of the same ID.

mod config_file;
mod fallback;
mod media;
mod patch;
mod pins;
mod repository;
mod requests;
mod responses;
mod rows;

pub use config_file::{ManagedGatewayModel, StoredAlias};
pub use fallback::*;
pub use media::{MayHaveStarted, MediaFallback, serves_route};
pub use pins::*;
pub use requests::*;
pub use responses::*;

use uuid::Uuid;

/// Request metadata key carrying the gateway model a request was made with to usage reporting.
pub const GATEWAY_MODEL_METADATA_KEY: &str = "oxide_gateway_model_id";
/// Response header naming the provider model that served a gateway request.
pub const SERVED_MODEL_HEADER: &str = "x-oxide-model";
/// Longest gateway model name or alias.
pub const MAX_GATEWAY_MODEL_NAME_LEN: usize = 200;
/// Most aliases one gateway model may have.
pub const MAX_GATEWAY_MODEL_ALIASES: usize = 16;
/// Most targets one gateway model may have.
pub const MAX_GATEWAY_MODEL_TARGETS: usize = 16;
/// Most retries a gateway model may make.
pub const MAX_GATEWAY_MODEL_RETRIES: i32 = 5;
/// Allowed time to the first chunk, in milliseconds.
pub const GATEWAY_MODEL_TIMEOUT_RANGE_MS: std::ops::RangeInclusive<i32> = 1_000..=600_000;
/// Allowed weight of a target that shares the load with its neighbours.
pub const GATEWAY_MODEL_WEIGHT_RANGE: std::ops::RangeInclusive<i32> = 1..=1_000;

const AUDIT_TARGET: &str = "gateway_model";
const EVENT_CREATED: &str = "gateway_model_created";
const EVENT_UPDATED: &str = "gateway_model_updated";
const EVENT_DELETED: &str = "gateway_model_deleted";
const EVENT_ALIAS_MOVED: &str = "gateway_model_alias_moved";

/// The `gateway_models` table: queries and saves of gateway models with their aliases and targets.
pub struct GatewayModel;

/// One provider model behind a gateway model, as the gateway tries it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GatewayModelTarget {
	pub model_id: Uuid,
	pub priority: i32,
	pub weight: i32,
}

/// One target of an enabled gateway model as the developer models table assembles it.
#[derive(Debug, Clone)]
pub struct EnabledGatewayTarget {
	pub gateway_id: Uuid,
	pub name: String,
	pub aliases: Vec<String>,
	pub provider_name: String,
	pub engine_model_id: String,
}

/// An enabled gateway model found by its name or one of its aliases.
#[derive(Debug, Clone)]
pub struct GatewayModelRoute {
	pub id: Uuid,
	pub name: String,
	pub retries: i32,
	pub first_chunk_timeout_ms: Option<i32>,
	/// Ordered by priority, then by position in the list.
	pub targets: Vec<GatewayModelTarget>,
}

/// What a requested model name names besides a provider model's own ID.
#[derive(Debug, Clone)]
pub enum GatewayName {
	/// An enabled gateway model, by its name or one of its aliases.
	Route(GatewayModelRoute),
	/// A provider model, by an alias that names it directly.
	ModelAlias(Uuid),
}

/// The gateway model a request was made with, as the gateway resolved it: what
/// [`GatewayFallbackMiddleware`] needs to try its other targets.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct GatewayModelChoice {
	pub id: Uuid,
	/// The other targets the key's team may use, in the order to try them after the chosen one.
	pub fallbacks: Vec<Uuid>,
	pub retries: i32,
	pub first_chunk_timeout_ms: Option<i32>,
}

impl GatewayModelRoute {
	/// The order to try the targets in: lower priority first; within one priority a weighted random order,
	/// so a target with twice the weight comes first twice as often.
	#[must_use]
	pub fn attempt_order(&self) -> Vec<Uuid> {
		weighted_order(&self.targets, rand::random::<f64>)
	}
}

/// Orders targets by priority and, within one priority, by weighted random keys (Efraimidis–Spirakis).
pub fn weighted_order(targets: &[GatewayModelTarget], mut random: impl FnMut() -> f64) -> Vec<Uuid> {
	let mut keyed: Vec<(i32, f64, Uuid)> = targets
		.iter()
		.map(|target| {
			let weight = f64::from(target.weight.max(1));
			(target.priority, random().max(f64::MIN_POSITIVE).powf(1.0 / weight), target.model_id)
		})
		.collect();
	keyed.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.total_cmp(&a.1)));
	keyed.into_iter().map(|(_, _, id)| id).collect()
}

/// Why a gateway model could not be saved; `reason()` is translated as `gateway_models.error.<reason>`.
#[derive(Debug, thiserror::Error)]
pub enum GatewayModelError {
	#[error("invalid name")]
	InvalidName,
	#[error("invalid alias")]
	InvalidAlias,
	#[error("name or alias already used")]
	NameTaken,
	#[error("too many aliases")]
	AliasLimit,
	#[error("no targets or too many")]
	TargetCount,
	#[error("a model is listed twice")]
	DuplicateTarget,
	#[error("invalid priority or weight")]
	InvalidTarget,
	#[error("a target model does not exist")]
	ModelNotFound,
	#[error("targets serve different model types")]
	MixedTypes,
	#[error("retries out of range")]
	RetriesRange,
	#[error("timeout out of range")]
	TimeoutRange,
	#[error("not found")]
	NotFound,
	#[error("managed by the configuration file")]
	ManagedByConfigFile,
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

impl GatewayModelError {
	#[must_use]
	pub const fn reason(&self) -> &'static str {
		match self {
			Self::InvalidName => "invalid_name",
			Self::InvalidAlias => "invalid_alias",
			Self::NameTaken => "name_taken",
			Self::AliasLimit => "alias_limit",
			Self::TargetCount => "target_count",
			Self::DuplicateTarget => "duplicate_target",
			Self::InvalidTarget => "invalid_target",
			Self::ModelNotFound => "model_not_found",
			Self::MixedTypes => "mixed_types",
			Self::RetriesRange => "retries_range",
			Self::TimeoutRange => "timeout_range",
			Self::NotFound => "not_found",
			Self::ManagedByConfigFile => "managed_by_config_file",
			Self::Database(_) => "database",
		}
	}
}

/// Whether `name` can be a gateway model name or alias: no spaces or control characters, not in `presets/`.
#[must_use]
pub fn valid_gateway_model_name(name: &str) -> bool {
	!name.is_empty()
		&& name.chars().count() <= MAX_GATEWAY_MODEL_NAME_LEN
		&& !name.chars().any(|c| c.is_whitespace() || c.is_control())
		&& !name.to_lowercase().starts_with(crate::types::PRESET_KEY_PREFIX)
}
