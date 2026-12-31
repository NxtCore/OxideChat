use crate::types::BaseType;
use chrono::{DateTime, Utc};
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::types::Json;
use uuid::Uuid;

mod patch;
mod repository;
mod requests;
mod responses;
pub(crate) mod rows;
mod sync_error;

pub use omniference::types::ProviderKind as OmniProviderKind;
use omniference::types::Protocol as OmniProtocol;
use rust_decimal::Decimal;
pub use patch::ProviderPatch;
pub use requests::*;
pub use responses::*;
pub use sync_error::ProviderSyncError;

#[derive(Clone, Debug, Serialize, Deserialize, JsonSchema, PartialEq, Eq, PartialOrd, Ord, Hash, sqlx::Type)]
#[sqlx(type_name = "provider_kind", rename_all = "SCREAMING_SNAKE_CASE")]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ProviderKind {
	Openai,
	OpenaiCompat,
	Openrouter,
	Anthropic,
	Google,
	Custom,
	Cortecs,
	Mistral,
	Bedrock,
}

impl ProviderKind {
	/// Kinds that route each request to one of several upstream providers. Their requests honour the provider
	/// selector and the admins' upstream provider allowlists through `ChatRequestIR::provider_routing`, which
	/// Omniference's adapter for the kind maps onto the provider's own routing fields.
	pub const UPSTREAM_ROUTING: &[Self] = &[Self::Openrouter, Self::Cortecs];

	/// Every kind, for the generated frontend constants.
	pub const ALL: &[Self] = &[Self::Openai, Self::OpenaiCompat, Self::Openrouter, Self::Anthropic, Self::Google, Self::Custom, Self::Cortecs, Self::Mistral, Self::Bedrock];

	/// Whether requests to this kind can be routed to a chosen upstream provider.
	#[must_use]
	pub fn routes_upstream(&self) -> bool {
		Self::UPSTREAM_ROUTING.contains(self)
	}

	#[must_use]
	pub fn to_omni_kind(&self) -> OmniProviderKind {
		match self {
			Self::Openai => OmniProviderKind::OpenAI,
			Self::OpenaiCompat => OmniProviderKind::OpenAICompat,
			Self::Anthropic => OmniProviderKind::Anthropic,
			Self::Google => OmniProviderKind::Google,
			Self::Openrouter => OmniProviderKind::OpenRouter,
			Self::Custom => OmniProviderKind::Custom("CUSTOM".to_string()),
			Self::Cortecs | Self::Mistral => OmniProviderKind::OpenAI,
			Self::Bedrock => OmniProviderKind::Bedrock,
		}
	}

	/// The models.dev provider slug for kinds that share another kind's adapter, so prices are looked up for that provider.
	#[must_use]
	pub fn catalog_slug(&self) -> Option<String> {
		match self {
			Self::Cortecs => Some("cortecs".to_string()),
			Self::Mistral => Some("mistral".to_string()),
			_ => None,
		}
	}
}

/// An upstream route a provider may serve 1:1 besides its kind's own (Omniference's `Protocol`): a chat protocol,
/// whose gateway requests are then forwarded unchanged, a decision protocol (`decisions`, `systemone`), or one of the
/// other routes (`embeddings`, `rerank`, ...) in their usual shape, which the provider then answers.
#[derive(Clone, Copy, Debug, Serialize, Deserialize, JsonSchema, PartialEq, Eq, PartialOrd, Ord, Hash, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum Protocol {
	Chat,
	Responses,
	Messages,
	Decisions,
	#[serde(rename = "systemone")]
	#[sqlx(rename = "systemone")]
	SystemOne,
	Embeddings,
	Rerank,
	Images,
	ImageEdits,
	Transcriptions,
	Translations,
	Speech,
	Ocr,
	Completions,
	Fim,
	Moderations,
	ChatModerations,
	RerankV2,
	StoredResponses,
	Conversations,
	Videos,
}

