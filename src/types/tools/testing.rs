use super::{BuiltinSourceConfig, HttpSourceConfig, McpServer, McpSourceConfig, TestToolRequest, TestToolResponse, Tool, ToolFunction, ToolSourceKind, WasmBlob, WasmSourceConfig};
use crate::types::{AppError, JobState};
use crate::utils::response::ErrorCode;
use crate::utils::tools::{ToolContext, ToolError, ToolExecutor};
use serde_json::Value;

fn internal(what: &str, error: impl std::fmt::Display) -> ErrorCode {
	tracing::error!(%error, "{what}");
	ErrorCode::InternalError
}

impl Tool {
	/// Runs the tool once with the admin's test input and reports the outcome.
	///
	/// # Errors
	///
	/// Returns an error when the tool's settings or configuration cannot be loaded.
	pub async fn run_test(&self, state: &JobState, req: &TestToolRequest, user_id: &uuid::Uuid) -> Result<TestToolResponse, AppError> {
		let tool_settings = Tool::effective_settings_for_user(&state.db, &self.id, None)
			.await
			.map_err(|e| internal("failed to load tool settings", e))?;
		let ctx = ToolContext {
			function_name: req.function_name.clone(),
			..ToolContext::standard(&state.db, tool_settings)
		};

		let start = std::time::Instant::now();
		let result = match self.source_kind {
			ToolSourceKind::Builtin => {
				let config: BuiltinSourceConfig = serde_json::from_value(self.source_config.clone()).map_err(|e| internal("invalid builtin tool config", e))?;
				match crate::utils::tools::get_builtin_executor(&config.builtin_id) {
					Ok(executor) => executor.execute(req.input.clone(), &ctx).await,
					Err(e) => Err(e),
				}
			}
			ToolSourceKind::Wasm => self.run_wasm(state, req, &ctx).await?,
			ToolSourceKind::Http => self.run_http(state, req, &ctx).await?,
			ToolSourceKind::Mcp => self.run_mcp(state, req, user_id).await?,
		};
		let execution_ms = start.elapsed().as_millis() as i32;

		Ok(match result {
			Ok(output) => TestToolResponse {
				success: true,
				output: Some(output),
				error: None,
				execution_ms,
			},
			Err(e) => TestToolResponse {
				success: false,
				output: None,
				error: Some(format!("{e}")),
				execution_ms,
			},
		})
	}

	async fn run_wasm(&self, state: &JobState, req: &TestToolRequest, ctx: &ToolContext) -> Result<Result<Value, ToolError>, ErrorCode> {
		let config: WasmSourceConfig = serde_json::from_value(self.source_config.clone()).map_err(|e| internal("invalid WASM tool config", e))?;
		let blob = WasmBlob::find_by_id(&state.db, &config.wasm_blob_id).await.ok().flatten().ok_or(ErrorCode::NotFound)?;
		Ok(match crate::utils::tools::WasmExecutor::new(&blob, config.entrypoint) {
			Ok(executor) => executor.execute(req.input.clone(), ctx).await,
			Err(e) => Err(e),
		})
	}

	async fn run_http(&self, state: &JobState, req: &TestToolRequest, ctx: &ToolContext) -> Result<Result<Value, ToolError>, ErrorCode> {
		let source_config = self.revealed_source_config().map_err(|e| internal("failed to decrypt HTTP tool credentials", e))?;
		let config: HttpSourceConfig = serde_json::from_value(source_config).map_err(|e| internal("invalid HTTP tool config", e))?;

		let function_entrypoint = match &req.function_name {
			Some(fn_name) => ToolFunction::find_by_tool_and_name(&state.db, &self.id, fn_name)
				.await
				.ok()
				.flatten()
				.and_then(|f| f.entrypoint),
			None => None,
		};

		let url = match crate::utils::tools::http::function_url(&config.url, function_entrypoint.as_deref()) {
			Ok(url) => url,
			Err(error) => return Ok(Err(error)),
		};

		let http_config = crate::utils::tools::http::HttpConfig {
			url,
			method: config.method,
			headers: config.headers,
			body_template: config.body_template,
		};

		Ok(match crate::utils::tools::HttpExecutor::new(self.name.clone(), http_config) {
			Ok(executor) => executor.execute(req.input.clone(), ctx).await,
			Err(e) => Err(e),
		})
	}

	async fn run_mcp(&self, state: &JobState, req: &TestToolRequest, user_id: &uuid::Uuid) -> Result<Result<Value, ToolError>, AppError> {
		let config: McpSourceConfig = serde_json::from_value(self.source_config.clone()).map_err(|e| internal("invalid MCP tool config", e))?;
		let server = McpServer::find_scoped(&state.db, &config.mcp_server_id, None).await?.ok_or(ErrorCode::NotFound)?;
		let bearer = server.discovery_bearer(&state.db, user_id).await?;
		let key = match bearer {
			Some(_) => super::McpConnection::for_server(&state.db, &server.id, user_id, None).await?.first().map_or(server.id, |c| c.id),
			None => server.id,
		};

		Ok(match server.get_client(&state.mcp_pool, key, bearer.as_deref()).await {
			Ok(client) => match client.call_tool(&config.tool_name, req.input.clone()).await {
				Ok(output) => Ok(output),
				Err(e) => {
					state.mcp_pool.evict(&key).await;
					Err(e)
				}
			},
			Err(e) => Err(e),
		})
	}
}
