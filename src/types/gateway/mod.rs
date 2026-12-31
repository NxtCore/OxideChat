mod admin;
mod admin_audit;
mod admin_keys;
mod admin_teams;
mod admission;
mod body;
pub mod cache;
mod config_file;
pub(crate) mod estimate;
mod form;
mod keys;
mod keys_repository;
mod limiter;
mod policy;
mod preset;
mod prompt_fields;
mod repository;

pub use admin::*;
pub use admission::*;
pub(crate) use body::ReservedBody;
pub use cache::{CachedCredential, GatewayCache};
pub use config_file::ManagedTeamGateway;
pub use estimate::{GatewayEstimate, MediaKind, image_estimate, knowledge_estimate};
pub use form::{GatewayForm, GatewayFormError};
pub use keys::*;
pub use limiter::*;
pub use policy::*;
pub use preset::GatewayPreset;
pub use prompt_fields::{PromptFields, RoutingField};

use crate::types::{BudgetAdmission, BudgetError, BudgetSubject, RequestLogAbort, RequestLogContext, RequestLogOwner, RequestLogTrace, TokenEstimate};
use axum::body::Body;
use axum::http::HeaderValue;
use axum::response::Response;
use chrono::{DateTime, Utc};
use omniference::types::providers::OpenAIModel;
use omniference::types::{DiscoveredModel, Modality, ModelCapabilities, ProviderKind as OmniProviderKind};
use sqlx::types::Json;
use std::sync::Arc;
use uuid::Uuid;

/// Scope required to list models through the inference gateway.
pub const INFERENCE_READ_SCOPE: &str = "inference:read";
/// Scope required to run inference through the gateway.
pub const INFERENCE_WRITE_SCOPE: &str = "inference:write";
/// Request metadata key carrying the limiter reservation id to usage reporting.
pub const RESERVATION_METADATA_KEY: &str = "oxide_reservation_id";
/// Request metadata key carrying the budget reservation id to usage reporting.
pub const BUDGET_RESERVATION_METADATA_KEY: &str = "oxide_budget_reservation_id";
/// Request metadata key carrying the public gateway model id to usage reporting.
pub const PUBLIC_MODEL_METADATA_KEY: &str = "oxide_public_model_id";
/// Request metadata key carrying the resolved provider id so cost persistence avoids a DB lookup.
pub const PROVIDER_ID_METADATA_KEY: &str = "oxide_provider_id";
/// Request metadata key carrying the resolved provider kind so routing middleware avoids a DB lookup.
pub const PROVIDER_KIND_METADATA_KEY: &str = "oxide_provider_kind";
/// Response header set when a warning budget is exhausted.
pub const BUDGET_WARNING_HEADER: &str = "x-oxide-budget-warning";
/// Response header naming the authenticated API key.
pub const API_KEY_ID_HEADER: &str = "x-oxide-api-key-id";
/// Response header naming the authenticated API key's team.
pub const TEAM_ID_HEADER: &str = "x-oxide-team-id";
/// Response header carrying the concurrency limit.
pub const CONCURRENT_LIMIT_HEADER: &str = "x-oxide-concurrent-limit";
/// Response header carrying the remaining concurrency.
pub const CONCURRENT_REMAINING_HEADER: &str = "x-oxide-concurrent-remaining";

// Request Types

/// Query of the gateway model listing.
#[derive(Debug, Default, serde::Deserialize)]
pub struct GatewayModelsQuery {
	/// Keeps models of this primary type (`chat`, `embedding`, ...), one of [`omniference::types::MODEL_TYPES`].
	#[serde(rename = "type")]
	pub model_type: Option<String>,
}

/// Request body for session-authenticated Developer Playground chat completions.
#[derive(Debug, serde::Deserialize)]
pub struct PlaygroundChatRequest {
	/// Selected API key whose team access, limits, budgets, and logs govern the request.
	pub key_id: Uuid,
	/// OpenAI-compatible chat completion payload.
	pub request: omniference::types::providers::openai::OpenAIChatRequest,
}

// Response Types

/// Enabled provider model exposed through the OpenAI-compatible gateway.
#[derive(Debug, sqlx::FromRow)]
pub struct GatewayProviderModel {
	pub provider_name: String,
	pub model_id: String,
	pub created_at: DateTime<Utc>,
	pub capabilities: Json<Vec<String>>,
	pub output_modalities: Json<Vec<String>>,
}