impl Protocol {
	#[must_use]
	pub fn to_omni(self) -> OmniProtocol {
		match self {
			Self::Chat => OmniProtocol::Chat,
			Self::Responses => OmniProtocol::Responses,
			Self::Messages => OmniProtocol::Messages,
			Self::Decisions => OmniProtocol::Decisions,
			Self::SystemOne => OmniProtocol::SystemOne,
			Self::Embeddings => OmniProtocol::Embeddings,
			Self::Rerank => OmniProtocol::Rerank,
			Self::Images => OmniProtocol::Images,
			Self::ImageEdits => OmniProtocol::ImageEdits,
			Self::Transcriptions => OmniProtocol::Transcriptions,
			Self::Translations => OmniProtocol::Translations,
			Self::Speech => OmniProtocol::Speech,
			Self::Ocr => OmniProtocol::Ocr,
			Self::Completions => OmniProtocol::Completions,
			Self::Fim => OmniProtocol::Fim,
			Self::Moderations => OmniProtocol::Moderations,
			Self::ChatModerations => OmniProtocol::ChatModerations,
			Self::RerankV2 => OmniProtocol::RerankV2,
			Self::StoredResponses => OmniProtocol::StoredResponses,
			Self::Conversations => OmniProtocol::Conversations,
			Self::Videos => OmniProtocol::Videos,
		}
	}

	#[must_use]
	/// `None` for a protocol Omniference has and this app does not offer yet.
	pub fn from_omni(protocol: OmniProtocol) -> Option<Self> {
		Some(match protocol {
			OmniProtocol::Chat => Self::Chat,
			OmniProtocol::Responses => Self::Responses,
			OmniProtocol::Messages => Self::Messages,
			OmniProtocol::Decisions => Self::Decisions,
			OmniProtocol::SystemOne => Self::SystemOne,
			OmniProtocol::Embeddings => Self::Embeddings,
			OmniProtocol::Rerank => Self::Rerank,
			OmniProtocol::Images => Self::Images,
			OmniProtocol::ImageEdits => Self::ImageEdits,
			OmniProtocol::Transcriptions => Self::Transcriptions,
			OmniProtocol::Translations => Self::Translations,
			OmniProtocol::Speech => Self::Speech,
			OmniProtocol::Ocr => Self::Ocr,
			OmniProtocol::Completions => Self::Completions,
			OmniProtocol::Fim => Self::Fim,
			OmniProtocol::Moderations => Self::Moderations,
			OmniProtocol::ChatModerations => Self::ChatModerations,
			OmniProtocol::RerankV2 => Self::RerankV2,
			OmniProtocol::StoredResponses => Self::StoredResponses,
			OmniProtocol::Conversations => Self::Conversations,
			OmniProtocol::Videos => Self::Videos,
		})
	}

	/// Whether a provider can speak this protocol as its main chat protocol (`providers.chat_protocol`).
	#[must_use]
	pub fn is_chat(self) -> bool {
		matches!(self, Self::Chat | Self::Responses | Self::Messages)
	}

	/// The protocols sorted and without duplicates, as they are stored.
	#[must_use]
	pub fn normalized(mut protocols: Vec<Self>) -> Vec<Self> {
		protocols.sort_unstable();
		protocols.dedup();
		protocols
	}
}

/// How a gateway request in one protocol reaches a provider: forwarded unchanged (`native`) or converted to
/// `outbound` (`None`: the provider's own API, such as Gemini).
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RouteResponse {
	pub inbound: Protocol,
	pub outbound: Option<Protocol>,
	pub native: bool,
}

