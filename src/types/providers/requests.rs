use super::{FixedModel, Protocol, ProviderKind, ProviderPaths};
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Deserialize;
use serde_json::Value;

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "UpdateProviderBillingPayload", optional_fields = nullable))]
pub struct UpdateProviderBillingRequest {
	pub credential: Option<String>,
}

/// AWS credentials a Bedrock provider signs its requests with (`SigV4`).
#[derive(Debug, Clone, Deserialize)]
pub struct AwsRequest {
	pub region: String,
	pub access_key_id: String,
	pub secret_access_key: String,
}

impl AwsRequest {
	/// Whether the region is a plain lowercase segment (`eu-central-1`) and both keys are non-empty without whitespace or control characters.
	#[must_use]
	pub fn is_valid(&self) -> bool {
		Self::valid_region(&self.region) && Self::valid_key(&self.access_key_id) && Self::valid_key(&self.secret_access_key)
	}

	#[must_use]
	pub fn valid_region(region: &str) -> bool {
		(1..=32).contains(&region.len()) && region.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
	}

	#[must_use]
	pub fn valid_key(key: &str) -> bool {
		!key.is_empty() && key.len() <= 512 && !key.contains(|c: char| c.is_whitespace() || c.is_control())
	}

	/// The keys as the encrypted JSON that `providers.aws_credentials` stores.
	///
	/// # Errors
	/// Returns an encryption error when the keys cannot be encrypted.
	pub fn encrypted_keys(&self) -> Result<String, crate::utils::encryption::EncryptionError> {
		crate::utils::encryption::encrypt_api_key(&serde_json::json!({"access_key_id": self.access_key_id, "secret_access_key": self.secret_access_key}).to_string())
	}
}

#[derive(Debug, Deserialize)]
pub struct CreateProviderRequest {
	pub kind: ProviderKind,
	pub name: String,
	pub base_url: String,
	pub api_key: Option<String>,
	#[serde(default)]
	pub extra_headers: Value,
	#[serde(default = "default_true")]
	pub is_enabled: bool,
	#[serde(default)]
	pub reported_cost: Option<ProviderReportedCost>,
	#[serde(default)]
	pub protocols: Vec<Protocol>,
	#[serde(default)]
	pub paths: ProviderPaths,
	/// The chat protocol the provider speaks instead of its kind's; `None` keeps the kind's.
	#[serde(default)]
	pub chat_protocol: Option<Protocol>,
	/// The vendor slug Omniference prices and profiles the provider by; `None` keeps the kind's.
	#[serde(default)]
	pub vendor: Option<String>,
	/// A fixed model list that replaces discovery; `None` discovers models.
	#[serde(default)]
	pub models: Option<Vec<FixedModel>>,
	/// Authenticate with the server's Google Application Default Credentials instead of an API key.
	#[serde(default)]
	pub google_auth: bool,
	/// Where the provider processes requests, for regional catalog prices; `None` is global.
	#[serde(default)]
	pub region: Option<String>,
	/// Amazon Bedrock only: sign requests with these AWS credentials (`SigV4`) instead of an API key.
	#[serde(default)]
	pub aws: Option<AwsRequest>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateProviderRequest {
	pub kind: Option<ProviderKind>,
	pub name: Option<String>,
	pub base_url: Option<String>,
	pub api_key: Option<String>,
	pub extra_headers: Option<Value>,
	pub is_enabled: Option<bool>,
	#[serde(default, deserialize_with = "crate::types::deserialize_nullable_field")]
	pub reported_cost: Option<Option<ProviderReportedCost>>,
	pub protocols: Option<Vec<Protocol>>,
	pub paths: Option<ProviderPaths>,
	#[serde(default, deserialize_with = "crate::types::deserialize_nullable_field")]
	pub chat_protocol: Option<Option<Protocol>>,
	#[serde(default, deserialize_with = "crate::types::deserialize_nullable_field")]
	pub vendor: Option<Option<String>>,
	#[serde(default, deserialize_with = "crate::types::deserialize_nullable_field")]
	pub models: Option<Option<Vec<FixedModel>>>,
	pub google_auth: Option<bool>,
	#[serde(default, deserialize_with = "crate::types::deserialize_nullable_field")]
	pub region: Option<Option<String>>,
	/// `null` removes the stored AWS credentials, absent keeps them.
	#[serde(default, deserialize_with = "crate::types::deserialize_nullable_field")]
	pub aws: Option<Option<AwsRequest>>,
}

/// The unit a provider reports its request cost in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, Deserialize, JsonSchema)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "snake_case")]
pub enum ReportedCostUnit {
	Usd,
	Currency,
	Credits,
}

/// How a provider reports the cost of a request. Currencies are converted with the daily ECB
/// rates; credits use a fixed value set by an admin.
#[derive(Debug, Clone, PartialEq, serde::Serialize, Deserialize, JsonSchema)]
#[schemars(deny_unknown_fields)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct ProviderReportedCost {
	pub unit: ReportedCostUnit,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub currency: Option<String>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[cfg_attr(test, ts(type = "string"))]
	#[schemars(schema_with = "decimal_schema")]
	pub usd_per_credit: Option<rust_decimal::Decimal>,
	/// A body path such as `usage.cost`, or `header:<name>`; `None` detects the common fields.
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub source: Option<String>,
	/// Multiplies the reported value before the unit applies, e.g. `0.000001` for Cortecs credits
	/// (1 EUR = 1,000,000 credits) with the EUR unit. `None` keeps the detected field's scale.
	#[serde(default, skip_serializing_if = "Option::is_none")]
	#[cfg_attr(test, ts(type = "string"))]
	#[schemars(schema_with = "decimal_schema")]
	pub scale: Option<rust_decimal::Decimal>,
}

