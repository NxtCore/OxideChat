use crate::types::gateway::{GatewayRouteClass, GatewayRuleMetric};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const fn yes() -> bool {
	true
}

const fn one() -> i32 {
	1
}

const fn inference() -> GatewayRouteClass {
	GatewayRouteClass::Inference
}

/// Names that clients of the API can use besides the models of the providers.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct GatewaySection {
	/// Models of the API that one or more models of the providers serve. The key names the entry in this file and must stay
	/// the same.
	pub models: BTreeMap<String, GatewayModelSection>,
	/// Further names of single models, each with the model it stands for as `<provider>/<model>`.
	pub aliases: BTreeMap<String, String>,
}

/// A model of the API with the models that serve it, the first one first and the others when it fails.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct GatewayModelSection {
	/// Name clients use; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub name: Option<String>,
	/// Further names clients can use.
	#[serde(default)]
	#[schemars(length(max = 16))]
	pub aliases: Vec<String>,
	#[serde(default = "yes")]
	pub enabled: bool,
	/// How often a failed request is tried again.
	#[serde(default)]
	#[schemars(range(min = 0, max = 5))]
	pub retries: i32,
	/// Milliseconds a model has for the start of its answer before the next one is asked.
	#[serde(default)]
	#[schemars(with = "i32", range(min = 1000, max = 600_000))]
	pub first_chunk_timeout_ms: Option<i32>,
	#[schemars(length(min = 1, max = 16))]
	pub targets: Vec<GatewayTargetSection>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct GatewayTargetSection {
	/// The model, as `<provider>/<model>`.
	pub model: String,
	/// Lower ones are asked first; equal ones share the requests. One more than the target above when left out.
	#[serde(default)]
	#[schemars(with = "i32", range(min = 0, max = 1000))]
	pub priority: Option<i32>,
	/// Share of the requests among targets with the same priority.
	#[serde(default = "one")]
	#[schemars(range(min = 1, max = 1000))]
	pub weight: i32,
}

/// A target of a gateway model by the name of its model, which may only exist after a model sync.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WantedTarget {
	pub model: String,
	pub priority: i32,
	pub weight: i32,
}

/// What the API keys of a team may do.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TeamGatewaySection {
	/// Whether the API keys of the team work.
	#[serde(default = "yes")]
	pub enabled: bool,
	/// Requests all keys of the team may run at the same time.
	#[serde(default)]
	#[schemars(with = "i32", range(min = 1))]
	pub max_concurrent_requests: Option<i32>,
	/// Limits all keys of the team share.
	#[serde(default)]
	pub limits: Vec<GatewayLimitSection>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct GatewayLimitSection {
	/// `inference`: requests that models answer. `utility`: others, such as listing models; they have no tokens.
	#[serde(default = "inference")]
	pub route_class: GatewayRouteClass,
	pub metric: GatewayRuleMetric,
	/// Requests or tokens per period.
	#[schemars(range(min = 1, max = 1_000_000_000_000_000_u64))]
	pub capacity: u64,
	/// Length of the period.
	#[schemars(range(min = 1, max = 2_147_483_647))]
	pub refill_period_seconds: u32,
}
