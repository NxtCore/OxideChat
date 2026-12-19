//! HTTP tool executor for REST API-based tools.

use async_trait::async_trait;
use reqwest::RequestBuilder;
use serde_json::Value;
use std::collections::HashMap;
use std::fmt::Write;
use std::time::Duration;

use super::executor::{ToolContext, ToolError, ToolExecutor};
use crate::utils::outbound::{OutboundError, guarded_client_with_options, private_hosts_allowed};

/// Largest response body an HTTP tool may return.
pub const MAX_TOOL_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const DEFAULT_HTTP_TIMEOUT: Duration = Duration::from_secs(30);

/// HTTP source configuration
#[derive(Debug, Clone)]
pub struct HttpConfig {
	pub url: String,
	pub method: String,
	pub headers: HashMap<String, String>,
	pub body_template: Option<String>,
}

/// The URL a function of an HTTP tool calls: the tool URL, with a relative entrypoint appended.
///
/// # Errors
/// Returns `ToolError::InvalidInput` if the entrypoint cannot be parsed or if the resolved URL changes
/// scheme, host, port, or userinfo relative to `base_url`. A tool URL with settings in its host is checked
/// again once they are filled in (`resolve_url`), so a relative entrypoint is only checked here when it parses.
pub fn function_url(base_url: &str, entrypoint: Option<&str>) -> Result<String, ToolError> {
	let Some(entrypoint) = entrypoint else {
		return Ok(base_url.to_string());
	};

	let is_abs_http = entrypoint.get(..7).is_some_and(|p| p.eq_ignore_ascii_case("http://"))
		|| entrypoint.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("https://"));

	let candidate = if is_abs_http {
		entrypoint.to_string()
	} else if entrypoint.starts_with('/') && !entrypoint.starts_with("//") {
		format!("{}{}", base_url.trim_end_matches('/'), entrypoint)
	} else if entrypoint.starts_with('?') {
		format!("{base_url}{entrypoint}")
	} else {
		return Err(ToolError::InvalidInput("Function entrypoint must stay on the tool's host".to_string()));
	};

	let base = match HttpExecutor::parse_http_url(base_url) {
		Ok(base) => base,
		Err(_) if !is_abs_http => return Ok(candidate),
		Err(error) => return Err(error),
	};
	let resolved = HttpExecutor::parse_http_url(&candidate)?;
	if !crate::utils::outbound::same_origin(base.as_str(), resolved.as_str())
		|| resolved.username() != base.username()
		|| resolved.password() != base.password()
	{
		return Err(ToolError::InvalidInput("Function entrypoint must stay on the tool's host".to_string()));
	}
	Ok(candidate)
}

/// Executor for HTTP-based tools
pub struct HttpExecutor {
	name: String,
	config: HttpConfig,
	allow_private: bool,
}

impl HttpExecutor {
	/// Create a new HTTP executor
	///
	/// # Arguments
	/// * `name` - Tool name for logging
	/// * `config` - HTTP configuration
	///
	/// # Errors
	/// Returns `ToolError::HttpError` if the executor cannot be initialized
	pub fn new(name: String, config: HttpConfig) -> Result<Self, ToolError> {
		Ok(Self {
			name,
			config,
			allow_private: private_hosts_allowed(),
		})
	}

	/// Whether the tool may reach private and loopback addresses and plain `http`, as an admin's system tool may;
	/// replaces the `OIDC_ALLOW_PRIVATE_HOSTS` default. Link-local and metadata addresses stay refused.
	#[must_use]
	pub fn with_allow_private(mut self, allow_private: bool) -> Self {
		self.allow_private = allow_private;
		self
	}

