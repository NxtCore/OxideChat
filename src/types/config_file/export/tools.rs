use super::yaml::{Fields, Node};
use super::{Exporter, LeftOutReason, own_name};
use crate::types::McpServer;
use crate::types::config_file::entries::EntityKind;
use crate::types::config_file::presets::BUILTIN_TOOLS;
use crate::types::tools::{BuiltinTool, StoredTool, Tool, ToolFunction, ToolSourceKind};
use serde_json::{Value, json};

impl Exporter<'_> {
	pub(super) async fn tools(&mut self) -> Result<Fields, sqlx::Error> {
		let unsupported: Vec<String> = sqlx::query_scalar("SELECT display_name FROM tools WHERE owner_id IS NULL AND source_kind = 'WASM' ORDER BY created_at, id")
			.fetch_all(&mut *self.tx)
			.await?;
		for name in unsupported {
			self.leave_out(LeftOutReason::UnsupportedTool, &name);
		}
		let stored = Tool::list_stored(&mut self.tx).await?;
		let stored: Vec<StoredTool> = stored.into_iter().filter(|stored| !self.skipped.has(EntityKind::Tool, &stored.tool.id)).collect();
		let mut section = Fields::default();
		for (key, builtin) in BUILTIN_TOOLS {
			let is_it = |tool: &Tool| tool.source_kind == ToolSourceKind::Builtin && tool.source_config["builtin_id"] == builtin.id();
			if let Some(stored) = stored.iter().find(|stored| is_it(&stored.tool)) {
				section = section.set(key, self.builtin_tool(key, builtin, stored));
			}
		}
		let mut http = Fields::default();
		for stored in stored.iter().filter(|stored| stored.tool.source_kind == ToolSourceKind::Http) {
			if needs_settings(stored) {
				self.leave_out_entry(LeftOutReason::ToolSettings, EntityKind::Tool, &stored.tool.id, &stored.tool.name);
			} else if let Some(key) = self.key(EntityKind::Tool, &stored.tool.id) {
				let fields = self.http_tool(&key, stored);
				http = http.set(key, fields);
			}
		}
		Ok(section.filled("http", http.sorted()))
	}

	fn builtin_tool(&mut self, key: &str, builtin: BuiltinTool, stored: &StoredTool) -> Fields {
		let setting = |name: &str| stored.settings.as_ref().and_then(|settings| settings.get(name)).and_then(Value::as_str).filter(|value| !value.is_empty());
		let fields = Fields::default().set("enabled", stored.tool.is_enabled);
		let fields = match builtin {
			BuiltinTool::WebSearch => {
				let provider = setting("provider");
				fields
					.maybe("provider", provider)
					.maybe("api_key", setting("api_key").map(|_| self.secret(key, "api_key")))
					.maybe("region", setting("region").filter(|_| provider == Some("exa")))
			}
			BuiltinTool::ImageGeneration => fields.maybe("model", self.model(setting("image_model_id").and_then(|id| id.parse().ok()))),
			BuiltinTool::Agents | BuiltinTool::Knowledge => fields,
		};
		fields.maybe("system_prompt", stored.tool.system_prompt.as_deref())
	}

	fn http_tool(&mut self, key: &str, stored: &StoredTool) -> Fields {
		let tool = &stored.tool;
		let config = &tool.source_config;
		let text = |name: &str| config.get(name).and_then(Value::as_str);
		let functions = if stored.functions.is_empty() {
			vec![Fields::default().filled("input_schema", input_schema(&tool.input_schema))]
		} else {
			stored.functions.iter().map(|function| tool_function(tool, function, stored.functions.len())).collect()
		};
		Fields::default()
			.maybe("name", own_name(&tool.name, key))
			.maybe("display_name", own_name(&tool.display_name, &tool.name))
			.maybe("description", tool.description.as_deref())
			.unless("enabled", tool.is_enabled, &true)
			.set("url", self.address(key, "url", text("url").unwrap_or_default()))
			.unless("method", text("method").unwrap_or("GET").to_owned(), &"GET".to_owned())
			.filled("headers", self.headers(key, config.get("headers").unwrap_or(&Value::Null)))
			.maybe("body_template", text("body_template"))
			.maybe("system_prompt", tool.system_prompt.as_deref())
			.set("functions", functions)
	}

	pub(super) async fn mcp_servers(&mut self) -> Result<Fields, sqlx::Error> {
		let servers: Vec<McpServer> = sqlx::query_as("SELECT * FROM mcp_servers WHERE owner_id IS NULL ORDER BY created_at, id").fetch_all(&mut *self.tx).await?;
		let mut section = Fields::default();
		for server in servers {
			let Some(key) = self.key(EntityKind::McpServer, &server.id) else {
				continue;
			};
			if server.transport != "http" {
				self.leave_out_entry(LeftOutReason::UnsupportedTool, EntityKind::McpServer, &server.id, &server.name);
				continue;
			}
			let fields = self.mcp_server(&key, &server);
			section = section.set(key, fields);
		}
		Ok(section)
	}

	fn mcp_server(&mut self, key: &str, server: &McpServer) -> Fields {
		let config = &server.connection_config;
		let oauth = config.get("oauth").filter(|oauth| oauth.is_object()).map(|oauth| {
			let client_id = oauth.get("client_id").and_then(Value::as_str);
			let scopes: Vec<&str> = oauth.get("scopes").and_then(Value::as_str).unwrap_or_default().split_whitespace().collect();
			let has_secret = config.pointer("/oauth_secrets/client_secret").and_then(Value::as_str).is_some_and(|secret| !secret.is_empty());
			Fields::default()
				.maybe("client_id", client_id)
				.maybe("client_secret", has_secret.then(|| self.secret(key, "client_secret")))
				.filled("scopes", scopes)
		});
		Fields::default()
			.maybe("name", own_name(&server.name, key))
			.set("url", self.address(key, "url", config.get("url").and_then(Value::as_str).unwrap_or_default()))
			.filled("headers", self.headers(key, config.get("headers").unwrap_or(&Value::Null)))
			.maybe("oauth", oauth)
			.unless("enabled", server.is_enabled, &true)
	}
}

/// Whether administrators or users fill in something the tool needs, which a tool of the file cannot have.
fn needs_settings(stored: &StoredTool) -> bool {
	let tool = &stored.tool;
	let has_fields = tool.settings_schema.get("properties").and_then(Value::as_object).is_some_and(|fields| !fields.is_empty());
	let templates = stored.functions.iter().filter_map(|function| function.entrypoint.as_deref());
	has_fields || tool.source_config.to_string().contains("{{settings.") || templates.into_iter().any(|template| template.contains("{{settings."))
}

fn tool_function(tool: &Tool, function: &ToolFunction, count: usize) -> Fields {
	let is_usual = count == 1 && function.name == tool.name;
	Fields::default()
		.maybe("name", (!is_usual).then_some(function.name.as_str()))
		.maybe("description", function.description.as_deref())
		.maybe("entrypoint", function.entrypoint.as_deref())
		.filled("input_schema", input_schema(&function.input_schema))
}

/// The input of a function; empty when it takes none.
fn input_schema(schema: &Value) -> Node {
	if *schema == json!({"type": "object", "properties": {}}) { Fields::default().into() } else { schema.clone().into() }
}
