use super::{GatewayInference, GatewayRun, MediaKind, request_metadata};
use crate::types::{JobState, image_routing_field};
use omniference::adapters::AdapterError;
use omniference::skins::SkinRequestMetadata;
use serde_json::{Map, Value};
use uuid::Uuid;

/// The request field that keeps an image request to the allowed upstream providers, by name.
pub type RoutingField = (&'static str, Value);

/// What the guard and the provider allowlist read from an image request, which skips the engine's middlewares.
pub struct ImageFields {
	prompt: String,
	fields: Map<String, Value>,
}

impl ImageFields {
	/// The fields of an image request; `None` for every other kind.
	#[must_use]
	pub fn of(kind: MediaKind, fields: &Map<String, Value>) -> Option<Self> {
		matches!(kind, MediaKind::Image { .. }).then(|| Self {
			prompt: fields.get("prompt").and_then(Value::as_str).unwrap_or_default().to_owned(),
			fields: ["provider", "allowed_providers"].iter().filter_map(|name| Some(((*name).to_owned(), fields.get(*name)?.clone()))).collect(),
		})
	}

	/// Checks the prompt once, before any target is tried, like the guard in front of a chat's fallback: its refusal
	/// answers the request.
	///
	/// # Errors
	///
	/// Returns the refusal to answer with.
	pub async fn check(&self, run: &GatewayRun<'_>, inference: &GatewayInference) -> Result<(), AdapterError> {
		let SkinRequestMetadata(metadata) = request_metadata(run, inference);
		match crate::ai::guard() {
			Some(guard) => guard.check_image_prompt(&self.prompt, &metadata).await,
			None => Ok(()),
		}
	}

	/// The routing field to send to the target of `inference`. A target other than the `admitted` one is checked by the
	/// guard rules assigned to it first.
	///
	/// # Errors
	///
	/// Returns why this target may not take the request; another one still may.
	pub async fn admit(&self, state: &JobState, run: &GatewayRun<'_>, inference: &GatewayInference, admitted: &Uuid) -> Result<Option<RoutingField>, AdapterError> {
		let SkinRequestMetadata(metadata) = request_metadata(run, inference);
		if inference.model_id != *admitted
			&& let Some(guard) = crate::ai::guard()
		{
			guard.check_image_target(&self.prompt, &metadata).await?;
		}
		image_routing_field(&state.db, &inference.provider_kind, &metadata, &self.fields).await
	}
}
