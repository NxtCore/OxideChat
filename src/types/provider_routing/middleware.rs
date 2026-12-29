use super::{EffectiveProviderRouting, ProviderRoutingError};
use crate::i18n::I18n;
use crate::types::JobState;
use crate::types::models::Model;
use crate::types::providers::ProviderKind;
use crate::types::rag::{KNOWLEDGE_CHAT_METADATA_KEY, ModelAccess, ModelTargets, RoutedModel};
use async_trait::async_trait;
use omniference::adapters::AdapterError;
use omniference::middleware::{ChatStream, Middleware, RequestHandler};
use omniference::types::{ChatRequestIR, ProviderRouting};
use serde_json::{Map, Value, json};
use sqlx::PgPool;
use std::collections::BTreeMap;
use std::sync::Arc;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// Restricts every request to a routing provider kind to the upstream providers its subject may use, and every request
/// of a chat holding knowledge excerpts to the models and providers those knowledge bases allow.
///
/// The subject comes from the request's `oxide_*` metadata: a gateway request carries the key's team,
/// web chat carries the user, whose teams are combined, and its chat.
pub struct ProviderRoutingMiddleware {
	state: Arc<JobState>,
}

impl ProviderRoutingMiddleware {
	#[must_use]
	pub fn new(state: Arc<JobState>) -> Self {
		Self { state }
	}

	async fn routing_for(&self, request: &ChatRequestIR) -> anyhow::Result<Option<ProviderRouting>> {
		let current = request.provider_routing.clone();
		let Some(model_id) = metadata_uuid(&request.metadata, "oxide_model_id") else {
			return Ok(current);
		};
		let pool = &self.state.db;
		let kind = match request.metadata.get(crate::types::PROVIDER_KIND_METADATA_KEY).and_then(|value| parse_provider_kind(value)) {
			Some(kind) => Some(kind),
			None => Model::provider_kind(pool, &model_id).await?,
		};
		let Some(kind) = kind.filter(ProviderKind::routes_upstream) else {
			return Ok(current);
		};
		let policy = policy_for(pool, &request.metadata).await?;
		policy.restrict(&kind, current).map_err(|error| not_allowed(&error).into())
	}

	/// Refuses a model the chat's knowledge bases don't allow, and narrows routing providers to their upstream providers.
	async fn knowledge_routing(&self, request: &ChatRequestIR) -> anyhow::Result<Option<ProviderRouting>> {
		let current = request.provider_routing.clone();
		let Some(chat_id) = metadata_uuid(&request.metadata, KNOWLEDGE_CHAT_METADATA_KEY) else {
			return Ok(current);
		};
		let pool = &self.state.db;
		let targets = ModelTargets::for_chat(pool, &chat_id).await?;
		if targets.iter().all(ModelTargets::is_unrestricted) {
			return Ok(current);
		}
		let model = match metadata_uuid(&request.metadata, "oxide_model_id") {
			Some(model_id) => RoutedModel::find(pool, &model_id).await?,
			None => None,
		};
		let Some(model) = model else {
			return Err(knowledge_not_allowed().into());
		};
		match ModelTargets::decide_all(&targets, &model) {
			ModelAccess::Allowed => Ok(current),
			ModelAccess::Denied => Err(knowledge_not_allowed().into()),
			ModelAccess::Upstream(allowed) => narrow(current, &allowed).ok_or_else(|| knowledge_not_allowed().into()),
		}
	}
}

/// Keeps a routing to the `allowed` upstream providers; `None` when the request names only others.
pub(crate) fn narrow(routing: Option<ProviderRouting>, allowed: &[String]) -> Option<Option<ProviderRouting>> {
	let mut routing = routing.unwrap_or_default();
	let only = match routing.only.take().filter(|only| !only.is_empty()) {
		Some(only) => super::intersect(&only, allowed),
		None => allowed.to_vec(),
	};
	if only.is_empty() {
		return None;
	}
	routing.order = routing
		.order
		.take()
		.map(|order| {
			let mut narrowed: Vec<String> = Vec::with_capacity(order.len());
			for slug in order.iter().flat_map(|slug| super::intersect(std::slice::from_ref(slug), &only)) {
				if !narrowed.contains(&slug) {
					narrowed.push(slug);
				}
			}
			narrowed
		})
		.filter(|order| !order.is_empty());
	routing.only = Some(only);
	Some(Some(routing))
}

fn knowledge_not_allowed() -> AdapterError {
	AdapterError::Forbidden {
		code: "knowledge_model_not_allowed".to_string(),
		message: I18n::get().translate("chat.errors.knowledge_model_not_allowed", &None),
	}
}

#[async_trait]
impl Middleware for ProviderRoutingMiddleware {
	async fn handle(&self, mut request: ChatRequestIR, cancel: CancellationToken, next: &dyn RequestHandler) -> anyhow::Result<ChatStream> {
		request.provider_routing = self.routing_for(&request).await?;
		request.provider_routing = self.knowledge_routing(&request).await?;
		next.handle(request, cancel).await
	}
}

/// The routing policy of a request's subject: its key's team, else its user's teams, else the installation.
async fn policy_for(pool: &PgPool, metadata: &BTreeMap<String, String>) -> Result<EffectiveProviderRouting, sqlx::Error> {
	match (metadata_uuid(metadata, "oxide_team_id"), metadata_uuid(metadata, "oxide_user_id")) {
		(Some(team_id), _) => EffectiveProviderRouting::for_team(pool, &team_id).await,
		(None, Some(user_id)) => EffectiveProviderRouting::for_user(pool, &user_id).await,
		(None, None) => Ok(EffectiveProviderRouting::installation()),
	}
}

