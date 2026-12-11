use super::ToolSourceKind;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CreateToolFunctionRequest {
	pub name: String,
	pub description: Option<String>,
	pub input_schema: serde_json::Value,
	pub entrypoint: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateToolRequest {
	pub name: String,
	pub display_name: String,
	pub description: Option<String>,
	pub icon: Option<String>,
	pub source_kind: ToolSourceKind,
	pub source_config: serde_json::Value,
	#[serde(default)]
	pub input_schema: Option<serde_json::Value>,
	#[serde(default)]
	pub functions: Vec<CreateToolFunctionRequest>,
	#[serde(default)]
	pub settings_schema: serde_json::Value,
	#[serde(default = "default_true")]
	pub is_enabled: bool,
	#[serde(default)]
	pub system_prompt: Option<String>,
	/// False for builtins the admin test cannot run.
	#[serde(default = "default_true")]
	pub can_test: bool,
}

pub(super) fn default_true() -> bool {
	true
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct UpdateToolFunctionRequest {
	pub id: Option<Uuid>,
	pub name: String,
	pub description: Option<String>,
	pub input_schema: serde_json::Value,
	pub entrypoint: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UpdateToolRequest {
	pub name: Option<String>,
	pub display_name: Option<String>,
	pub description: Option<String>,
	pub icon: Option<String>,
	pub source_config: Option<serde_json::Value>,
	pub input_schema: Option<serde_json::Value>,
	pub functions: Option<Vec<UpdateToolFunctionRequest>>,
	pub delete_function_ids: Option<Vec<Uuid>>,
	pub settings_schema: Option<serde_json::Value>,
	pub is_enabled: Option<bool>,
	pub system_prompt: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct UploadWasmRequest {
	pub filename: String,
	pub content: String,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct CreateMcpServerRequest {
	pub name: String,
	pub transport: String,
	#[cfg_attr(test, ts(type = "any"))]
	pub connection_config: serde_json::Value,
	#[serde(default = "default_true")]
	pub is_enabled: bool,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct UpdateMcpServerRequest {
	pub name: Option<String>,
	pub transport: Option<String>,
	#[cfg_attr(test, ts(type = "any"))]
	pub connection_config: Option<serde_json::Value>,
	pub is_enabled: Option<bool>,
}

/// Starts a sign-in to an OAuth MCP server under `label`; `return_to` is a path on this site.
#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct StartMcpConnectionRequest {
	pub label: String,
	pub return_to: Option<String>,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RenameMcpConnectionRequest {
	pub label: String,
}

/// What the authorization server sends back to the callback.
#[derive(Debug, Deserialize)]
pub struct McpOAuthCallbackParams {
	pub code: Option<String>,
	pub state: Option<String>,
	pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ClientDiscoveredTool {
	pub name: String,
	pub description: Option<String>,
	#[serde(alias = "inputSchema")]
	pub input_schema: serde_json::Value,
}

#[derive(Debug, Deserialize)]
pub struct SyncMcpToolsRequest {
	pub tools: Vec<ClientDiscoveredTool>,
}

#[derive(Debug, Deserialize)]
pub struct SetToolSettingsRequest {
	pub settings: serde_json::Value,
}

#[derive(Debug, Deserialize)]
pub struct TestToolRequest {
	pub input: serde_json::Value,
	#[serde(default)]
	pub function_name: Option<String>,
}
