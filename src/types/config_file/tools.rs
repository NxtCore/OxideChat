use super::reference::ConfigText;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

/// What the keys of HTTP tools start with in `config_file_entries`, where built-in tools have theirs too.
pub const HTTP_PREFIX: &str = "http.";

const fn yes() -> bool {
	true
}

/// Tools that models can call besides those of MCP servers.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ToolsSection {
	/// Searches the web and reads pages.
	#[schemars(with = "WebSearchSection")]
	pub web_search: Option<WebSearchSection>,
	/// Lets chat models generate and edit images.
	#[schemars(with = "ImageGenerationSection")]
	pub image_generation: Option<ImageGenerationSection>,
	/// Lets chat models hand tasks to subagents.
	#[schemars(with = "SwitchSection")]
	pub subagents: Option<SwitchSection>,
	/// Lets chat models search the knowledge bases.
	#[schemars(with = "SwitchSection")]
	pub knowledge_search: Option<SwitchSection>,
	/// Tools that send a request to an API. The key names the tool in this file and must stay the same.
	pub http: BTreeMap<String, HttpToolSection>,
}

impl ToolsSection {
	/// Whether the section has a tool with this key, built in or in its `http` part.
	#[must_use]
	pub fn has(&self, key: &str) -> bool {
		match key {
			"web_search" => self.web_search.is_some(),
			"image_generation" => self.image_generation.is_some(),
			"subagents" => self.subagents.is_some(),
			"knowledge_search" => self.knowledge_search.is_some(),
			_ => self.http.contains_key(key),
		}
	}
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum WebSearchProvider {
	Staan,
	Exa,
	Tavily,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum WebSearchRegion {
	Global,
	Eu,
}

/// The search needs `provider` and `api_key` while it is on.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WebSearchSection {
	#[serde(default = "yes")]
	pub enabled: bool,
	#[serde(default)]
	#[schemars(with = "WebSearchProvider")]
	pub provider: Option<WebSearchProvider>,
	/// API key of the search provider.
	#[serde(default)]
	#[schemars(with = "ConfigText")]
	pub api_key: Option<ConfigText>,
	/// Where Exa processes the requests.
	#[serde(default)]
	#[schemars(with = "WebSearchRegion")]
	pub region: Option<WebSearchRegion>,
	/// Instructions for the model while it can use the tool.
	#[serde(default)]
	#[schemars(with = "String")]
	pub system_prompt: Option<String>,
}

/// The tool needs `model` while it is on.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ImageGenerationSection {
	#[serde(default = "yes")]
	pub enabled: bool,
	/// The model that makes the images, as `<provider>/<model>`.
	#[serde(default)]
	#[schemars(with = "String")]
	pub model: Option<String>,
	/// Instructions for the model while it can use the tool.
	#[serde(default)]
	#[schemars(with = "String")]
	pub system_prompt: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SwitchSection {
	#[serde(default = "yes")]
	pub enabled: bool,
	/// Instructions for the model while it can use the tool.
	#[serde(default)]
	#[schemars(with = "String")]
	pub system_prompt: Option<String>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "UPPERCASE")]
pub enum HttpToolMethod {
	#[default]
	Get,
	Post,
	Put,
	Patch,
	Delete,
}

/// A tool that sends a request to an API. `{{input.<field>}}` in the address, a header or the body stands for what the model
/// passes.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct HttpToolSection {
	/// Name models call the tool by; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub name: Option<String>,
	/// Name shown to users; `name` when left out.
	#[serde(default)]
	#[schemars(with = "String", length(max = 255))]
	pub display_name: Option<String>,
	/// What the tool does, for users and models.
	#[serde(default)]
	#[schemars(with = "String")]
	pub description: Option<String>,
	#[serde(default = "yes")]
	pub enabled: bool,
	/// Address of the API.
	#[schemars(required, with = "ConfigText")]
	pub url: Option<ConfigText>,
	#[serde(default)]
	pub method: HttpToolMethod,
	/// Headers sent with every request.
	#[serde(default)]
	pub headers: BTreeMap<String, ConfigText>,
	/// Body of the request; the input of the model as JSON when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub body_template: Option<String>,
	/// Instructions for the model while it can use the tool.
	#[serde(default)]
	#[schemars(with = "String")]
	pub system_prompt: Option<String>,
	/// What the model can call.
	#[serde(default)]
	#[schemars(required, length(min = 1))]
	pub functions: Vec<ToolFunctionSection>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ToolFunctionSection {
	/// Name of the function; the name of the tool when left out, which only a single function can do.
	#[serde(default)]
	#[schemars(with = "String")]
	pub name: Option<String>,
	/// What the function does, for the model; that of the tool when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub description: Option<String>,
	/// Path that is added to the address of the tool, such as `/search?q={{input.query}}`.
	#[serde(default)]
	#[schemars(with = "String", length(max = 255))]
	pub entrypoint: Option<String>,
	/// JSON Schema of the input; none when left out.
	#[serde(default)]
	pub input_schema: Map<String, Value>,
}

/// An MCP server, reached over Streamable HTTP. Its tools are added when it answers.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct McpServerSection {
	/// Name shown to users and used in the names of its tools; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub name: Option<String>,
	/// Address of the server, such as `https://mcp.example.com/mcp`.
	#[schemars(required, with = "ConfigText")]
	pub url: Option<ConfigText>,
	/// Headers sent with every request.
	#[serde(default)]
	pub headers: BTreeMap<String, ConfigText>,
	/// Users sign in to the server with their own accounts. Write `oauth: {}` when the server registers clients on its own.
	#[serde(default)]
	#[schemars(with = "McpOAuthSection")]
	pub oauth: Option<McpOAuthSection>,
	#[serde(default = "yes")]
	pub enabled: bool,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct McpOAuthSection {
	/// Client registered at the server by hand.
	#[schemars(with = "ConfigText")]
	pub client_id: Option<ConfigText>,
	#[schemars(with = "ConfigText")]
	pub client_secret: Option<ConfigText>,
	/// Scopes to ask for; those the server names when left out.
	pub scopes: Vec<String>,
}