/// Public gateway id of a stored model.
///
/// Discovered models already carry their provider prefix, so the stored id is
/// returned unchanged; ids without the prefix get it added.
#[must_use]
pub fn public_model_id(provider_name: &str, model_id: &str) -> String {
	let provider = provider_name.to_ascii_lowercase();
	match model_id.split_once('/') {
		Some((prefix, _)) if prefix.eq_ignore_ascii_case(&provider) => model_id.to_string(),
		_ => format!("{provider}/{model_id}"),
	}
}

impl From<GatewayProviderModel> for OpenAIModel {
	fn from(model: GatewayProviderModel) -> Self {
		let model_type = model_type(&model.capabilities.0, &model.output_modalities.0);
		Self {
			id: public_model_id(&model.provider_name, &model.model_id),
			object: Some("model".to_string()),
			created: Some(model.created_at.timestamp().max(0) as u64),
			owned_by: Some(model.provider_name),
			model_type: Some(model_type.to_string()),
			capabilities: model.capabilities.0,
			reasoning_budget: None,
		}
	}
}

/// The primary kind Omniference reports for a model with these stored capabilities and output
/// modalities (`chat`, `embedding`, `transcription`, ...), one of [`omniference::types::MODEL_TYPES`].
///
/// Like Omniference's discovery, an embeddings or image output modality adds its capability, so an
/// admin's modality override changes the type too.
#[must_use]
pub fn model_type(capabilities: &[String], output_modalities: &[String]) -> &'static str {
	let output_modalities: Vec<Modality> = output_modalities.iter().filter_map(|code| Modality::from_code(code)).collect();
	let mut capabilities: Vec<ModelCapabilities> = capabilities.iter().filter_map(|code| ModelCapabilities::from_code(code)).collect();
	for (modality, capability) in [(Modality::Embeddings, ModelCapabilities::Embeddings), (Modality::Image, ModelCapabilities::ImageGeneration)] {
		if output_modalities.contains(&modality) && !capabilities.contains(&capability) {
			capabilities.push(capability);
		}
	}
	DiscoveredModel {
		source_model: None,
		id: String::new(),
		name: String::new(),
		provider_name: String::new(),
		provider_kind: OmniProviderKind::OpenAICompat,
		input_modalities: Vec::new(),
		output_modalities,
		context_length: None,
		max_tokens: None,
		capabilities,
		pricing: None,
		reasoning_budget: None,
		chat_protocol: None,
		image: None,
	}
	.model_type()
}

// Internal Types

/// Stored gateway API-key and team data used during authentication.
#[derive(Clone, Debug, sqlx::FromRow)]
pub struct GatewayCredential {
	pub key_id: Uuid,
	pub user_id: Option<Uuid>,
	pub team_id: Uuid,
	pub secret_hash: String,
	pub scopes: Json<Vec<String>>,
	pub key_enabled: bool,
	pub expires_at: Option<DateTime<Utc>>,
	pub revoked_at: Option<DateTime<Utc>>,
	pub last_used_at: Option<DateTime<Utc>>,
	pub is_member: bool,
	pub owner_disabled: bool,
	pub team_enabled: bool,
	pub admin_disabled: bool,
	pub team_rules: Json<Vec<GatewayRateRule>>,
	pub key_rules: Json<Vec<GatewayRateRule>>,
	pub team_concurrency: Option<i32>,
	pub key_concurrency: Option<i32>,
}

/// Authenticated identity and permissions associated with a gateway request.
#[derive(Clone, Debug)]
pub struct GatewayAuthContext {
	pub key_id: Uuid,
	pub user_id: Option<Uuid>,
	pub team_id: Uuid,
	pub scopes: Vec<String>,
	pub policy: Arc<GatewayRatePolicy>,
}

impl GatewayAuthContext {
	/// Returns whether this API key grants the requested scope.
	#[must_use]
	pub fn allows(&self, scope: &str) -> bool {
		self.scopes.iter().any(|candidate| candidate == "*" || candidate == scope)
	}

	#[must_use]
	/// The account request log rows for this key belong to.
	pub fn owner(&self) -> RequestLogOwner {
		RequestLogOwner {
			user_id: self.user_id,
			team_id: self.team_id,
			api_key_id: self.key_id,
		}
	}

