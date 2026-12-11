use crate::types::{JobState, Tool, ToolFunction};
use crate::utils::tools::{HttpExecutor, ToolContext, ToolExecutor, get_builtin_executor};
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

/// Returns `(mcp_server_id, mcp_tool_name, tool_id)` if the given tool name resolves to a
/// user-owned MCP tool that must be executed client-side. Returns `None` for
/// system/global tools and all non-MCP tool types.
pub(super) async fn get_client_tool_info(db: &PgPool, tool_name: &str, user_id: Uuid) -> Option<(Uuid, String, Uuid)> {
	use crate::types::tools::{McpSourceConfig, ToolSourceKind};

	let tool = Tool::find_enabled_by_name_for_user(db, tool_name, &user_id).await.ok().flatten()?;

	if tool.source_kind != ToolSourceKind::Mcp || tool.owner_id.is_none() {
		return None;
	}

	let config: McpSourceConfig = serde_json::from_value(tool.source_config).ok()?;
	let server = crate::types::tools::McpServer::find_scoped(db, &config.mcp_server_id, Some(&user_id))
		.await
		.ok()
		.flatten()?;
	if !server.is_enabled || !server.runs_in_browser() {
		return None;
	}
	Some((config.mcp_server_id, config.tool_name, tool.id))
}

pub(super) async fn execute_tool_by_name(state: &JobState, user_id: Uuid, chat_id: &Uuid, full_tool_name: &str, input: serde_json::Value) -> Result<crate::types::ToolExecutionResult, String> {
	use crate::types::ToolSourceKind;

	let db = &state.db;

	let mut tool: Option<Tool>;
	let mut function_name: Option<String> = None;
	let mut function_id: Option<Uuid> = None;

	tool = Tool::find_enabled_by_name_for_user(db, full_tool_name, &user_id)
		.await
		.map_err(|e| format!("Database error: {e}"))?;

	if tool.is_none() && full_tool_name.contains('_') {
		let underscores: Vec<_> = full_tool_name.match_indices('_').collect();
		for (pos, _) in underscores.iter().rev() {
			let potential_tool_name = &full_tool_name[..*pos];
			let potential_func_name = &full_tool_name[pos + 1..];

			let found = Tool::find_enabled_by_name_for_user(db, potential_tool_name, &user_id)
				.await
				.map_err(|e| format!("Database error: {e}"))?;

			if found.is_some() {
				tool = found;
				function_name = Some(potential_func_name.to_string());
				break;
			}
		}
	}

	let tool = tool.ok_or_else(|| format!("Tool '{}' not found", full_tool_name))?;

	let function_entrypoint = if let Some(fn_name) = &function_name {
		let func = ToolFunction::find_by_tool_and_name(db, &tool.id, fn_name)
			.await
			.map_err(|e| format!("Database error: {e}"))?
			.ok_or_else(|| format!("Function '{}' not found in tool '{}'", fn_name, tool.name))?;
		function_id = Some(func.id);
		func.entrypoint
	} else {
		None
	};

	let settings = Tool::effective_settings_for_user(db, &tool.id, Some(&user_id))
		.await
		.map_err(|error| format!("Failed to load tool settings: {error}"))?;

	let ctx = ToolContext {
		user_id: Some(user_id),
		function_name: function_name.map(|s| s.to_string()),
		budget_ledger: Some(state.budget_ledger.clone()),
		chat_id: Some(*chat_id),
		..ToolContext::standard(db, settings)
	};

	match tool.source_kind {
		ToolSourceKind::Builtin => {
			let builtin_id = tool
				.source_config
				.get("builtin_id")
				.and_then(|v| v.as_str())
				.ok_or("Missing builtin_id in source_config")?;

			let executor = get_builtin_executor(builtin_id).map_err(|e| format!("{:?}", e))?;
			let output = executor.execute(input, &ctx).await.map_err(|e| format!("{:?}", e))?;
			Ok(crate::types::ToolExecutionResult {
				tool_id: tool.id,
				function_id,
				output,
			})
		}
		ToolSourceKind::Http => {
			let source_config = tool
				.revealed_source_config()
				.map_err(|error| format!("Failed to decrypt HTTP tool credentials: {error}"))?;
			let base_url = source_config.get("url").and_then(|v| v.as_str()).unwrap_or("");
			let url = crate::utils::tools::http::function_url(base_url, function_entrypoint.as_deref()).map_err(|e| format!("{:?}", e))?;

			let headers: HashMap<String, String> = source_config.get("headers").and_then(|v| serde_json::from_value(v.clone()).ok()).unwrap_or_default();

			let http_config = crate::utils::tools::http::HttpConfig {
				method: source_config.get("method").and_then(|v| v.as_str()).unwrap_or("GET").to_string(),
				url,
				headers,
				body_template: source_config.get("body_template").and_then(|v| v.as_str()).map(String::from),
			};

			let executor = HttpExecutor::new(full_tool_name.to_string(), http_config).map_err(|e| format!("{:?}", e))?;
			let output = executor.execute(input, &ctx).await.map_err(|e| format!("{:?}", e))?;
			Ok(crate::types::ToolExecutionResult {
				tool_id: tool.id,
				function_id,
				output,
			})
		}
		ToolSourceKind::Mcp => {
			let output = execute_mcp_tool(state, user_id, chat_id, &tool, input).await.map_err(|e| format!("{e}"))?;
			Ok(crate::types::ToolExecutionResult {
				tool_id: tool.id,
				function_id,
				output,
			})
		}
		ToolSourceKind::Wasm => Err(format!("WASM tools are not supported in chat execution: {:?}", tool.source_kind)),
	}
}