	/// Percent-encode everything but unreserved characters, so a value stays one path segment or one query value
	fn encode_url_value(value: &str) -> String {
		let mut encoded = String::with_capacity(value.len());
		for byte in value.bytes() {
			if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
				encoded.push(char::from(byte));
			} else {
				let _ = write!(encoded, "%{byte:02X}");
			}
		}
		encoded
	}

	/// Substitute settings values raw and input values percent-encoded into a URL template
	fn substitute_url(template: &str, settings: &Value, input: &Value) -> String {
		let mut result = Self::substitute_template(template, settings, &Value::Null);
		if let Value::Object(input_map) = input {
			for (key, value) in input_map {
				let placeholder = format!("{{{{input.{key}}}}}");
				let text = match value {
					Value::String(s) => Self::encode_url_value(s),
					other => Self::encode_url_value(&other.to_string()),
				};
				result = result.replace(&placeholder, &text);
			}
		}
		result
	}

	/// Substitute settings values into a string template
	fn substitute_template(template: &str, settings: &Value, input: &Value) -> String {
		let mut result = template.to_string();

		if let Value::Object(settings_map) = settings {
			for (key, value) in settings_map {
				let placeholder = format!("{{{{settings.{key}}}}}");
				if let Value::String(s) = value {
					result = result.replace(&placeholder, s);
				}
			}
		}

		if let Value::Object(input_map) = input {
			for (key, value) in input_map {
				let placeholder = format!("{{{{input.{key}}}}}");
				if let Value::String(s) = value {
					result = result.replace(&placeholder, s);
				} else {
					result = result.replace(&placeholder, &value.to_string());
				}
			}
		}

		result
	}

	/// Resolve a placeholder spanning an entire string to its typed JSON value
	fn exact_placeholder(text: &str, settings: &Value, input: &Value) -> Option<Value> {
		let inner = text.strip_prefix("{{")?.strip_suffix("}}")?;
		let (scope, key) = inner.split_once('.')?;
		match scope {
			"input" => input.get(key).cloned(),
			"settings" => settings.get(key).cloned(),
			_ => None,
		}
	}

	/// Recursively substitute placeholders inside a parsed JSON value
	fn substitute_json(node: &Value, settings: &Value, input: &Value) -> Value {
		match node {
			Value::String(text) => match Self::exact_placeholder(text, settings, input) {
				Some(value) => value,
				None => Value::String(Self::substitute_template(text, settings, input)),
			},
			Value::Array(items) => Value::Array(items.iter().map(|item| Self::substitute_json(item, settings, input)).collect()),
			Value::Object(map) => Value::Object(map.iter().map(|(key, value)| (key.clone(), Self::substitute_json(value, settings, input))).collect()),
			other => other.clone(),
		}
	}

	/// Substitute placeholders in a body template, keeping JSON structure when the template parses as JSON
	fn substitute_body(template: &str, settings: &Value, input: &Value) -> String {
		match serde_json::from_str::<Value>(template) {
			Ok(parsed) => match serde_json::to_string(&Self::substitute_json(&parsed, settings, input)) {
				Ok(body) => body,
				Err(_) => Self::substitute_template(template, settings, input),
			},
			Err(_) => Self::substitute_template(template, settings, input),
		}
	}

	/// Parse a URL and require an http or https scheme
	fn parse_http_url(text: &str) -> Result<reqwest::Url, ToolError> {
		let parsed = reqwest::Url::parse(text).map_err(|e| ToolError::InvalidInput(format!("Invalid tool URL: {e}")))?;
		if !matches!(parsed.scheme(), "http" | "https") {
			return Err(ToolError::InvalidInput("Tool URL must use http or https".to_string()));
		}
		Ok(parsed)
	}

	/// Substitute the URL template and verify the result stays on the configured origin and path depth
	fn resolve_url(&self, settings: &Value, input: &Value) -> Result<String, ToolError> {
		let base_text = Self::substitute_template(&self.config.url, settings, &Value::Null);
		let base = Self::parse_http_url(&base_text)?;
		let url = Self::substitute_url(&self.config.url, settings, input);
		let parsed = Self::parse_http_url(&url)?;
		if parsed.origin() != base.origin() || parsed.username() != base.username() || parsed.password() != base.password() {
			return Err(ToolError::InvalidInput("Tool URL must stay on the configured host".to_string()));
		}
		if parsed.path_segments().map(Iterator::count) != base.path_segments().map(Iterator::count) {
			return Err(ToolError::InvalidInput("Tool URL must stay on the configured path".to_string()));
		}
		Ok(url)
	}

	/// Apply configured headers with substitution, rejecting control characters in substituted values
	fn apply_headers(&self, request: RequestBuilder, settings: &Value, input: &Value) -> Result<RequestBuilder, ToolError> {
		let mut request = request;
		for (key, value) in &self.config.headers {
			let substituted = Self::substitute_template(value, settings, input);
			if substituted.chars().any(char::is_control) {
				return Err(ToolError::InvalidInput(format!("Header '{key}' value contains control characters")));
			}
			request = request.header(key.as_str(), substituted);
		}
		Ok(request)
	}
}

#[async_trait]
impl ToolExecutor for HttpExecutor {
	async fn execute(&self, input: Value, ctx: &ToolContext) -> Result<Value, ToolError> {
		let url = self.resolve_url(&ctx.settings, &input)?;
		let timeout = ctx.timeout_ms.map_or(DEFAULT_HTTP_TIMEOUT, Duration::from_millis);
		let (client, parsed_url) = guarded_client_with_options(&url, timeout, self.allow_private).await.map_err(|error| match error {
			OutboundError::InvalidUrl | OutboundError::Blocked => ToolError::InvalidInput(error.to_string()),
			OutboundError::Lookup | OutboundError::Client(_) => ToolError::HttpError(error.to_string()),
		})?;

		let request = match self.config.method.to_uppercase().as_str() {
			"GET" => client.get(parsed_url),
			"POST" => client.post(parsed_url),
			"PUT" => client.put(parsed_url),
			"DELETE" => client.delete(parsed_url),
			"PATCH" => client.patch(parsed_url),
			method => return Err(ToolError::InvalidInput(format!("Unsupported HTTP method: {method}"))),
		};

		let request = self.apply_headers(request, &ctx.settings, &input)?;

		let request = if let Some(body_template) = &self.config.body_template {
			request.body(Self::substitute_body(body_template, &ctx.settings, &input))
		} else if matches!(self.config.method.to_uppercase().as_str(), "POST" | "PUT" | "PATCH") {
			request.json(&input)
		} else {
			request
		};

		let request = match ctx.timeout_ms {
			Some(timeout_ms) => request.timeout(Duration::from_millis(timeout_ms)),
			None => request,
		};

		let response = request.send().await.map_err(|e| ToolError::HttpError(format!("HTTP request failed: {}", e.without_url())))?;

		let status = response.status();
		let body = crate::utils::outbound::read_limited(response, MAX_TOOL_RESPONSE_BYTES)
			.await
			.map_err(|e| ToolError::HttpError(format!("Failed to read response body: {e}")))?;
		let body = String::from_utf8_lossy(&body).into_owned();

		if !status.is_success() {
			tracing::debug!(tool = %self.name, status = %status, body = %body, "HTTP tool upstream returned an error status");
			return Err(ToolError::HttpError(format!("HTTP {status}")));
		}

		match serde_json::from_str::<Value>(&body) {
			Ok(json) => Ok(json),
			Err(_) => Ok(Value::String(body)),
		}
	}
}