	#[must_use]
	/// The identity whose budgets apply to this key's requests.
	pub fn budget_subject(&self) -> BudgetSubject {
		self.user_id.map_or_else(|| BudgetSubject::service_key(self.team_id, self.key_id), |user_id| BudgetSubject::user_key(user_id, self.key_id))
	}

	#[must_use]
	/// Builds the admission request for one route and token reservation.
	pub fn admission_request(&self, route: GatewayRoute, tokens: u64) -> GatewayAdmissionRequest {
		GatewayAdmissionRequest {
			team_id: self.team_id,
			key_id: self.key_id,
			policy: Arc::clone(&self.policy),
			route_class: route.class,
			tokens,
		}
	}
}

/// Pre-resolved effective pricing attached to cached gateway models.
#[derive(Clone, Debug)]
pub struct CachedModelPricing {
	pub pricing: Option<Arc<omniference::catalog::ModelPricing>>,
	pub is_free: bool,
}

/// Model authorized for gateway inference.
#[derive(Debug)]
pub struct GatewayInference {
	pub model_id: Uuid,
	pub provider_id: Uuid,
	pub provider_kind: crate::types::providers::ProviderKind,
	pub override_pricing: Option<serde_json::Value>,
	pub cached_pricing: Option<CachedModelPricing>,
	pub engine_model_id: String,
	pub public_model_id: String,
	pub provider_name: String,
	pub max_output_tokens: Option<u32>,
	pub context_length: Option<u32>,
	pub budget: BudgetAdmission,
	pub preset: Option<GatewayPreset>,
	/// The gateway model the client asked for; `public_model_id` is then its name and the rest its chosen target.
	pub gateway: Option<crate::types::GatewayModelChoice>,
	/// The admitted request's token estimate, which fallback attempts reserve again for their own model.
	pub estimate: TokenEstimate,
	/// The estimate for one output token per choice, when only the model bounds the output, and what the request asks for
	/// under a name not every server knows.
	pub uncapped: Option<(TokenEstimate, u64)>,
}

impl GatewayInference {
	#[must_use]
	/// Id of the budget reservation to report usage against, if one was made.
	pub fn budget_reservation_id(&self) -> Option<Uuid> {
		self.budget.reservation.as_ref().map(|reservation| reservation.id)
	}

	/// The target this request points at now, as fallback reports the one that answered.
	#[must_use]
	pub fn served(&self) -> crate::types::ServedTarget {
		crate::types::ServedTarget {
			model_id: self.model_id,
			provider_name: self.provider_name.clone(),
			engine_model_id: self.engine_model_id.clone(),
			budget_warn: self.budget.warn,
		}
	}

	/// Names the gateway model target that answered instead of the admitted one, for the response header and logs.
	pub fn serve_from(&mut self, served: crate::types::ServedTarget) {
		self.model_id = served.model_id;
		self.provider_name = served.provider_name;
		self.engine_model_id = served.engine_model_id;
		self.budget.warn = served.budget_warn;
	}

	/// Takes the model, provider and limits of `resolved`, another target of the same gateway model.
	pub fn target(&mut self, resolved: GatewayInference) {
		self.model_id = resolved.model_id;
		self.provider_id = resolved.provider_id;
		self.provider_kind = resolved.provider_kind;
		self.override_pricing = resolved.override_pricing;
		self.cached_pricing = resolved.cached_pricing;
		self.engine_model_id = resolved.engine_model_id;
		self.provider_name = resolved.provider_name;
		self.max_output_tokens = resolved.max_output_tokens;
		self.context_length = resolved.context_length;
	}

	#[must_use]
	/// Adds the budget warning header and ties the budget reservation to the response body.
	///
	/// A successful streaming response dropped before its body ends is logged as interrupted.
	pub fn finish(self, mut response: Response, scope: &GatewayRequestScope<'_>) -> Response {
		if self.budget.warn {
			response.headers_mut().insert(BUDGET_WARNING_HEADER, HeaderValue::from_static("exceeded"));
		}
		if let Ok(served) = HeaderValue::from_str(&public_model_id(&self.provider_name, &self.engine_model_id)) {
			response.headers_mut().insert(crate::types::SERVED_MODEL_HEADER, served);
		}
		let abort_log = (scope.streaming && response.status().is_success()).then(|| RequestLogAbort::new(scope.db, &scope.inference_trace(&self)));
		let (parts, body) = response.into_parts();
		let mut body = ReservedBody::new(body, self.budget.reservation);
		if let Some(abort_log) = abort_log {
			body = body.with_abort_log(abort_log);
		}
		Response::from_parts(parts, Body::new(body))
	}
}

