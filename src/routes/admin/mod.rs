pub mod analytics;
pub mod budgets;
pub mod catalog;
pub mod config;
pub mod gateway;
pub mod gateway_models;
pub mod guard;
pub mod i18n;
pub mod mcp;
pub mod models;
pub mod notices;
pub mod oauth_providers;
pub mod presets;
pub mod provider_billing;
pub mod providers;
pub mod rag;
pub mod roles;
pub mod teams;
pub mod tools;
pub mod upstream_providers;
pub mod scim;
pub mod users;

use gateway_models::{create_gateway_model, delete_gateway_model, get_gateway_model, list_gateway_models, list_model_aliases, set_gateway_model_alias, set_gateway_model_enabled, update_gateway_model};
use crate::types::JobState;
use axum::{
	Router,
	routing::{delete, get, patch, post, put},
};
use std::sync::Arc;

fn user_routes() -> Router<Arc<JobState>> {
	Router::new()
		.route("/api/v1/admin/users", get(users::list_users).post(users::create_user))
		.route("/api/v1/admin/users/{id}", get(users::get_user).put(users::update_user).delete(users::delete_user))
		.route("/api/v1/admin/users/{id}/overview", get(users::get_user_overview))
		.route("/api/v1/admin/users/{id}/assignments", get(users::get_user_assignments).put(users::replace_user_assignments))
		.route("/api/v1/admin/users/{id}/sessions/{session_id}", delete(users::revoke_user_session))
		.route("/api/v1/admin/users/{id}/password", put(users::reset_password))
		.route("/api/v1/admin/users/{id}/enabled", put(users::set_user_enabled))
		.route("/api/v1/admin/scim/tokens", get(scim::list_tokens).post(scim::create_token))
		.route("/api/v1/admin/scim/tokens/{id}", delete(scim::revoke_token))
}

fn notice_routes() -> Router<Arc<JobState>> {
	Router::new()
		.route("/api/v1/admin/notices", get(notices::list).post(notices::create))
		.route("/api/v1/admin/notices/{id}", put(notices::update).delete(notices::delete))
		.route("/api/v1/admin/notices/{id}/assignments", get(notices::assignments).put(notices::replace_assignments))
		.route("/api/v1/admin/notices/providers", get(notices::providers))
		.route("/api/v1/admin/notices/{id}/mute", put(notices::mute))
		.route("/api/v1/admin/notices/providers/{id}/mute", put(notices::mute_provider))
}

fn config_routes() -> Router<Arc<JobState>> {
	Router::new()
		.route("/api/v1/admin/config", patch(config::update_global_config))
		.route("/api/v1/admin/config/file", get(config::get_config_file))
		.route("/api/v1/admin/config/file/status", get(config::get_config_file_status))
		.route("/api/v1/admin/config/file/check", post(config::check_config_file))
		.route("/api/v1/admin/config/file/export", get(config::export_config_file))
		.route(
			"/api/v1/admin/config/interactive-ui/assignments",
			get(config::get_interactive_ui_assignments).put(config::replace_interactive_ui_assignments),
		)
		.route("/api/v1/admin/config/images/assignments", get(config::get_image_assignments).put(config::replace_image_assignments))
}

