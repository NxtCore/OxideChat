//! Base endpoint handler.
//!
//! Returns application base data including translations.

use crate::i18n::{I18n, Language};
use crate::types::oauth::OAuthProvider;
use crate::types::providers::ProviderKind;
use crate::types::rag::RagConfig;
use crate::types::{AppError, BaseResponse, ChatProviderSelectorResponse, EffectiveProviderRouting, ImagesStatus, InstanceResponse, JobState, RagStatus, RequestContext, Role, User, json_ok};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::extract::{Extension, Path, Query, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use std::sync::Arc;

const I18N_VERSIONED_CACHE_CONTROL: &str = "public, max-age=3600, stale-while-revalidate=86400";
const I18N_UNVERSIONED_CACHE_CONTROL: &str = "public, no-cache";
const X_I18N_VERSION: HeaderName = HeaderName::from_static("x-i18n-version");

#[derive(Debug, Default, Deserialize)]
pub struct I18nLocaleQuery {
	pub v: Option<String>,
}

fn etag_matches(if_none_match: &str, etag: &str) -> bool {
	let target = etag.strip_prefix("W/").unwrap_or(etag).trim();
	if_none_match.split(',').any(|candidate| {
		let candidate = candidate.trim();
		candidate == "*" || candidate.strip_prefix("W/").unwrap_or(candidate).trim() == target
	})
}

/// GET /api/v1/i18n/{locale}
///
/// Returns the translation tree for a single locale with `ETag`, `X-I18n-Version`, and `Cache-Control` headers.
/// Versioned requests (`?v=<current_version>`) may be cached for an hour; unversioned or stale-version
/// requests require `ETag` revalidation (`public, no-cache`).
/// Responds `304 Not Modified` when `If-None-Match` matches the current `ETag`.
///
/// # Errors
///
/// Returns 404 when `locale` is not a supported language code.
pub async fn get_i18n_locale(Path(locale): Path<String>, Query(query): Query<I18nLocaleQuery>, headers: HeaderMap) -> Result<Response, AppError> {
	let language = match locale.to_ascii_lowercase().as_str() {
		"en" => Language::En,
		"de" => Language::De,
		_ => return Err(ErrorCode::NotFound.into()),
	};

	let i18n = I18n::get();
	let version = i18n.version();
	let (tree, etag) = i18n.locale_bundle(language);
	let etag_value = HeaderValue::from_str(&etag).unwrap_or_else(|_| HeaderValue::from_static("\"0\""));
	let version_value = HeaderValue::from_str(&version).unwrap_or_else(|_| HeaderValue::from_static("0"));
	let cache_control = if query.v.as_deref() == Some(version.as_str()) {
		HeaderValue::from_static(I18N_VERSIONED_CACHE_CONTROL)
	} else {
		HeaderValue::from_static(I18N_UNVERSIONED_CACHE_CONTROL)
	};

	if headers
		.get(header::IF_NONE_MATCH)
		.and_then(|value| value.to_str().ok())
		.is_some_and(|inm| etag_matches(inm, &etag))
	{
		return Ok(ResponseBuilder::<()>::new(ResponseBody::Empty)
			.status(StatusCode::NOT_MODIFIED)
			.header(header::ETAG, etag_value)
			.header(header::CACHE_CONTROL, cache_control)
			.header(X_I18N_VERSION, version_value)
			.build());
	}

	Ok(ResponseBuilder::new(ResponseBody::Json(tree))
		.header(header::ETAG, etag_value)
		.header(header::CACHE_CONTROL, cache_control)
		.header(X_I18N_VERSION, version_value)
		.build())
}

/// GET /api/v1/health
///
/// Liveness probe — responds the moment the TCP listener binds, no DB access.
pub async fn health() -> impl IntoResponse {
	ResponseBuilder::new(ResponseBody::Json(serde_json::json!({"status": "ok"}))).build()
}

/// GET /api/v1/base
///
/// Returns base application data and setup status. Works without a session.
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

	let config = crate::config::Config::get();
	let images = ImagesStatus {
		enabled: config.images().enabled,
		available: match &user {
			Some(user) => config.allows_images(&state.db, &user.id).await.map_err(AppError::database)?,
			None => false,
		},
	};

	let roles = match user {
		Some(_) => Role::list_all(&state.db).await.unwrap_or_else(|e| {
			tracing::warn!(error = %e, "failed to list roles");
			vec![]
		}),
		None => vec![],
	};

	json_ok(BaseResponse {
		i18n_version: I18n::get().version(),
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
		temporary_chats: config.temporary_chats(),
		interactive_ui: config.interactive_ui(),
		images,
		default_starters: config.default_starters(),
		rag: RagStatus {
			enabled: RagConfig::enabled(&state.db).await.map_err(AppError::database)?,
		},
	})
}