fn decimal_schema(_: &mut SchemaGenerator) -> Schema {
	json_schema!({"type": ["number", "string", "null"], "pattern": r"^\d{1,15}(\.\d{1,12})?$", "minimum": 0, "maximum": 1e15})
}

const HEADER_SOURCE_PREFIX: &str = "header:";
const MAX_SOURCE_LEN: usize = 200;

pub(crate) fn valid_source(source: &str) -> bool {
	let valid_part = |part: &str| !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'));
	source.len() <= MAX_SOURCE_LEN
		&& match source.strip_prefix(HEADER_SOURCE_PREFIX) {
			Some(name) => valid_part(name),
			None => source.split('.').all(valid_part),
		}
}

impl ProviderReportedCost {
	/// Returns `true` when the unit has what it needs and the source, if any, is well formed.
	#[must_use]
	pub fn is_valid(&self) -> bool {
		let unit_ok = match self.unit {
			ReportedCostUnit::Usd => true,
			ReportedCostUnit::Currency => self.currency.as_deref().is_some_and(|code| code.len() == 3 && code.chars().all(|c| c.is_ascii_uppercase())),
			ReportedCostUnit::Credits => self.usd_per_credit.is_some_and(|value| value > rust_decimal::Decimal::ZERO),
		};
		unit_ok && self.source.as_deref().is_none_or(valid_source) && self.scale.is_none_or(|scale| scale > rust_decimal::Decimal::ZERO)
	}

	/// The Omniference config for this provider, using `usd_per_unit` for currencies.
	/// Returns `None` when a currency has no rate yet, so the provider falls back to token pricing.
	#[must_use]
	pub fn to_omniference(&self, usd_per_unit: &std::collections::HashMap<String, rust_decimal::Decimal>) -> Option<omniference::reported_cost::ReportedCost> {
		use omniference::reported_cost::{CostSource, CostUnit, ReportedCost};
		use rust_decimal::prelude::ToPrimitive;
		let unit = match self.unit {
			ReportedCostUnit::Usd => CostUnit::Usd,
			ReportedCostUnit::Currency => {
				let code = self.currency.clone()?;
				CostUnit::Currency {
					usd_per_unit: usd_per_unit.get(&code)?.to_f64()?,
					code,
				}
			}
			ReportedCostUnit::Credits => CostUnit::Credits {
				usd_per_credit: self.usd_per_credit?.to_f64()?,
			},
		};
		let source = self.source.as_deref().map(|source| match source.strip_prefix(HEADER_SOURCE_PREFIX) {
			Some(name) => CostSource::Header { name: name.to_string() },
			None => CostSource::Body { path: source.to_string() },
		});
		let scale = match self.scale {
			Some(scale) => Some(scale.to_f64()?),
			None => None,
		};
		Some(ReportedCost { source, unit, scale })
	}
}

#[derive(Debug, Deserialize)]
pub struct TestProviderRequest {
	pub kind: ProviderKind,
	pub base_url: String,
	pub api_key: Option<String>,
	#[serde(default)]
	pub extra_headers: Value,
	#[serde(default)]
	pub protocols: Vec<Protocol>,
	#[serde(default)]
	pub paths: ProviderPaths,
	#[serde(default)]
	pub chat_protocol: Option<Protocol>,
	#[serde(default)]
	pub vendor: Option<String>,
	#[serde(default)]
	pub models: Option<Vec<FixedModel>>,
	#[serde(default)]
	pub google_auth: bool,
	#[serde(default)]
	pub aws: Option<AwsRequest>,
}

fn default_true() -> bool {
	true
}
