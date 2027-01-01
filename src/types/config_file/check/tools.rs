use super::{Checker, MAX_NAME_LEN};
use crate::types::config_file::problem::FieldPath;
use crate::types::config_file::provider::ProviderSection;
use crate::types::config_file::tools::{HttpToolSection, McpOAuthSection, McpServerSection, SwitchSection, ToolFunctionSection, ToolsSection, WebSearchProvider, WebSearchSection};
use crate::types::tools::{BuiltinTool, CreateToolFunctionRequest, ManagedMcpServer, ManagedTool, ToolSourceKind};
use crate::utils::tools::http::function_url;
use crate::utils::tools::mcp::{McpUrlPolicy, is_remote_mcp_url_syntax_allowed};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, HashMap, HashSet};

/// The longest function name every provider accepts.
const MAX_FUNCTION_NAME: usize = 64;
const FUNCTION_NAME_FIX: &str = "Use letters, digits, `_` and `-`, and at most 64 characters together with the name of the tool.";
/// Names the built-in tools have, which tell them apart from others.
const BUILTIN_NAMES: [&str; 4] = ["websearch", "imagegen", "agents", "knowledge_search"];

/// A built-in tool of the file; the rest comes from its definition.
#[derive(Debug)]
pub struct ResolvedBuiltin {
	pub tool: BuiltinTool,
	pub is_enabled: bool,
	pub system_prompt: Option<String>,
	/// `None` keeps the stored settings.
	pub settings: Option<Value>,
	/// The model of the image tool, as `<provider>/<model>`.
	pub model: Option<String>,
}

/// The tools of the file, by where they are in the section `tools`.
#[derive(Debug, Default)]
pub struct ResolvedTools {
	pub builtin: BTreeMap<String, ResolvedBuiltin>,
	pub http: BTreeMap<String, ManagedTool>,
}