pub(crate) async fn image_routing_request(pool: &PgPool, kind: &ProviderKind, metadata: &BTreeMap<String, String>) -> Result<Option<Map<String, Value>>, AdapterError> {
	let field = image_routing_field(pool, kind, metadata, &Map::new()).await?;
	Ok(field.map(|(name, value)| Map::from_iter([(name.to_owned(), value)])))
}

/// The field an image request to a provider of `kind` must carry so it only reaches the upstream providers its subject
/// may use, by name; `None` when no allowlist applies. Image requests do not pass the middleware. `fields` are the
/// client's own, whose choice is kept as far as it is allowed: `OpenRouter`'s `provider` object (its JSON text in a
/// multipart form), or Cortecs' `allowed_providers`.
///
/// # Errors
///
/// Returns the refusal to answer with, or an internal error when the policy cannot be loaded.
pub async fn image_routing_field(
	pool: &PgPool,
	kind: &ProviderKind,
	metadata: &BTreeMap<String, String>,
	fields: &Map<String, Value>,
) -> Result<Option<(&'static str, Value)>, AdapterError> {
	if !kind.routes_upstream() {
		return Ok(None);
	}
	let policy = policy_for(pool, metadata).await.map_err(|error| {
		tracing::error!(%error, "failed to load the provider allowlist of an image request");
		AdapterError::Internal("provider allowlist unavailable".to_string())
	})?;
	if !policy.is_restricted(kind) {
		return Ok(None);
	}
	let restrict = |requested| Ok::<_, AdapterError>(policy.restrict(kind, requested).map_err(|error| not_allowed(&error))?.unwrap_or_default());
	match kind {
		ProviderKind::Openrouter => {
			let mut field = match fields.get("provider") {
				Some(Value::String(text)) => serde_json::from_str(text).unwrap_or_default(),
				Some(Value::Object(field)) => field.clone(),
				_ => Map::new(),
			};
			let routing = restrict(serde_json::from_value(Value::Object(field.clone())).ok())?;
			field.retain(|key, _| !["order", "only"].iter().any(|name| key.eq_ignore_ascii_case(name)));
			field.insert("only".to_string(), json!(routing.only));
			if let Some(order) = routing.order {
				field.insert("order".to_string(), json!(order));
			}
			Ok(Some(("provider", Value::Object(field))))
		}
		ProviderKind::Cortecs => {
			let only = match fields.get(CORTECS_ALLOWED_PROVIDERS) {
				Some(Value::Array(slugs)) => slugs.iter().filter_map(|slug| slug.as_str().map(str::to_owned)).collect(),
				Some(Value::String(slug)) => vec![slug.clone()],
				_ => Vec::new(),
			};
			let routing = restrict((!only.is_empty()).then(|| ProviderRouting {
				only: Some(only),
				..ProviderRouting::default()
			}))?;
			Ok(Some((CORTECS_ALLOWED_PROVIDERS, json!(routing.only))))
		}
		_ => Err(not_allowed(&ProviderRoutingError::NoneAllowed)),
	}
}

/// Refuses a request that cannot carry its subject's upstream provider allowlist, such as a token count.
///
/// # Errors
///
/// Returns the refusal when an allowlist applies to `kind`, or an internal error when the policy cannot be loaded.
pub async fn refuse_restricted_upstream(pool: &PgPool, kind: &ProviderKind, metadata: &BTreeMap<String, String>) -> Result<(), AdapterError> {
	if !kind.routes_upstream() {
		return Ok(());
	}
	let policy = policy_for(pool, metadata).await.map_err(|error| {
		tracing::error!(%error, "failed to load the provider allowlist of a request outside the middleware");
		AdapterError::Internal("provider allowlist unavailable".to_string())
	})?;
	if policy.is_restricted(kind) {
		return Err(AdapterError::Forbidden {
			code: "provider_not_allowed".to_string(),
			message: I18n::get().translate("gateway.errors.provider_unrestrictable", &None),
		});
	}
	Ok(())
}

/// Cortecs' list of the upstream providers a request may reach.
const CORTECS_ALLOWED_PROVIDERS: &str = "allowed_providers";

fn metadata_uuid(metadata: &BTreeMap<String, String>, key: &str) -> Option<Uuid> {
	metadata.get(key).and_then(|value| Uuid::parse_str(value).ok())
}

fn parse_provider_kind(value: &str) -> Option<ProviderKind> {
	match value {
		"OPENAI" => Some(ProviderKind::Openai),
		"OPENAI_COMPAT" => Some(ProviderKind::OpenaiCompat),
		"OPENROUTER" => Some(ProviderKind::Openrouter),
		"ANTHROPIC" => Some(ProviderKind::Anthropic),
		"GOOGLE" => Some(ProviderKind::Google),
		"CUSTOM" => Some(ProviderKind::Custom),
		"CORTECS" => Some(ProviderKind::Cortecs),
		"MISTRAL" => Some(ProviderKind::Mistral),
		"BEDROCK" => Some(ProviderKind::Bedrock),
		_ => None,
	}
}

/// The translation key of a refused routing.
#[must_use]
pub(crate) const fn not_allowed_key(error: &ProviderRoutingError) -> &'static str {
	match error {
		ProviderRoutingError::NotAllowed(_) => "chat.errors.provider_not_allowed",
		ProviderRoutingError::NoneAllowed => "chat.errors.no_provider_allowed",
	}
}

/// The error a refused request is answered with: an HTTP 403 in the `OpenAI` error format.
fn not_allowed(error: &ProviderRoutingError) -> AdapterError {
	AdapterError::Forbidden {
		code: "provider_not_allowed".to_string(),
		message: I18n::get().translate(not_allowed_key(error), &None),
	}
}
