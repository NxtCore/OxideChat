//! Base endpoint handler.
//!
//! Returns application base data including translations.

use crate::i18n::I18n;
use crate::types::oauth::OAuthProvider;
use crate::types::providers::ProviderKind;
use crate::types::rag::RagConfig;
use crate::types::{AppError, BaseResponse, ChatProviderSelectorResponse, EffectiveProviderRouting, InstanceResponse, JobState, RagStatus, RequestContext, Role, User, json_ok};
use crate::utils::response::{ResponseBody, ResponseBuilder};
use axum::extract::{Extension, State};
use axum::response::{IntoResponse, Response};
use std::sync::Arc;

/// GET /api/v1/health
///
/// Liveness probe — responds the moment the TCP listener binds, no DB access.
pub async fn health() -> impl IntoResponse {
	ResponseBuilder::new(ResponseBody::Json(serde_json::json!({"status": "ok"}))).build()
}

/// GET /api/v1/base
///
/// Returns base application data including translations and setup status. Works without a session.
///
/// # Errors
///
/// Returns 500 if the database query fails.
pub async fn get_base(State(state): State<Arc<JobState>>, Extension(RequestContext { user }): Extension<RequestContext>) -> Result<Response, AppError> {
	let needs_setup = !User::any_exist(&state.db).await.map_err(AppError::database)?;

	let selector_enabled = match &user {
		Some(user) => EffectiveProviderRouting::for_user(&state.db, &user.id).await.map_err(AppError::database)?.selector_enabled,
		None => EffectiveProviderRouting::installation().selector_enabled,
	};

	let roles = match user {
		Some(_) => Role::list_all(&state.db).await.unwrap_or_else(|e| {
			tracing::warn!(error = %e, "failed to list roles");
			vec![]
		}),
		None => vec![],
	};

	let config = crate::config::Config::get();
	json_ok(BaseResponse {
		i18n: I18n::get().all(),
		language: crate::i18n::Language::current().as_str().to_string(),
		default_language: config.language().as_str().to_string(),
		needs_setup,
		oauth_providers: OAuthProvider::list_enabled(&state.db).await.map_err(AppError::database)?.iter().map(OAuthProvider::to_public).collect(),
		roles,
		provider_routing: config.provider_routing(),
		chat_provider_selector: ChatProviderSelectorResponse {
			enabled: selector_enabled,
			provider_kinds: ProviderKind::UPSTREAM_ROUTING.to_vec(),
		},
		default_model_id: config.default_model_id(),
		default_theme: config.default_theme(),
		instance: InstanceResponse {
			name: config.instance_name(),
			icon_id: config.instance_icon_id(),
		},
		title_generation: config.title_generation(),
		subagents: config.subagents(),
		registration: config.registration(),
		storage: config.storage(),
		attachments: config.attachments(),
		rag: RagStatus {
			enabled: RagConfig::enabled(&state.db).await.map_err(AppError::database)?,
		},
	})
}