/// Request-scoped inputs shared by every outcome of one gateway inference request.
#[derive(Clone, Copy)]
pub struct GatewayRequestScope<'a> {
	pub db: &'a sqlx::PgPool,
	pub context: &'a GatewayAuthContext,
	pub log: RequestLogContext,
	pub usage_type: &'static str,
	pub streaming: bool,
	pub responses: ResponsesScope,
}

/// What a Responses request needs of the target it runs on.
#[derive(Clone, Copy, Default)]
pub struct ResponsesScope {
	/// The provider that keeps the response or conversation it continues.
	pub keeper: Option<Uuid>,
	/// Whether it asks to run on in the background.
	pub background: bool,
}

impl GatewayRequestScope<'_> {
	#[must_use]
	/// Describes this request for its log row, naming the model when it is known.
	pub fn trace<'b>(&self, public_model_id: &'b str, model_id: Option<Uuid>, provider: Option<&'b str>) -> RequestLogTrace<'b> {
		RequestLogTrace {
			context: self.log,
			owner: self.context.owner(),
			request_type: self.usage_type,
			public_model_id,
			model_id,
			provider,
			streaming: self.streaming,
			preset_id: None,
			gateway_model_id: None,
		}
	}

	#[must_use]
	/// Describes this request for its log row using a resolved model.
	pub fn inference_trace<'b>(&self, inference: &'b GatewayInference) -> RequestLogTrace<'b> {
		let mut trace = self.trace(&inference.public_model_id, Some(inference.model_id), Some(&inference.provider_name));
		trace.preset_id = inference.preset.as_ref().map(|preset| preset.id);
		trace.gateway_model_id = inference.gateway.as_ref().map(|gateway| gateway.id);
		trace
	}
}

/// Shared inputs for one gateway inference run.
pub struct GatewayRun<'a> {
	pub scope: GatewayRequestScope<'a>,
	pub reservation_id: Uuid,
}

/// Failures produced while authenticating a gateway credential.
#[derive(Debug, thiserror::Error)]
pub enum GatewayAuthError {
	/// The token, key state, team membership, or expiry is invalid.
	#[error("invalid_api_key")]
	Invalid,
	/// Credential storage or password verification is unavailable.
	#[error("gateway_auth_unavailable")]
	Unavailable,
}

/// An authentication failure and, when the key's secret verified, the key's owner.
#[derive(Debug)]
pub struct GatewayAuthFailure {
	pub error: GatewayAuthError,
	pub owner: Option<RequestLogOwner>,
}

impl From<GatewayAuthError> for GatewayAuthFailure {
	fn from(error: GatewayAuthError) -> Self {
		Self { error, owner: None }
	}
}

/// Failures produced while authorizing a model for gateway inference.
#[derive(Debug, thiserror::Error)]
pub enum GatewayModelAccessError {
	/// No unique accessible provider model matched the requested identifier.
	#[error("gateway_model_not_found")]
	NotFound,
	/// No target of the gateway model has a provider with the requested route.
	#[error("gateway_route_unserved")]
	Unserved,
	/// Another provider than the model's keeps the response, conversation or video the request continues.
	#[error("gateway_object_elsewhere")]
	Elsewhere,
	/// A blocking budget has reached its configured amount.
	#[error("gateway_budget_exceeded")]
	BudgetExceeded,
	/// Budget enforcement could not run.
	#[error("gateway_budget_unavailable")]
	BudgetUnavailable,
	/// Model or budget policy storage could not be queried.
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

impl From<BudgetError> for GatewayModelAccessError {
	fn from(error: BudgetError) -> Self {
		match error {
			BudgetError::Exceeded => Self::BudgetExceeded,
			BudgetError::Unavailable => Self::BudgetUnavailable,
			BudgetError::Database(error) => Self::Database(error),
		}
	}
}
