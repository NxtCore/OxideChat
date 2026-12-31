use super::reference::ConfigText;
use crate::types::providers::{FixedModel, Protocol, ProviderKind, ProviderPaths, ProviderReportedCost};
use schemars::JsonSchema;
use serde::Deserialize;
use std::collections::BTreeMap;

const fn yes() -> bool {
	true
}

/// An AI provider.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ProviderSection {
	#[schemars(required, with = "ProviderKind")]
	pub kind: Option<ProviderKind>,
	/// Name shown to users; the key in this file when left out. It may change without losing the provider's models.
	#[serde(default)]
	#[schemars(with = "String")]
	pub name: Option<String>,
	/// Address of the provider's API, such as `https://api.openai.com/v1`.
	#[schemars(required, with = "ConfigText")]
	pub base_url: Option<ConfigText>,
	#[serde(default)]
	#[schemars(with = "ConfigText")]
	pub api_key: Option<ConfigText>,
	/// Headers sent with every request.
	#[serde(default)]
	pub extra_headers: BTreeMap<String, ConfigText>,
	#[serde(default = "yes")]
	pub enabled: bool,
	/// How the provider reports what a request cost; token prices are used when left out.
	#[serde(default)]
	#[schemars(with = "ProviderReportedCost")]
	pub reported_cost: Option<ProviderReportedCost>,
	/// Protocols the provider serves besides those of its kind.
	#[serde(default)]
	pub protocols: Vec<Protocol>,
	/// Paths that differ from the usual ones, such as `/v1/responses: /openai/v1/responses`.
	#[serde(default)]
	pub paths: ProviderPaths,
	/// Chat protocol the provider speaks instead of its kind's: `chat`, `responses` or `messages`.
	#[serde(default)]
	#[schemars(with = "Protocol")]
	pub chat_protocol: Option<Protocol>,
	/// Vendor whose prices and profile apply instead of its kind's, such as `amazon-bedrock`.
	#[serde(default)]
	#[schemars(with = "String")]
	pub vendor: Option<String>,
	/// The models the provider serves; asked from the provider when left out.
	#[serde(default)]
	#[schemars(with = "Vec<FixedModel>", length(min = 1, max = crate::types::providers::MAX_FIXED_MODELS))]
	pub models: Option<Vec<FixedModel>>,
	/// Sign in with the server's Google Cloud credentials instead of an API key.
	#[serde(default)]
	pub google_auth: bool,
	/// Where the provider processes requests, for regional prices: `global`, `us`, `eu` or `apac`.
	#[serde(default)]
	#[schemars(with = "String")]
	pub region: Option<String>,
	/// AWS credentials that sign requests to Amazon Bedrock instead of an API key.
	#[serde(default)]
	#[schemars(with = "AwsSection")]
	pub aws: Option<AwsSection>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AwsSection {
	pub region: ConfigText,
	pub access_key_id: ConfigText,
	pub secret_access_key: ConfigText,
}
