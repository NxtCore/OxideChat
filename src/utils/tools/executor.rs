use crate::types::BudgetLedger;
use crate::types::tools::ToolDb;
use async_trait::async_trait;
use serde_json::Value;
use std::sync::Arc;
use std::time::Duration;
use thiserror::Error;
use uuid::Uuid;

#[derive(Debug, Error)]
pub enum ToolError {
	#[error("Tool not found: {0}")]
	NotFound(String),

	#[error("Tool execution failed: {0}")]
	ExecutionFailed(String),

	#[error("Invalid input: {0}")]
	InvalidInput(String),

	#[error("Missing required setting: {0}")]
	MissingSetting(String),

	#[error("WASM error: {0}")]
	WasmError(String),

	#[error("HTTP error: {0}")]
	HttpError(String),

	#[error("MCP error: {0}")]
	McpError(String),

	#[error("The MCP server refused the sign-in")]
	McpUnauthorized,

	#[error("Internal error: {0}")]
	Internal(String),
}

#[derive(Clone)]
pub struct ToolContext {
	pub user_id: Option<Uuid>,
	pub settings: Value,
	pub timeout_ms: Option<u64>,
	pub function_name: Option<String>,
	/// Database pool for tools that need storage access (e.g., imagegen)
	pub db: Option<Arc<ToolDb>>,
	/// Budget reservations for tools that send paid requests of their own (e.g., imagegen)
	pub budget_ledger: Option<BudgetLedger>,
	/// The chat the tool runs in; tools that send its content to a model check the chat's knowledge model access.
	pub chat_id: Option<Uuid>,
}

impl ToolContext {
	pub(crate) fn effective_timeout(&self) -> Duration {
		Duration::from_millis(self.timeout_ms.filter(|&ms| ms > 0).unwrap_or(30_000).min(300_000))
	}

	/// A context for a tool run without user, budget or chat, with the usual 30 second timeout.
	#[must_use]
	pub fn standard(db: &ToolDb, settings: Value) -> Self {
		Self {
			user_id: None,
			settings,
			timeout_ms: Some(30_000),
			function_name: None,
			db: Some(Arc::new(db.clone())),
			budget_ledger: None,
			chat_id: None,
		}
	}
}

impl std::fmt::Debug for ToolContext {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("ToolContext")
			.field("user_id", &self.user_id)
			.field("settings", &self.settings)
			.field("timeout_ms", &self.timeout_ms)
			.field("function_name", &self.function_name)
			.field("db", &self.db.as_ref().map(|_| "<pool>"))
			.finish()
	}
}

impl Default for ToolContext {
	fn default() -> Self {
		Self {
			user_id: None,
			settings: Value::Object(serde_json::Map::new()),
			timeout_ms: Some(30_000),
			function_name: None,
			db: None,
			budget_ledger: None,
			chat_id: None,
		}
	}
}

#[async_trait]
pub trait ToolExecutor: Send + Sync {
	/// Execute the tool with the given input
	///
	/// # Arguments
	/// * `input` - JSON input matching the tool's `input_schema`
	/// * `ctx` - Execution context with user settings
	///
	/// # Returns
	/// JSON output from the tool, or an error
	async fn execute(&self, input: Value, ctx: &ToolContext) -> Result<Value, ToolError>;
}