/// Execute an MCP-backed tool by resolving its server, obtaining a pooled client,
/// and calling the remote tool. On transport failure the cached client is evicted
/// so the next call reconnects.
async fn execute_mcp_tool(
	state: &JobState,
	user_id: Uuid,
	chat_id: &Uuid,
	tool: &Tool,
	input: serde_json::Value,
) -> Result<serde_json::Value, crate::utils::tools::ToolError> {
	use crate::types::McpSourceConfig;
	use crate::types::tools::{McpAuthError, McpConnection, McpServer};
	use crate::utils::tools::ToolError;

	let (db, mcp_pool) = (&state.db, &state.mcp_pool);
	let config: McpSourceConfig = serde_json::from_value(tool.source_config.clone()).map_err(|e| ToolError::McpError(format!("Invalid MCP source config: {e}")))?;

	let server = McpServer::find_owned_or_system(db, &config.mcp_server_id, &user_id)
		.await
		.map_err(|e| ToolError::McpError(format!("Database error: {e}")))?
		.ok_or_else(|| ToolError::NotFound(format!("MCP server {} not found", config.mcp_server_id)))?;

	if !server.is_enabled {
		return Err(ToolError::ExecutionFailed("MCP server is disabled".to_string()));
	}
	if !server.uses_oauth() {
		return call_mcp_tool(mcp_pool, &server, (server.id, None), &config.tool_name, input).await;
	}

	let connections = McpConnection::for_server(db, &server.id, &user_id, Some(chat_id))
		.await
		.map_err(|e| ToolError::McpError(format!("Database error: {e}")))?;
	let mut input = input;
	// shortcut: with several accounts our `account` argument shadows a tool argument of the same name; rename ours if a server needs it
	let account = if connections.len() > 1 {
		input.as_object_mut().and_then(|args| args.remove("account")).and_then(|v| v.as_str().map(str::to_string))
	} else {
		None
	};
	let connection = McpConnection::pick(&connections, &server.name, account.as_deref()).map_err(ToolError::ExecutionFailed)?;
	let reconnect = || {
		ToolError::ExecutionFailed(format!(
			"The sign-in of the account \"{}\" on the MCP server \"{}\" expired or was revoked. Ask the user to connect it again in the MCP server settings.",
			connection.label, server.name
		))
	};
	let auth_error = |e: McpAuthError| match e {
		McpAuthError::Expired | McpAuthError::NotConnected => reconnect(),
		_ => ToolError::McpError(e.to_string()),
	};
	let token = connection.bearer(db, &server, false).await.map_err(auth_error)?;
	match call_mcp_tool(mcp_pool, &server, (connection.id, Some(&token)), &config.tool_name, input.clone()).await {
		Err(ToolError::McpUnauthorized) => {
			let token = connection.bearer(db, &server, true).await.map_err(auth_error)?;
			match call_mcp_tool(mcp_pool, &server, (connection.id, Some(&token)), &config.tool_name, input).await {
				Err(ToolError::McpUnauthorized) => {
					connection.mark_rejected(db, &token).await.map_err(auth_error)?;
					Err(reconnect())
				}
				other => other,
			}
		}
		other => other,
	}
}

/// Calls one tool through the pooled client under `key`, evicting it when the call fails so the next one reconnects.
async fn call_mcp_tool(
	mcp_pool: &crate::utils::tools::McpConnectionPool,
	server: &crate::types::tools::McpServer,
	(key, bearer): (Uuid, Option<&str>),
	tool_name: &str,
	input: serde_json::Value,
) -> Result<serde_json::Value, crate::utils::tools::ToolError> {
	let client = server.get_client(mcp_pool, key, bearer).await?;
	let result = client.call_tool(tool_name, input).await;
	if result.is_err() {
		mcp_pool.evict(&key).await;
	}
	result
}
