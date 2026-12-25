//! Route handlers for `OxideChat` API.

pub mod admin;
pub mod gateway;
pub mod public;

use crate::types::JobState;
use axum::{
	Router,
	extract::DefaultBodyLimit,
	middleware::{from_fn, from_fn_with_state},
	routing::{get, post},
};
use std::sync::Arc;
use tower_cookies::CookieManagerLayer;

/// Largest image edit or audio upload the gateway accepts, the limit `OpenAI` documents for both.
const GATEWAY_UPLOAD_LIMIT_BYTES: usize = 25 * 1024 * 1024;

/// Largest Anthropic Messages body the gateway accepts, Anthropic's own limit; Claude Code histories outgrow the default.
const GATEWAY_MESSAGES_LIMIT_BYTES: usize = 32 * 1024 * 1024;

/// Calls on objects a provider keeps, which run no inference.
fn stored_router() -> Router<Arc<JobState>> {
	Router::new()
		.route("/responses/{id}", get(public::openai::stored).delete(public::openai::stored))
		.route("/responses/{id}/cancel", post(public::openai::stored))
		.route("/responses/{id}/input_items", get(public::openai::stored))
		.route("/videos/{id}", get(public::openai::stored).delete(public::openai::stored))
		.route("/videos/{id}/content", get(public::openai::stored))
		.route("/conversations", post(public::openai::stored))
		.route("/conversations/{id}", get(public::openai::stored).post(public::openai::stored).delete(public::openai::stored))
		.route("/conversations/{id}/items", get(public::openai::stored).post(public::openai::stored))
		.route("/conversations/{id}/items/{item}", get(public::openai::stored).delete(public::openai::stored))
}

/// Builds the complete API router backed by shared [`Arc<JobState>`] state.
///
/// The returned router includes public, administrative, and OpenAI-compatible
/// gateway routes and owns a shared reference to the supplied application state.
pub fn build_router(state: Arc<JobState>) -> Router {
	let openai_read_router = Router::new()
		.route("/models", get(public::openai::list_models))
		.route_layer(from_fn_with_state(state.clone(), crate::routes::gateway::authenticate_read));
	let upload_router = Router::new()
		.route("/images/edits", post(public::openai::image_edits))
		.route("/ocr", post(public::openai::ocr))
		.route("/moderations", post(public::openai::moderations))
		.route("/videos", post(public::openai::videos))
		.route("/audio/transcriptions", post(public::openai::transcriptions))
		.route("/audio/translations", post(public::openai::translations))
		.layer(DefaultBodyLimit::max(GATEWAY_UPLOAD_LIMIT_BYTES));
	let openai_write_router = Router::new()
		.route("/chat/completions", post(public::openai::chat_completions))
		.route("/responses", post(public::openai::responses))
		.route("/responses/input_tokens", post(public::openai::input_tokens))
		.route("/completions", post(public::openai::completions))
		.route("/fim/completions", post(public::openai::fim_completions))
		.route("/chat/moderations", post(public::openai::chat_moderations))
		.route("/embeddings", post(public::openai::embeddings))
		.route("/rerank", post(public::openai::rerank))
		.route("/decisions", post(public::openai::decisions))
		.route("/systemone", post(public::openai::systemone))
		.route("/images/generations", post(public::openai::image_generations))
		.route("/audio/speech", post(public::openai::speech))
		.merge(upload_router)
		.merge(stored_router())
		.route_layer(from_fn_with_state(state.clone(), crate::routes::gateway::authenticate_write));
	let openai_router = openai_read_router
		.merge(openai_write_router)
		.method_not_allowed_fallback(public::openai::method_not_allowed)
		.fallback(public::openai::not_found)
		.layer(from_fn(crate::routes::gateway::add_request_id));
	let anthropic_router = Router::new()
		.route("/models", get(public::anthropic::list_models))
		.route_layer(from_fn_with_state(state.clone(), crate::routes::gateway::authenticate_read))
		.merge(
			Router::new()
				.route("/messages", post(public::anthropic::messages))
				.route("/messages/count_tokens", post(public::anthropic::count_tokens))
				.layer(DefaultBodyLimit::max(GATEWAY_MESSAGES_LIMIT_BYTES))
				.route_layer(from_fn_with_state(state.clone(), crate::routes::gateway::authenticate_write)),
		)
		.method_not_allowed_fallback(public::anthropic::method_not_allowed)
		.fallback(public::anthropic::not_found)
		.layer(from_fn(crate::routes::gateway::add_request_id))
		.layer(from_fn(crate::routes::gateway::anthropic::anthropic_compat));
	let auth_router = Router::new()
		.route("/setup", post(public::auth::setup))
		.route("/register", post(public::auth::register))
		.route("/login", post(public::auth::login))
		.route("/oauth/{provider}", get(public::oauth::oauth_init))
		.route("/oauth/{provider}/callback", get(public::oauth::oauth_callback))
		.route_layer(from_fn(crate::middleware::rate_limit))
		.route("/logout", post(public::auth::logout))
		.layer(DefaultBodyLimit::max(64 * 1024));
	let scim_router = Router::new()
		.route("/Users", get(public::scim::list_users).post(public::scim::create_user))
		.route(
			"/Users/{id}",
			get(public::scim::get_user)
				.put(public::scim::replace_user)
				.patch(public::scim::patch_user)
				.delete(public::scim::delete_user),
		)
		.route("/Groups", get(public::scim::list_groups).post(public::scim::create_group))
		.route(
			"/Groups/{id}",
			get(public::scim::get_group)
				.put(public::scim::replace_group)
				.patch(public::scim::patch_group)
				.delete(public::scim::delete_group),
		)
		.route("/ServiceProviderConfig", get(public::scim::service_provider_config))
		.route("/ResourceTypes", get(public::scim::list_resource_types))
		.route("/ResourceTypes/{id}", get(public::scim::get_resource_type))
		.route("/Schemas", get(public::scim::list_schemas))
		.route("/Schemas/{id}", get(public::scim::get_schema))
		.fallback(public::scim::not_found)
		.route_layer(from_fn_with_state(state.clone(), public::scim::authenticate))
		.layer(DefaultBodyLimit::max(crate::types::MAX_BODY_BYTES));
	let web_router = Router::new()
		.nest("/api/v1/auth", auth_router)
		.merge(admin::router())
		.merge(public::router())
		.layer(from_fn_with_state(state.clone(), crate::middleware::load_current_user))
		.layer(CookieManagerLayer::new());
	Router::new()
		.nest("/openai/v1", openai_router)
		.nest("/anthropic/v1", anthropic_router)
		.nest("/api/v1/scim/v2", scim_router)
		.merge(web_router)
		.layer(crate::middleware::cors_layer())
		.layer(from_fn(crate::middleware::security_headers))
		.with_state(state)
}