impl RouteResponse {
	/// What Omniference's router does with each protocol of a `model_type` model for a provider of `kind` (and `vendor`, else the kind's) that lists
	/// `protocols` and speaks `chat_protocol` (the model's own, else the provider's) instead of its kind's; routes the provider does not serve are left out.
	#[must_use]
	pub fn all(kind: &ProviderKind, vendor: Option<&str>, (protocols, paths): (&[Protocol], &ProviderPaths), chat_protocol: Option<Protocol>, model_type: &str) -> Vec<Self> {
		let protocols: Vec<OmniProtocol> = protocols.iter().map(|protocol| protocol.to_omni()).collect();
		let vendor = vendor.map(str::to_string).or_else(|| kind.catalog_slug());
		let omni_kind = kind.to_omni_kind();
		let inbounds = OmniProtocol::for_model_type(model_type);
		// Like `ProviderConfig::route`: only Vertex serves Veo, and names the path of its models.
		let veo = *kind == ProviderKind::Google && inbounds.contains(&OmniProtocol::Videos) && paths.contains_key(OmniProtocol::Videos.path()) && !protocols.contains(&OmniProtocol::Videos);
		let veo = veo.then_some(omniference::router::Route { inbound: OmniProtocol::Videos, outbound: None, native: false });
		let main = chat_protocol.filter(|protocol| protocol.is_chat()).map(Protocol::to_omni).or_else(|| omni_kind.chat_protocol());
		omniference::router::Route::all_for(&omni_kind, vendor.as_deref(), &protocols, main, inbounds)
			.into_iter()
			.chain(veo)
			.filter_map(|route| {
				Some(Self {
					inbound: Protocol::from_omni(route.inbound)?,
					outbound: route.outbound.and_then(Protocol::from_omni),
					native: route.native,
				})
			})
			.collect()
	}
}

/// Paths a provider serves a route under when it is not the usual one, keyed by the usual path:
/// `{"/v1/responses": "/openai/v1/responses"}`.
pub type ProviderPaths = std::collections::BTreeMap<String, String>;

pub const MAX_PATHS: usize = 32;
const MAX_PATH_LEN: usize = 200;

/// Whether `path` is a plain URL path: a leading `/`, no query, fragment, backslash or whitespace.
#[must_use]
pub fn valid_path(path: &str) -> bool {
	path.starts_with('/') && path.len() <= MAX_PATH_LEN && !path.contains(|c: char| c.is_whitespace() || c.is_control() || matches!(c, '?' | '#' | '\\'))
}

/// Whether every usual and custom path is a plain URL path and there are not too many.
#[must_use]
pub fn valid_paths(paths: &ProviderPaths) -> bool {
	paths.len() <= MAX_PATHS && paths.iter().all(|(usual, custom)| valid_path(usual) && valid_path(custom))
}

/// A model a provider serves without discovery (`providers.models`), sent to Omniference as `ConfiguredModel`.
#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct FixedModel {
	/// The exact upstream ID, including a publisher prefix such as `zai-org/`.
	pub id: String,
	/// The name clients use instead of `id`.
	#[serde(default)]
	pub alias: Option<String>,
	#[serde(default)]
	#[cfg_attr(test, ts(type = "Array<string>"))]
	#[schemars(schema_with = "capabilities_schema")]
	pub capabilities: Vec<omniference::types::ModelCapabilities>,
	#[serde(default)]
	#[cfg_attr(test, ts(type = "Array<string>"))]
	#[schemars(schema_with = "modalities_schema")]
	pub input_modalities: Vec<omniference::types::Modality>,
	#[serde(default)]
	#[cfg_attr(test, ts(type = "Array<string>"))]
	#[schemars(schema_with = "modalities_schema")]
	pub output_modalities: Vec<omniference::types::Modality>,
	/// The chat protocol this model uses instead of the provider's, e.g. `messages` for Claude on Bedrock.
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub chat_protocol: Option<Protocol>,
}

/// Omniference's model capabilities, which cannot derive a schema here.
pub const MODEL_CAPABILITIES: [&str; 19] = [
	"IMAGE_GENERATION",
	"IMAGE_EDITING",
	"REASONING",
	"REASONING_EFFORT_NONE",
	"REASONING_EFFORT_MINIMAL",
	"REASONING_EFFORT_LOW",
	"REASONING_EFFORT_MEDIUM",
	"REASONING_EFFORT_HIGH",
	"REASONING_EFFORT_XHIGH",
	"TOOLS",
	"EMBEDDINGS",
	"SPEECH_TO_TEXT",
	"TEXT_TO_SPEECH",
	"RERANK",
	"DECISION",
	"SYSTEM_ONE",
	"OCR",
	"MODERATION",
	"VIDEO_GENERATION",
];

/// Omniference's modalities, which cannot derive a schema here.
pub const MODALITIES: [&str; 6] = ["TEXT", "IMAGE", "FILE", "AUDIO", "VIDEO", "EMBEDDINGS"];

