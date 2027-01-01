pub mod anthropic;
pub mod assignments;
pub mod auth;
pub mod base;
pub mod arena;
pub mod chats;
pub mod developer;
pub mod files;
pub mod images;
pub mod knowledge;
pub mod mcp;
pub mod messages;
pub mod models;
pub mod oauth;
pub mod office;
pub mod openai;
pub mod preferences;
pub mod presets;
pub mod notices;
pub mod providers;
pub mod scim;
pub mod streaming;
pub mod tools;
pub mod users;
pub mod workspaces;

use crate::types::JobState;
use crate::utils::extract::MAX_UPLOAD_BYTES;
use axum::{
	Router,
	extract::DefaultBodyLimit,
	middleware::from_fn,
	routing::{delete, get, patch, post, put},
};
use std::sync::Arc;

fn playground_router() -> Router<Arc<JobState>> {
	Router::new()
		.route("/api/v1/developer/playground/completions", post(developer::playground_completions))
		.route_layer(from_fn(crate::routes::gateway::playground_rate_limit))
		.layer(from_fn(crate::routes::gateway::add_request_id))
}

fn chat_router() -> Router<Arc<JobState>> {
	Router::new()
		// Chats
		.route("/api/v1/chats", get(chats::list_chats).post(chats::create_chat))
		.route("/api/v1/chats/search", get(chats::search_chats))
		.route("/api/v1/chats/import", post(chats::import_chats).layer(DefaultBodyLimit::max(MAX_UPLOAD_BYTES)))
		.route("/api/v1/chats/{id}", get(chats::get_chat).patch(chats::update_chat).delete(chats::delete_chat))
		.route("/api/v1/chats/{id}/sampling", put(chats::update_chat_sampling))
		.route("/api/v1/chats/{id}/subagent-model", put(chats::update_subagent_model))
		.route("/api/v1/chats/{id}/stop", post(chats::stop_chat))
		.route("/api/v1/chats/{id}/share", get(chats::get_chat_share).post(chats::create_chat_share).patch(chats::update_chat_share).delete(chats::revoke_chat_share))
		.route("/api/v1/shares/{token}", get(chats::get_shared_chat))
		.route("/api/v1/chats/{chat_id}/subagents/{agent_id}/cancel", post(chats::cancel_subagent))
		// Messages
		.route("/api/v1/chats/{chat_id}/messages", get(messages::list_messages).post(messages::send_message))
		.route("/api/v1/chats/{chat_id}/stream", post(streaming::stream_completion))
		.route("/api/v1/chats/{chat_id}/arena-rounds/{round_id}", get(arena::get_round))
		.route("/api/v1/chats/{chat_id}/arena-rounds/{round_id}/pick", post(arena::pick))
		.route("/api/v1/chats/{chat_id}/stream/tool-result", post(streaming::submit_client_tool_result))
		// Message Forks
		.route("/api/v1/chats/{chat_id}/messages/{message_id}/edit", post(messages::edit_message))
		.route("/api/v1/chats/{chat_id}/messages/{message_id}/switch-fork", post(messages::switch_fork))
		.route("/api/v1/chats/{chat_id}/messages/{message_id}/siblings", get(messages::get_siblings))
		.route("/api/v1/chats/{chat_id}/messages/{message_id}/fork", delete(messages::delete_fork))
		.route("/api/v1/chats/{chat_id}/messages/{message_id}/branch", post(messages::branch_from_message))
		.route("/api/v1/chats/{chat_id}/messages/{message_id}/ui-state", put(messages::update_message_ui_state))
}

fn image_router() -> Router<Arc<JobState>> {
	Router::new()
		.route("/api/v1/image-models", get(images::list_models))
		.route("/api/v1/image-runs", get(images::list_runs).post(images::start_run))
		.route("/api/v1/image-runs/{id}", get(images::get_run).delete(images::delete_run))
		.route(
			"/api/v1/image-versions/{id}",
			get(images::list_versions).post(images::save_svg).layer(DefaultBodyLimit::max(MAX_UPLOAD_BYTES)),
		)
}

