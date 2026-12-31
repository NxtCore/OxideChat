use super::{Provider, ProviderKind};
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::Serialize;
use serde_json::Value;
use uuid::Uuid;
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::utils::encryption::mask_object_values;

/// The AWS region of a Bedrock provider's credentials; the keys are never returned.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AwsResponse {
	pub region: String,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProviderResponse {
	pub id: Uuid,
	pub owner_id: Option<Uuid>,
	pub kind: ProviderKind,
	pub name: String,
	pub base_url: String,
	pub has_api_key: bool,
	#[cfg_attr(test, ts(type = "any"))]
	pub extra_headers: Value,
	pub is_enabled: bool,
	pub reported_cost: Option<super::ProviderReportedCost>,
	/// Chat protocols served natively besides the kind's own.
	pub protocols: Vec<super::Protocol>,
	/// Custom paths keyed by the usual path they replace.
	pub paths: super::ProviderPaths,
	/// The chat protocol the provider speaks instead of its kind's; `None` keeps the kind's.
	pub chat_protocol: Option<super::Protocol>,
	/// The vendor slug set by an admin; `None` uses the kind's.
	pub vendor: Option<String>,
	/// The fixed model list that replaces discovery; `None` discovers models.
	pub models: Option<Vec<super::FixedModel>>,
	/// Whether the provider authenticates with the server's Google Application Default Credentials.
	pub google_auth: bool,
	/// Where the provider processes requests, for regional catalog prices; `None` is global.
	pub region: Option<String>,
	/// The AWS region when the provider signs requests with stored AWS credentials.
	pub aws: Option<AwsResponse>,
	/// Whether the configuration file sets this provider, so it cannot be changed here.
	pub managed_by_config_file: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct ProviderModelResponse {
	pub id: Uuid,
	pub provider_id: Uuid,
	pub model_id: String,
	pub display_name: String,
	pub capabilities: Vec<String>,
	pub input_modalities: Vec<String>,
	pub output_modalities: Vec<String>,
	pub context_length: Option<i32>,
	pub max_tokens: Option<i32>,
	pub is_enabled: bool,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TestProviderResponse {
	pub success: bool,
	pub models_found: usize,
	pub message: String,
	/// Whether the endpoint was asked for its models; a fixed model list is only validated, never sent to it.
	pub endpoint_checked: bool,
}

#[derive(Debug, Serialize)]
pub struct SyncProviderResponse {
	pub success: bool,
	pub models_added: usize,
	pub models_updated: usize,
	pub models_removed: usize,
	pub message: String,
}

impl From<Provider> for ProviderResponse {
	fn from(provider: Provider) -> Self {
		Self {
			id: provider.id,
			owner_id: provider.owner_id,
			kind: provider.kind,
			name: provider.name,
			base_url: provider.base_url,
			has_api_key: provider.api_key.is_some(),
			extra_headers: mask_object_values(&provider.extra_headers.0),
			is_enabled: provider.is_enabled,
			reported_cost: provider.reported_cost.map(|cost| cost.0),
			protocols: provider.protocols.0,
			paths: provider.paths.0,
			chat_protocol: provider.chat_protocol,
			vendor: provider.vendor,
			models: provider.models.map(|models| models.0),
			google_auth: provider.google_auth,
			region: provider.region,
			aws: provider.aws_region.map(|region| AwsResponse { region }),
			managed_by_config_file: false,
			created_at: provider.created_at,
			updated_at: provider.updated_at,
		}
	}
}

impl ProviderResponse {
	/// The responses for `providers`, each with whether the configuration file manages it.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn list(pool: &sqlx::PgPool, providers: Vec<Provider>) -> Result<Vec<Self>, sqlx::Error> {
		let managed = ConfigFileEntries::ids(pool, EntityKind::Provider).await?;
		let respond = |provider: Provider| Self {
			managed_by_config_file: managed.contains(&provider.id),
			..Self::from(provider)
		};
		Ok(providers.into_iter().map(respond).collect())
	}
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ProviderBillingStatus {
	NotConfigured,
	Available,
	Unsupported,
	Unauthorized,
	UpstreamError,
}

impl ProviderBillingStatus {
	#[must_use]
	pub fn as_str(&self) -> &'static str {
		match self {
			Self::NotConfigured => "NOT_CONFIGURED",
			Self::Available => "AVAILABLE",
			Self::Unsupported => "UNSUPPORTED",
			Self::Unauthorized => "UNAUTHORIZED",
			Self::UpstreamError => "UPSTREAM_ERROR",
		}
	}

	#[must_use]
	pub fn from_str(value: &str) -> Option<Self> {
		match value {
			"NOT_CONFIGURED" => Some(Self::NotConfigured),
			"AVAILABLE" => Some(Self::Available),
			"UNSUPPORTED" => Some(Self::Unsupported),
			"UNAUTHORIZED" => Some(Self::Unauthorized),
			"UPSTREAM_ERROR" => Some(Self::UpstreamError),
			_ => None,
		}
	}
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ProviderBillingMetricKind {
	CreditBalance,
	KeyLimit,
	SpendThreshold,
	SpendOnly,
}

impl ProviderBillingMetricKind {
	#[must_use]
	pub fn as_str(&self) -> &'static str {
		match self {
			Self::CreditBalance => "CREDIT_BALANCE",
			Self::KeyLimit => "KEY_LIMIT",
			Self::SpendThreshold => "SPEND_THRESHOLD",
			Self::SpendOnly => "SPEND_ONLY",
		}
	}

	#[must_use]
	pub fn from_str(value: &str) -> Option<Self> {
		match value {
			"CREDIT_BALANCE" => Some(Self::CreditBalance),
			"KEY_LIMIT" => Some(Self::KeyLimit),
			"SPEND_THRESHOLD" => Some(Self::SpendThreshold),
			"SPEND_ONLY" => Some(Self::SpendOnly),
			_ => None,
		}
	}
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ProviderBillingOverview"))]
pub struct ProviderBillingOverviewResponse {
	pub provider_id: Uuid,
	pub provider_kind: ProviderKind,
	pub status: ProviderBillingStatus,
	pub is_enabled: bool,
	pub has_billing_credential: bool,
	pub upstream: Option<ProviderBillingMetricResponse>,
	pub local: ProviderLocalSpendResponse,
	pub last_synced_at: Option<DateTime<Utc>>,
	pub is_stale: bool,
	pub error_code: Option<String>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ProviderBillingMetric"))]
pub struct ProviderBillingMetricResponse {
	pub metric_kind: ProviderBillingMetricKind,
	pub currency: String,
	pub period_start: Option<DateTime<Utc>>,
	pub period_end: Option<DateTime<Utc>>,
	#[cfg_attr(test, ts(type = "string | null"))]
	pub limit_amount: Option<Decimal>,
	#[cfg_attr(test, ts(type = "string | null"))]
	pub spent_amount: Option<Decimal>,
	#[cfg_attr(test, ts(type = "string | null"))]
	pub remaining_amount: Option<Decimal>,
	pub is_hard_limit: bool,
	#[cfg_attr(test, ts(type = "Array<string>"))]
	pub thresholds: Vec<Decimal>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProviderLocalSpendResponse {
	pub currency: String,
	pub period_start: DateTime<Utc>,
	pub period_end: DateTime<Utc>,
	#[cfg_attr(test, ts(type = "string"))]
	pub spent_amount: Decimal,
}