fn capabilities_schema(_: &mut SchemaGenerator) -> Schema {
	json_schema!({"type": "array", "items": {"type": "string", "enum": MODEL_CAPABILITIES}})
}

fn modalities_schema(_: &mut SchemaGenerator) -> Schema {
	json_schema!({"type": "array", "items": {"type": "string", "enum": MODALITIES}})
}

impl FixedModel {
	/// The name the model is listed under: its alias, else its ID.
	#[must_use]
	pub fn public_id(&self) -> &str {
		self.alias.as_deref().unwrap_or(&self.id)
	}

	#[must_use]
	pub fn to_omni(&self) -> omniference::ConfiguredModel {
		omniference::ConfiguredModel {
			source_model: None,
			id: self.id.clone(),
			alias: self.alias.clone(),
			capabilities: self.capabilities.clone(),
			input_modalities: self.input_modalities.clone(),
			output_modalities: self.output_modalities.clone(),
			chat_protocol: self.chat_protocol.map(Protocol::to_omni),
		}
	}
}

/// The upstream ID of the fixed model listed under `public_id`, else `public_id` itself.
#[must_use]
pub fn upstream_model_id<'a>(models: Option<&'a [FixedModel]>, public_id: &'a str) -> &'a str {
	models.and_then(|models| models.iter().find(|model| model.public_id() == public_id)).map_or(public_id, |model| model.id.as_str())
}

pub const MAX_FIXED_MODELS: usize = 500;
/// Leaves room for the provider name (up to 100 characters) and `/` within the 255 characters of `models.model_id`.
const MAX_MODEL_ID_LEN: usize = 150;

/// Whether the ID or alias of a fixed model has no surrounding whitespace or control characters, is not too long and
/// stays out of the reserved `presets/` namespace.
#[must_use]
pub fn valid_model_id(value: &str) -> bool {
	!value.is_empty() && value.len() <= MAX_MODEL_ID_LEN && value.trim() == value && !value.contains(char::is_control) && !value.to_ascii_lowercase().starts_with("presets/")
}

/// Whether a fixed model list can be registered: 1 to 500 models, IDs and aliases without surrounding whitespace or
/// control characters, unique IDs and unique names (ignoring case), none in the reserved `presets/` namespace.
#[must_use]
pub fn valid_models(models: &[FixedModel]) -> bool {
	let mut ids = std::collections::HashSet::with_capacity(models.len());
	let mut names = std::collections::HashSet::with_capacity(models.len());
	(1..=MAX_FIXED_MODELS).contains(&models.len())
		&& models.iter().all(|model| valid_model_id(&model.id) && valid_model_id(model.public_id()) && model.chat_protocol.is_none_or(Protocol::is_chat) && ids.insert(model.id.as_str()) && names.insert(model.public_id().to_ascii_lowercase()))
}

/// Whether a vendor slug is well formed: lowercase letters, digits, `.`, `_` and `-`, at most 64 characters.
#[must_use]
pub fn valid_vendor(vendor: &str) -> bool {
	let mut chars = vendor.chars();
	vendor.len() <= 64
		&& chars.next().is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
		&& chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

/// Whether an optional vendor slug and fixed model list are well formed.
#[must_use]
pub fn valid_settings(vendor: Option<&str>, models: Option<&[FixedModel]>) -> bool {
	vendor.is_none_or(valid_vendor) && models.is_none_or(valid_models)
}

/// The vendors whose catalog prices depend on where requests are processed, each with the regions besides `global`
/// that change its price, read once from Omniference's models.dev snapshot.
static REGIONAL_VENDORS: std::sync::LazyLock<std::collections::BTreeMap<String, Vec<&'static str>>> = std::sync::LazyLock::new(|| {
	let entries = omniference::catalog::modelsdev::parse_v2_json(omniference::catalog::snapshot::API_V2_JSON).unwrap_or_default();
	let mut vendors: std::collections::BTreeMap<String, Vec<&'static str>> = std::collections::BTreeMap::new();
	for (vendor, _, entry) in entries {
		let multipliers = entry.pricing.map(|pricing| pricing.regions).unwrap_or_default();
		for region in omniference::catalog::PRICING_REGIONS.into_iter().filter(|region| *region != "global") {
			if multipliers.iter().any(|multiplier| multiplier.applies_to(Some(region)) != multiplier.applies_to(None)) {
				vendors.entry(vendor.clone()).or_default().push(region);
			}
		}
	}
	for regions in vendors.values_mut() {
		regions.sort_by_key(|region| omniference::catalog::PRICING_REGIONS.iter().position(|known| known == region));
		regions.dedup();
	}
	vendors
});