impl Checker<'_> {
	pub(super) fn tools(&mut self, path: &FieldPath, tools: &ToolsSection, providers: &BTreeMap<String, ProviderSection>) -> ResolvedTools {
		let mut builtin = BTreeMap::new();
		if let Some(section) = &tools.web_search {
			builtin.insert("web_search".to_owned(), self.web_search(&path.join("web_search"), section));
		}
		if let Some(section) = &tools.image_generation {
			let path = path.join("image_generation");
			match &section.model {
				Some(model) => self.model_reference(&path.join("model"), model, providers),
				None if section.enabled => self.missing_setting(&path, "model"),
				None => {}
			}
			let resolved = ResolvedBuiltin {
				tool: BuiltinTool::ImageGeneration,
				is_enabled: section.enabled,
				system_prompt: given(section.system_prompt.as_ref()),
				settings: None,
				model: section.model.clone(),
			};
			builtin.insert("image_generation".to_owned(), resolved);
		}
		let switches = [
			("subagents", &tools.subagents, BuiltinTool::Agents),
			("knowledge_search", &tools.knowledge_search, BuiltinTool::Knowledge),
		];
		for (key, section, tool) in switches {
			builtin.extend(section.as_ref().map(|section| (key.to_owned(), resolved_switch(section, tool))));
		}
		ResolvedTools {
			builtin,
			http: self.http_tools(&path.join("http"), &tools.http),
		}
	}

	fn missing_setting(&mut self, path: &FieldPath, field: &str) {
		self.error(path, format!("The tool needs `{field}`."), format!("Add `{field}`, or turn the tool off with `enabled: false`."));
	}

	fn web_search(&mut self, path: &FieldPath, section: &WebSearchSection) -> ResolvedBuiltin {
		let api_key = self.secret(&path.join("api_key"), section.api_key.as_ref());
		if section.enabled && section.provider.is_none() {
			self.missing_setting(path, "provider");
		}
		if section.enabled && section.api_key.is_none() {
			self.missing_setting(path, "api_key");
		}
		if section.region.is_some() && section.provider != Some(WebSearchProvider::Exa) {
			self.error(&path.join("region"), "Only Exa has regions.", "Remove it, or set `provider: exa`.");
		}
		let settings = section.provider.zip(api_key).map(|(provider, api_key)| {
			let mut settings = json!({"provider": provider, "api_key": api_key});
			if let Some(region) = section.region {
				settings["region"] = json!(region);
			}
			settings
		});
		ResolvedBuiltin {
			tool: BuiltinTool::WebSearch,
			is_enabled: section.enabled,
			system_prompt: given(section.system_prompt.as_ref()),
			settings,
			model: None,
		}
	}

	fn http_tools(&mut self, path: &FieldPath, tools: &BTreeMap<String, HttpToolSection>) -> BTreeMap<String, ManagedTool> {
		let mut names: HashMap<String, &str> = HashMap::with_capacity(tools.len());
		let mut resolved = BTreeMap::new();
		for (key, tool) in tools {
			let path = path.join(key.as_str());
			self.key(&path, key);
			let name = tool.name.as_deref().unwrap_or(key);
			let name_path = if tool.name.is_some() { path.join("name") } else { path.clone() };
			if BUILTIN_NAMES.contains(&name) {
				self.error(&name_path, format!("A built-in tool has the name `{name}`."), "Give the tool another `name`.");
			} else if let Some(other) = names.insert(name.to_lowercase(), key) {
				self.error(&name_path, format!("The tool `{other}` has the same name."), "Give each tool its own `name`.");
			}
			if !valid_function_name(name) {
				self.error(&name_path, "Models cannot call a tool with this name.", FUNCTION_NAME_FIX);
			}
			resolved.extend(self.http_tool(&path, name, tool).map(|tool| (key.clone(), tool)));
		}
		resolved
	}

	fn http_tool(&mut self, path: &FieldPath, name: &str, tool: &HttpToolSection) -> Option<ManagedTool> {
		let url_path = path.join("url");
		let url = self.web_address(&url_path, tool.url.as_ref());
		self.no_settings(&url_path, url.as_deref());
		let headers_path = path.join("headers");
		let headers = self.headers(&headers_path, &tool.headers);
		for (header, value) in &headers {
			self.no_settings(&headers_path.join(header.as_str()), value.as_str());
		}
		self.no_settings(&path.join("body_template"), tool.body_template.as_deref());
		let functions = self.functions(&path.join("functions"), name, url.as_deref(), &tool.functions);
		let url = url?;
		Some(ManagedTool {
			name: name.to_owned(),
			display_name: tool.display_name.as_deref().unwrap_or(name).to_owned(),
			description: given(tool.description.as_ref()),
			source_kind: ToolSourceKind::Http,
			source_config: json!({"method": tool.method, "url": url, "headers": headers, "body_template": tool.body_template}),
			functions,
			settings_schema: Value::Null,
			settings: None,
			system_prompt: given(tool.system_prompt.as_ref()),
			is_enabled: tool.enabled,
			can_test: true,
		})
	}

	/// Tools of the settings pages can have settings of their own, which a tool of the file has not.
	fn no_settings(&mut self, path: &FieldPath, template: Option<&str>) {
		if template.is_some_and(|template| template.contains("{{settings.")) {
			self.error(
				path,
				"A tool in the file has no settings that could be filled in here.",
				"Write the value itself, or `{ env: NAME }` for the whole text.",
			);
		}
	}

	fn functions(&mut self, path: &FieldPath, tool: &str, url: Option<&str>, functions: &[ToolFunctionSection]) -> Vec<CreateToolFunctionRequest> {
		let mut names = HashSet::with_capacity(functions.len());
		let mut resolved = Vec::with_capacity(functions.len());
		for (index, function) in functions.iter().enumerate() {
			let path = path.join(index);
			let name = function.name.as_deref().unwrap_or(tool);
			let name_path = path.join("name");
			let called = if functions.len() == 1 { tool.to_owned() } else { format!("{tool}_{name}") };
			if functions.len() > 1 && function.name.is_none() {
				self.error(&path, "The function has no name.", "Give each function a `name`, since the tool has more than one.");
			} else if !names.insert(name) {
				self.error(&name_path, "Another function of the tool has the same name.", "Give each function its own `name`.");
			} else if function.name.is_some() && !(valid_function_name(name) && valid_function_name(&called)) {
				self.error(&name_path, "Models cannot call a function with this name.", FUNCTION_NAME_FIX);
			}
			if url.is_some_and(|url| function_url(url, function.entrypoint.as_deref()).is_err()) {
				self.error(
					&path.join("entrypoint"),
					"This does not lead to the address of the tool.",
					"Start it with `/` or `?`, or use an address on the same host as `url`.",
				);
			}
			self.no_settings(&path.join("entrypoint"), function.entrypoint.as_deref());
			resolved.push(CreateToolFunctionRequest {
				name: name.to_owned(),
				description: given(function.description.as_ref()),
				input_schema: self.input_schema(&path.join("input_schema"), &function.input_schema),
				entrypoint: function.entrypoint.clone(),
			});
		}
		resolved
	}

	fn input_schema(&mut self, path: &FieldPath, schema: &Map<String, Value>) -> Value {
		if schema.is_empty() {
			return json!({"type": "object", "properties": {}});
		}
		let schema = Value::Object(schema.clone());
		if schema.get("type").and_then(Value::as_str) != Some("object") {
			self.error(path, "The input of a function is a group of fields.", "Add `type: object` and list the fields under `properties`.");
		} else if !jsonschema::meta::is_valid(&schema) {
			self.error(path, "This is not a JSON Schema.", "Compare it with https://json-schema.org/understanding-json-schema.");
		}
		schema
	}

	pub(super) fn mcp_servers(&mut self, path: &FieldPath, servers: &BTreeMap<String, McpServerSection>) -> BTreeMap<String, ManagedMcpServer> {
		self.names(path, "MCP server", MAX_NAME_LEN, servers.iter().map(|(key, server)| (key.as_str(), server.name.as_deref())));
		let mut resolved = BTreeMap::new();
		for (key, server) in servers {
			let path = path.join(key.as_str());
			self.key(&path, key);
			let url_path = path.join("url");
			let url = self.web_address(&url_path, server.url.as_ref());
			if url.as_deref().is_some_and(|url| !is_remote_mcp_url_syntax_allowed(url, McpUrlPolicy::TrustedAdmin)) {
				self.error(&url_path, "MCP servers cannot be reached at this address.", "Leave out the username, the password and the part after `#`.");
			}
			let headers = self.headers(&path.join("headers"), &server.headers);
			let mut config = json!({"url": url, "headers": headers});
			if let Some(oauth) = &server.oauth {
				self.oauth(&path.join("oauth"), oauth, &mut config);
			}
			let server = ManagedMcpServer {
				name: server.name.as_deref().unwrap_or(key).trim().to_owned(),
				connection_config: config,
				is_enabled: server.enabled,
			};
			resolved.insert(key.clone(), server);
		}
		resolved
	}

	fn oauth(&mut self, path: &FieldPath, oauth: &McpOAuthSection, config: &mut Value) {
		let mut resolved = Map::new();
		if let Some(client_id) = self.text(&path.join("client_id"), oauth.client_id.as_ref()) {
			resolved.insert("client_id".to_owned(), Value::String(client_id));
		}
		if !oauth.scopes.is_empty() {
			resolved.insert("scopes".to_owned(), Value::String(oauth.scopes.join(" ")));
		}
		config["oauth"] = Value::Object(resolved);
		let secret_path = path.join("client_secret");
		if oauth.client_secret.is_some() && oauth.client_id.is_none() {
			self.error(&secret_path, "A secret needs the client it belongs to.", "Add `client_id`, or remove `client_secret`.");
		}
		if let Some(secret) = self.secret(&secret_path, oauth.client_secret.as_ref()) {
			config["oauth_secrets"] = json!({"client_secret": secret});
		}
	}
}

/// A text that is not empty.
pub(super) fn given(text: Option<&String>) -> Option<String> {
	text.map(|text| text.trim()).filter(|text| !text.is_empty()).map(str::to_owned)
}

fn resolved_switch(section: &SwitchSection, tool: BuiltinTool) -> ResolvedBuiltin {
	ResolvedBuiltin {
		tool,
		is_enabled: section.enabled,
		system_prompt: given(section.system_prompt.as_ref()),
		settings: None,
		model: None,
	}
}

fn valid_function_name(name: &str) -> bool {
	!name.is_empty() && name.len() <= MAX_FUNCTION_NAME && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
}