pub fn router() -> Router<Arc<JobState>> {
	Router::new()
		.merge(image_router())
		.route("/api/v1/assignments/options", get(assignments::options))
		.route("/api/v1/health", get(base::health))
		.route("/api/v1/base", get(base::get_base))
		.route("/api/v1/i18n/{locale}", get(base::get_i18n_locale))
		.route("/api/v1/users/@me", get(users::get_me))
		.route("/api/v1/users/@me/sessions", get(users::list_my_sessions))
		.route("/api/v1/users/@me/sessions/{id}", delete(users::revoke_my_session))
		.route("/api/v1/office/manifest.xml", get(office::get_manifest))
		.route("/api/v1/office/sessions", post(office::create_session))
		.route("/api/v1/office/tools", get(office::list_tools))
		.route("/api/v1/me/budget", get(users::get_my_budget))
		.route("/api/v1/me/analytics", get(users::get_my_analytics))
		.route("/api/v1/users/@me/preferences", get(preferences::get_preferences).patch(preferences::update_preferences))
		// Workspaces
		.route("/api/v1/workspaces", get(workspaces::list_workspaces).post(workspaces::create_workspace))
		.route("/api/v1/workspaces/{id}", get(workspaces::get_workspace).patch(workspaces::update_workspace).delete(workspaces::delete_workspace))
		.merge(chat_router())
		// Models
		.route("/api/v1/models", get(models::list_models))
		.route("/api/v1/models/{id}/favorite", post(models::set_model_favorite))
		.route("/api/v1/models/{id}/provider-options", get(models::get_provider_options))
		// Knowledge bases
		.route("/api/v1/knowledge-bases", get(knowledge::list_knowledge_bases).post(knowledge::create_knowledge_base))
		.route("/api/v1/knowledge-bases/scopes", get(knowledge::get_scopes))
		.route("/api/v1/knowledge-bases/{id}", get(knowledge::get_knowledge_base).put(knowledge::update_knowledge_base).delete(knowledge::delete_knowledge_base))
		.route("/api/v1/knowledge-bases/{id}/assignments", get(knowledge::get_assignments).put(knowledge::replace_assignments))
		.route("/api/v1/knowledge-bases/{id}/model-access", get(knowledge::get_model_access).put(knowledge::replace_model_access))
		.route("/api/v1/knowledge-bases/{id}/search", post(knowledge::search))
		.route("/api/v1/knowledge-bases/{id}/access-labels", get(knowledge::access_labels))
		.route(
			"/api/v1/knowledge-bases/{id}/access-labels/assignments",
			get(knowledge::get_label_assignments).put(knowledge::replace_label_assignments),
		)
		.route(
			"/api/v1/knowledge-bases/{id}/documents",
			get(knowledge::list_documents).post(knowledge::upload_document).layer(DefaultBodyLimit::max(MAX_UPLOAD_BYTES)),
		)
		.route("/api/v1/knowledge-bases/{id}/documents/{doc_id}", delete(knowledge::delete_document))
		.route("/api/v1/knowledge-bases/{id}/documents/{doc_id}/retry", post(knowledge::retry_document))
		.route("/api/v1/knowledge-bases/{id}/documents/{doc_id}/text", get(knowledge::document_text))
		.route(
			"/api/v1/knowledge-bases/{id}/documents/{doc_id}/assignments",
			get(knowledge::get_document_assignments).put(knowledge::replace_document_assignments),
		)
		.route("/api/v1/presets", get(presets::list_presets).post(presets::create_preset))
		.route("/api/v1/presets/check-slug", get(presets::check_slug))
		.route("/api/v1/presets/scopes", get(presets::list_scopes))
		.route("/api/v1/presets/{id}", get(presets::get_preset).put(presets::update_preset).delete(presets::delete_preset))
		.route("/api/v1/presets/{id}/arena-results", get(presets::get_arena_results))
		.route("/api/v1/presets/{id}/assignments", get(presets::get_preset_assignments).put(presets::replace_preset_assignments))
		// Providers
		.route("/api/v1/providers", get(providers::list_providers))
		.route("/api/v1/notices", get(notices::list_notices))
		// Tools
		.route("/api/v1/tools", get(tools::list_tools))
		// User MCP Servers
		.route("/api/v1/mcp-servers", get(mcp::list_servers).post(mcp::create_server))
		.route("/api/v1/mcp-servers/{id}", get(mcp::get_server).put(mcp::update_server).delete(mcp::delete_server))
		.route("/api/v1/mcp-servers/{id}/discover", post(mcp::discover_server))
		.route("/api/v1/mcp-servers/{id}/sync-tools", post(mcp::sync_tools_from_client))
		.route("/api/v1/mcp-servers/{id}/connections", post(mcp::start_connection))
		.route("/api/v1/mcp/oauth/callback", get(mcp::oauth_callback))
		.route("/api/v1/mcp-connections", get(mcp::list_connections))
		.route("/api/v1/mcp-connections/{id}", patch(mcp::rename_connection).delete(mcp::delete_connection))
		// Developer Gateway Keys
		.route("/api/v1/developer/teams", get(developer::list_teams))
		.route("/api/v1/developer/models", get(developer::list_models))
		.route("/api/v1/developer/team-keys", get(developer::list_team_keys))
		.route("/api/v1/developer/keys", get(developer::list_keys).post(developer::create_key))
		.route("/api/v1/developer/keys/{id}", patch(developer::update_key))
		.route("/api/v1/developer/keys/{id}/revoke", post(developer::revoke_key))
		.route("/api/v1/developer/keys/{id}/rotate", post(developer::rotate_key))
		.route(
			"/api/v1/developer/keys/{id}/limits",
			get(developer::get_limits).put(developer::set_limits).delete(developer::clear_limits),
		)
		.route(
			"/api/v1/developer/keys/{id}/budget",
			get(developer::get_budget).put(developer::set_budget).delete(developer::clear_budget),
		)
		// Developer Request Logs
		.route("/api/v1/developer/request-logs", get(developer::list_request_logs))
		.route("/api/v1/developer/request-logs/export", get(developer::export_request_logs))
		.route(
			"/api/v1/developer/request-logs/retention",
			get(developer::get_request_log_retention).put(developer::set_request_log_retention),
		)
		.merge(playground_router())
		// Files (session-authenticated); /api/v1/images/{id} keeps serving links stored before files were unified
		.route("/api/v1/files/{id}", get(files::serve_file))
		.route("/api/v1/images/{id}", get(files::serve_file))
		.route("/api/v1/files", post(files::upload_file).layer(DefaultBodyLimit::max(crate::utils::extract::MAX_UPLOAD_BYTES)))
}