/// The regions besides `global` that change the catalog price of `vendor`; empty for a vendor priced the same everywhere.
#[must_use]
pub fn pricing_regions(vendor: Option<&str>) -> &'static [&'static str] {
	vendor.and_then(|vendor| REGIONAL_VENDORS.get(vendor)).map_or(&[], Vec::as_slice)
}

/// Every vendor with regional prices and the regions that change them.
#[cfg(test)]
#[must_use]
pub fn regional_vendors() -> &'static std::collections::BTreeMap<String, Vec<&'static str>> {
	&REGIONAL_VENDORS
}

/// Whether an optional pricing region changes the price of `vendor`, the vendor the provider is priced by; `global`
/// and no region always do.
#[must_use]
pub fn valid_region(region: Option<&str>, vendor: Option<&str>) -> bool {
	region.is_none_or(|region| region == "global" || pricing_regions(vendor).contains(&region))
}

/// Header names that carry a credential; Google credentials refuse a request that already has one.
pub const AUTH_HEADERS: [&str; 4] = ["authorization", "x-goog-api-key", "x-api-key", "api-key"];

/// Whether the server's Google credentials may be sent to `base_url`: only Google Cloud hosts over https
/// (`*.googleapis.com` and dedicated Vertex endpoints under `*.vertexai.goog`), so a provider can never hand the
/// server's access token to another host.
#[must_use]
pub fn google_auth_allowed(base_url: &str, extra_headers: &Value) -> bool {
	let host_ok = reqwest::Url::parse(base_url).is_ok_and(|url| {
		url.scheme() == "https" && url.host_str().is_some_and(|host| [".googleapis.com", ".vertexai.goog"].iter().any(|suffix| host.ends_with(suffix)))
	});
	let headers_ok = extra_headers.as_object().is_none_or(|headers| headers.keys().all(|name| !AUTH_HEADERS.contains(&name.to_ascii_lowercase().as_str())));
	host_ok && headers_ok
}

#[derive(Deserialize)]
struct AwsKeys {
	access_key_id: String,
	secret_access_key: String,
}

/// Whether optional AWS credentials fit the provider: well formed, only for Bedrock, never with Google credentials
/// and signed for the region the base URL names.
#[must_use]
pub fn valid_aws(kind: &ProviderKind, google_auth: bool, base_url: &str, aws: Option<&AwsRequest>) -> bool {
	aws.is_none_or(|aws| *kind == ProviderKind::Bedrock && !google_auth && aws.is_valid() && aws_region_fits(base_url, &aws.region))
}

/// Whether `SigV4` requests signed for `region` are accepted by `base_url`: a `bedrock-runtime` host must name the same
/// region; other hosts are not checked.
#[must_use]
pub fn aws_region_fits(base_url: &str, region: &str) -> bool {
	reqwest::Url::parse(base_url).is_ok_and(|url| {
		let labels: Vec<&str> = url.host_str().unwrap_or_default().split('.').collect();
		match labels.as_slice() {
			[service, host_region, "amazonaws", "com"] if service.starts_with("bedrock-runtime") => *host_region == region,
			_ => true,
		}
	})
}