pub fn router() -> Router<Arc<JobState>> {
	Router::new()
		// Admin i18n
		.route("/api/v1/admin/i18n", get(i18n::list_translations))
		.route("/api/v1/admin/i18n/translations", put(i18n::upsert_translation))
		.route("/api/v1/admin/i18n/translations/{id}", delete(i18n::delete_translation))
		// Admin AI Providers
		.route("/api/v1/admin/providers", get(providers::list_providers).post(providers::create_provider))
		.route("/api/v1/admin/providers/billing", get(provider_billing::list_billing))
		.route(
			"/api/v1/admin/providers/{id}/billing",
			get(provider_billing::get_billing)
				.put(provider_billing::update_billing)
				.delete(provider_billing::delete_billing),
		)
		.route("/api/v1/admin/providers/{id}/billing/refresh", post(provider_billing::refresh_billing))
		.route("/api/v1/admin/providers/test", post(providers::test_provider_inline))
		.route("/api/v1/admin/providers/{id}", get(providers::get_provider).put(providers::update_provider).delete(providers::delete_provider))
		.route("/api/v1/admin/exchange-rates", get(providers::list_exchange_rates))
		.route("/api/v1/admin/providers/{id}/test", post(providers::test_provider))
		.route("/api/v1/admin/providers/{id}/sync", post(providers::sync_provider))
		.route("/api/v1/admin/providers/{id}/models", get(providers::list_models))
		.route("/api/v1/admin/providers/{id}/catalog", get(catalog::list_catalog))
		// Admin knowledge setup
		.route("/api/v1/admin/rag", get(rag::get_setup).put(rag::update_setup))
		.route("/api/v1/admin/rag/connections", post(rag::create_connection))
		.route("/api/v1/admin/rag/connections/{id}", put(rag::update_connection).delete(rag::delete_connection))
		.route("/api/v1/admin/rag/connections/{id}/test", post(rag::test_connection))
		.route("/api/v1/admin/rag/connections/{id}/inspect", post(rag::inspect_collection))
		.route("/api/v1/admin/rag/connections/{id}/reindex-estimate", post(rag::reindex_estimate))
		// Admin Tools
		.route("/api/v1/admin/tools", get(tools::list_tools).post(tools::create_tool))
		.route("/api/v1/admin/tools/wasm/upload", post(tools::upload_wasm))
		.route("/api/v1/admin/tools/{id}", get(tools::get_tool).put(tools::update_tool).delete(tools::delete_tool))
		.route("/api/v1/admin/tools/{id}/settings", get(tools::get_tool_settings).put(tools::set_tool_settings))
		.route("/api/v1/admin/tools/{id}/test", post(tools::test_tool))
		// Admin MCP Servers
		.route("/api/v1/admin/mcp-servers", get(mcp::list_servers).post(mcp::create_server))
		.route("/api/v1/admin/mcp-servers/{id}", get(mcp::get_server).put(mcp::update_server).delete(mcp::delete_server))
		.route("/api/v1/admin/mcp-servers/{id}/discover", post(mcp::discover_server))
		.route("/api/v1/admin/mcp-servers/{id}/health-check", post(mcp::health_check))
		// Admin Teams
		.route("/api/v1/admin/teams", get(teams::list_teams).post(teams::create_team))
		.route("/api/v1/admin/teams/{id}", get(teams::get_team).put(teams::save_team).patch(teams::update_team).delete(teams::delete_team))
		.route("/api/v1/admin/teams/{id}/members", put(teams::set_team_members))
		.route("/api/v1/admin/teams/{id}/members/{user_id}/role", put(teams::set_team_member_role))
		.route("/api/v1/admin/teams/{id}/models", put(teams::set_team_models))
		.route("/api/v1/admin/teams/{id}/budget", patch(teams::update_team_budget))
		// Admin Budgets
		.route("/api/v1/admin/budgets", get(budgets::list_budgets).post(budgets::create_budget))
		.route("/api/v1/admin/budgets/overview/users", get(budgets::user_overview))
		.route("/api/v1/admin/budgets/overview/teams", get(budgets::team_overview))
		.route("/api/v1/admin/budgets/resets", get(budgets::reset_history).post(budgets::reset_budget))
		.route("/api/v1/admin/budgets/{id}", patch(budgets::update_budget).delete(budgets::delete_budget))
		.route(
			"/api/v1/admin/budgets/{id}/assignments",
			get(budgets::get_budget_assignments).put(budgets::replace_budget_assignments),
		)
		.merge(notice_routes())
		// Admin Guardrails
		.route("/api/v1/admin/guard/rules", get(guard::list_rules).post(guard::create_rule))
		.route("/api/v1/admin/guard/rules/{id}", get(guard::get_rule).put(guard::update_rule).delete(guard::delete_rule))
		.route("/api/v1/admin/guard/rules/{id}/assignments", get(guard::get_assignments).put(guard::replace_assignments))
		.route("/api/v1/admin/guard/test", post(guard::test_rules))
		.route("/api/v1/admin/guard/events", get(guard::list_events))
		.route("/api/v1/admin/guard/settings", get(guard::get_settings).put(guard::update_settings))
		.route("/api/v1/admin/analytics", get(analytics::get_analytics))
		.route("/api/v1/admin/gateway/keys", get(gateway::list_keys))
		.route("/api/v1/admin/gateway/keys/{id}", get(gateway::get_key))
		.route("/api/v1/admin/gateway/keys/{id}/requests", get(gateway::list_key_requests))
		.route("/api/v1/admin/gateway/keys/{id}/revoke", post(gateway::revoke_key))
		.route("/api/v1/admin/gateway/keys/{id}/disable", post(gateway::disable_key))
		.route("/api/v1/admin/gateway/keys/{id}/enable", post(gateway::enable_key))
		.route("/api/v1/admin/gateway/requests", get(gateway::list_requests))
		.route("/api/v1/admin/gateway/teams", get(gateway::list_teams))
		.route("/api/v1/admin/gateway/teams/{id}", get(gateway::get_team))
		.route("/api/v1/admin/gateway/teams/{id}/limits", put(gateway::set_team_limits))
		.route("/api/v1/admin/gateway/teams/{id}/access", put(gateway::set_team_access))
		.route("/api/v1/admin/gateway/audit", get(gateway::list_audit))
		.route("/api/v1/admin/gateway/events", get(gateway::list_events))
		.route("/api/v1/admin/gateway-models", get(list_gateway_models).post(create_gateway_model))
		.route("/api/v1/admin/gateway-models/aliases", get(list_model_aliases).put(set_gateway_model_alias))
		.route("/api/v1/admin/gateway-models/{id}", get(get_gateway_model).put(update_gateway_model).delete(delete_gateway_model))
		.route("/api/v1/admin/gateway-models/{id}/enabled", put(set_gateway_model_enabled))
		// Admin Users
		.merge(user_routes())
		// Admin Roles
		.route("/api/v1/admin/roles", get(roles::list_roles).post(roles::create_role))
		.route("/api/v1/admin/roles/{id}", put(roles::update_role).delete(roles::delete_role))
		.route("/api/v1/admin/permissions", get(roles::list_permissions))
		// Admin Models
		.route("/api/v1/admin/models", get(models::list_models))
		.route("/api/v1/admin/image-models", get(models::list_image_models))
		.route("/api/v1/admin/image-model-providers", get(models::list_image_model_providers))
		.route("/api/v1/admin/models/{id}", get(models::get_model).patch(models::patch_model))
		.route("/api/v1/admin/models/{id}/assignments", get(models::get_model_assignments).put(models::replace_model_assignments))
		.route("/api/v1/admin/models/{id}/pricing", get(models::get_model_pricing).put(models::put_model_pricing).delete(models::delete_model_pricing))
		.route("/api/v1/admin/models/{id}/provider-options", get(catalog::list_provider_options))
		.route("/api/v1/admin/models/{id}/provider-options/refresh", post(catalog::refresh_provider_options))
		.merge(config_routes())
		.route("/api/v1/admin/upstream-providers", get(upstream_providers::list_upstream_providers))
		.route("/api/v1/admin/upstream-providers/sync", post(upstream_providers::sync_upstream_providers))
		.route("/api/v1/config", get(config::get_global_config))
		.route("/api/v1/admin/presets", get(presets::list_presets))
		.route("/api/v1/admin/presets/{id}", patch(presets::update_preset))
		.route("/api/v1/admin/oauth-providers", get(oauth_providers::list_oauth_providers).post(oauth_providers::create_oauth_provider))
		.route("/api/v1/admin/oauth-providers/presets", get(oauth_providers::list_oauth_presets))
		.route("/api/v1/admin/oauth-providers/{id}", put(oauth_providers::update_oauth_provider).delete(oauth_providers::delete_oauth_provider))
}