/// Why a stored provider could not be turned into an Omniference config.
#[derive(Debug, thiserror::Error)]
pub enum ProviderConfigError {
	#[error("Failed to decrypt provider credential: {0}")]
	Credential(#[from] crate::utils::encryption::EncryptionError),
	#[error("{0}")]
	GoogleAuth(String),
	#[error("Failed to read AWS credentials")]
	Aws,
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Provider {
	pub id: Uuid,
	pub owner_id: Option<Uuid>,
	pub kind: ProviderKind,
	pub name: String,
	pub base_url: String,
	pub api_key: Option<String>,
	pub extra_headers: Json<Value>,
	pub is_enabled: bool,
	pub reported_cost: Option<Json<ProviderReportedCost>>,
	pub protocols: Json<Vec<Protocol>>,
	pub paths: Json<ProviderPaths>,
	pub chat_protocol: Option<Protocol>,
	pub vendor: Option<String>,
	pub models: Option<Json<Vec<FixedModel>>>,
	pub google_auth: bool,
	pub region: Option<String>,
	pub aws_region: Option<String>,
	pub aws_credentials: Option<String>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProviderSlim {
	pub id: Uuid,
	pub name: String,
	pub kind: ProviderKind,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct ProviderBillingConnection {
	pub credential: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ProviderBillingMetric {
	pub metric_kind: ProviderBillingMetricKind,
	pub currency: String,
	pub period_start: Option<DateTime<Utc>>,
	pub period_end: Option<DateTime<Utc>>,
	pub limit_amount: Option<Decimal>,
	pub spent_amount: Option<Decimal>,
	pub remaining_amount: Option<Decimal>,
	pub is_hard_limit: bool,
	pub thresholds: Vec<Decimal>,
	pub details: Value,
	pub fetched_at: DateTime<Utc>,
}

#[derive(Debug, sqlx::FromRow)]
pub(crate) struct ProviderBillingOverviewRow {
	pub provider_id: Uuid,
	pub provider_kind: ProviderKind,
	pub credential: Option<String>,
	pub has_provider_api_key: bool,
	pub last_status: Option<String>,
	pub last_error_code: Option<String>,
	pub last_synced_at: Option<DateTime<Utc>>,
	pub metric_kind: Option<String>,
	pub currency: Option<String>,
	pub period_start: Option<DateTime<Utc>>,
	pub period_end: Option<DateTime<Utc>>,
	pub limit_amount: Option<Decimal>,
	pub spent_amount: Option<Decimal>,
	pub remaining_amount: Option<Decimal>,
	pub is_hard_limit: Option<bool>,
	pub thresholds: Option<Value>,
	pub fetched_at: Option<DateTime<Utc>>,
}

impl BaseType for Provider {}

impl Provider {
	/// The vendor Omniference prices and profiles this provider by: the admin's choice, else its kind's.
	#[must_use]
	pub fn vendor_slug(&self) -> Option<String> {
		self.vendor.clone().or_else(|| self.kind.catalog_slug())
	}

	/// Whether its pricing region is one its vendor prices by, the vendor resolved from its host included.
	#[must_use]
	pub fn region_fits(&self) -> bool {
		valid_region(self.region.as_deref(), crate::ai::priced_vendor(&self.kind, &self.base_url, self.vendor.as_deref()).as_deref())
	}

	/// The stored AWS credentials, decrypted, for a provider that signs requests with `SigV4`.
	///
	/// # Errors
	/// Returns `ProviderConfigError` when the stored credentials cannot be decrypted or read.
	pub fn aws(&self) -> Result<Option<omniference::types::AwsCredentials>, ProviderConfigError> {
		let (Some(region), Some(stored)) = (&self.aws_region, &self.aws_credentials) else {
			return Ok(None);
		};
		let keys: AwsKeys = serde_json::from_str(&crate::utils::encryption::decrypt_api_key(stored)?).map_err(|_| ProviderConfigError::Aws)?;
		Ok(Some(omniference::types::AwsCredentials {
			region: region.clone(),
			access_key_id: keys.access_key_id,
			secret_access_key: keys.secret_access_key,
			session_token: None,
		}))
	}

	/// The upstream ID a request for the stored `model_id` (`provider/model`) must send when the provider has a fixed
	/// model list, which Omniference sends as given; `None` for a discovered provider, whose adapter strips the prefix.
	#[must_use]
	pub fn fixed_upstream_id<'a>(&'a self, model_id: &'a str) -> Option<&'a str> {
		let models = self.models.as_deref()?;
		let public_id = model_id
			.split_at_checked(self.name.len())
			.filter(|(prefix, _)| prefix.eq_ignore_ascii_case(&self.name))
			.and_then(|(_, rest)| rest.strip_prefix('/'))
			.unwrap_or(model_id);
		Some(upstream_model_id(Some(models), public_id))
	}
}
