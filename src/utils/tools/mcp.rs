//! MCP (Model Context Protocol) client for external tool servers.
//!
//! Supports the Streamable HTTP transport (MCP 2025-03-26+). Server-side
//! `stdio` servers are not supported until they can run in a sandbox.

use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use arc_swap::{ArcSwap, ArcSwapOption};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use tokio::net::lookup_host;

use super::executor::ToolError;

#[derive(Debug, Serialize, Deserialize)]
struct JsonRpcRequest {
	jsonrpc: String,
	id: u64,
	method: String,
	#[serde(skip_serializing_if = "Option::is_none")]
	params: Option<Value>,
}

#[derive(Debug, Serialize, Deserialize)]
struct JsonRpcResponse {
	jsonrpc: String,
	id: u64,
	#[serde(skip_serializing_if = "Option::is_none")]
	result: Option<Value>,
	#[serde(skip_serializing_if = "Option::is_none")]
	error: Option<JsonRpcError>,
}

#[derive(Debug, Serialize, Deserialize)]
struct JsonRpcError {
	code: i32,
	message: String,
	#[serde(skip_serializing_if = "Option::is_none")]
	data: Option<Value>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct McpToolInfo {
	pub name: String,
	pub description: Option<String>,
	#[serde(rename = "inputSchema")]
	pub input_schema: Value,
}

#[derive(Debug, Serialize, Deserialize)]
struct ListToolsResult {
	tools: Vec<McpToolInfo>,
}

#[derive(Debug, Serialize, Deserialize)]
struct CallToolResult {
	content: Vec<McpContent>,
	#[serde(rename = "isError", default)]
	is_error: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct McpContent {
	#[serde(rename = "type")]
	content_type: String,
	text: Option<String>,
}

#[async_trait]
trait McpTransport: Send + Sync {
	async fn send(&self, request: JsonRpcRequest) -> Result<JsonRpcResponse, ToolError>;
	async fn close(&self) -> Result<(), ToolError>;
}

/// MCP protocol version advertised on initialize and on every subsequent request.
const MCP_PROTOCOL_VERSION: &str = "2025-06-18";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpUrlPolicy {
	PublicOnly,
	TrustedAdmin,
}

#[must_use]
pub fn is_remote_mcp_url_syntax_allowed(url: &str, policy: McpUrlPolicy) -> bool {
	parse_remote_mcp_url(url, policy).is_ok()
}

pub async fn validate_remote_mcp_url(url: &str, policy: McpUrlPolicy) -> Result<(), ToolError> {
	validate_and_resolve_remote_mcp_url(url, policy).await.map(|_| ())
}

/// Parse, policy-check, and resolve `url` exactly once, returning every
/// resolved socket address after validating each against `policy`.
///
/// The returned addresses are meant to be pinned into the HTTP client with
/// `reqwest::ClientBuilder::resolve_to_addrs`, so the actual connection can
/// only be established to the addresses validated here and DNS cannot rebind
/// the host between validation and connect.
pub async fn validate_and_resolve_remote_mcp_url(url: &str, policy: McpUrlPolicy) -> Result<Vec<SocketAddr>, ToolError> {
	let parsed = parse_remote_mcp_url(url, policy)?;

	let host = parsed.host_str().ok_or_else(|| ToolError::McpError("MCP URL must include a host".to_string()))?;
	let port = parsed
		.port_or_known_default()
		.ok_or_else(|| ToolError::McpError("MCP URL must include a valid port".to_string()))?;
	let literal_ip = host.trim_start_matches('[').trim_end_matches(']').parse::<IpAddr>().ok();
	let addrs: Vec<SocketAddr> = match literal_ip {
		Some(ip) => vec![SocketAddr::new(ip, port)],
		None => lookup_host((host, port))
			.await
			.map_err(|e| ToolError::McpError(format!("Failed to resolve MCP URL host: {e}")))?
			.collect(),
	};

	if addrs.is_empty() {
		return Err(ToolError::McpError("MCP URL host did not resolve".to_string()));
	}

	for addr in &addrs {
		let allowed = match policy {
			McpUrlPolicy::TrustedAdmin => crate::utils::outbound::is_allowed_ip(addr.ip(), true),
			McpUrlPolicy::PublicOnly => is_public_ip(addr.ip()),
		};
		if !allowed {
			return Err(ToolError::McpError("MCP URL resolves to a restricted network address".to_string()));
		}
	}

	Ok(addrs)
}

pub(crate) fn parse_remote_mcp_url(url: &str, policy: McpUrlPolicy) -> Result<reqwest::Url, ToolError> {
	let parsed = reqwest::Url::parse(url.trim()).map_err(|e| ToolError::McpError(format!("Invalid MCP URL: {e}")))?;

	match parsed.scheme() {
		"http" | "https" => {}
		_ => return Err(ToolError::McpError("MCP URL must use http or https".to_string())),
	}

	if parsed.host_str().is_none() {
		return Err(ToolError::McpError("MCP URL must include a host".to_string()));
	}
	if !parsed.username().is_empty() || parsed.password().is_some() {
		return Err(ToolError::McpError("MCP URL must not contain credentials".to_string()));
	}

	if policy == McpUrlPolicy::PublicOnly && parsed.host_str().is_some_and(is_restricted_hostname) {
		return Err(ToolError::McpError("MCP URL host is restricted".to_string()));
	}

	Ok(parsed)
}

/// Whether `url` points at the user's own machine (`localhost`, `127.0.0.1`, `*.localhost`, `*.local`), which only their
/// browser can reach; the list matches the `connect-src` hosts in `nginx.conf`.
#[must_use]
pub fn is_browser_mcp_url(url: &str) -> bool {
	let Ok(parsed) = reqwest::Url::parse(url.trim()) else {
		return false;
	};
	if !matches!(parsed.scheme(), "http" | "https") || !parsed.username().is_empty() || parsed.password().is_some() {
		return false;
	}
	let host = parsed.host_str().unwrap_or_default().trim_end_matches('.').to_ascii_lowercase();
	host == "localhost" || host == "127.0.0.1" || host.ends_with(".localhost") || host.ends_with(".local")
}

pub(crate) fn is_restricted_hostname(host: &str) -> bool {
	let lower = host.trim_end_matches('.').to_ascii_lowercase();
	lower == "localhost" || lower.ends_with(".localhost") || lower.ends_with(".local") || lower.ends_with(".internal")
}

#[must_use]
pub(crate) fn is_public_ip(ip: IpAddr) -> bool {
	match ip {
		IpAddr::V4(ip) => is_public_ipv4(ip),
		IpAddr::V6(ip) => is_public_ipv6(ip),
	}
}

pub(crate) fn is_public_ipv4(ip: Ipv4Addr) -> bool {
	!(ip.is_private()
		|| ip.is_loopback()
		|| ip.is_link_local()
		|| ip.is_broadcast()
		|| ip.is_documentation()
		|| ip.is_unspecified()
		|| ip.octets()[0] == 0
		|| ip.octets()[0] >= 224
		|| ip.octets()[0] == 100 && (64..=127).contains(&ip.octets()[1]))
}

#[must_use]
pub(crate) fn is_public_ipv6(ip: Ipv6Addr) -> bool {
	if let Some(v4) = ip.to_ipv4_mapped() {
		return is_public_ipv4(v4);
	}
	if let Some(v4) = ip.to_ipv4() {
		return is_public_ipv4(v4);
	}
	let segs = ip.segments();
	!(ip.is_loopback()
		|| ip.is_unspecified()
		|| ip.is_unique_local()
		|| ip.is_unicast_link_local()
		|| segs[0] & 0xffc0 == 0xfe80
		|| segs[0] & 0xff00 == 0xff00
		|| (segs[0] == 0x2001 && segs[1] == 0x0db8)
		|| (segs[0] == 0x0064 && segs[1] == 0xff9b && segs[2] == 0 && segs[3] == 0)
		|| segs[0] == 0x2002
		|| (segs[0] == 0x2001 && segs[1] == 0x0000))
}

/// Streamable HTTP transport (MCP 2025-03-26+).
///
/// A single endpoint receives JSON-RPC via `POST`. The server may answer with a
/// plain JSON body or a `text/event-stream` (SSE) response carrying the JSON-RPC
/// message(s); both are handled. The `Mcp-Session-Id` returned on `initialize`
/// is echoed back on every following request.
struct StreamableHttpTransport {
	url: String,
	headers: HashMap<String, String>,
	client: reqwest::Client,
	url_policy: McpUrlPolicy,
	request_id: AtomicU64,
	session_id: ArcSwapOption<String>,
}

/// Builds an HTTP client that can only reach `resolved_addrs` for the host of `url` and never follows redirects.
fn pinned_client(url: &str, url_policy: McpUrlPolicy, resolved_addrs: &[SocketAddr]) -> Result<reqwest::Client, ToolError> {
	let parsed = parse_remote_mcp_url(url, url_policy)?;
	let host = parsed.host_str().ok_or_else(|| ToolError::McpError("MCP URL must include a host".to_string()))?;
	reqwest::Client::builder()
		.timeout(std::time::Duration::from_secs(30))
		.redirect(reqwest::redirect::Policy::none())
		.user_agent("OxideChat")
		.resolve_to_addrs(host, resolved_addrs)
		.build()
		.map_err(|e| ToolError::McpError(format!("Failed to create HTTP client: {e}")))
}

/// Resolves and checks `url` under `url_policy` and returns a client pinned to the checked addresses.
///
/// # Errors
///
/// Returns an error when the URL is not allowed, does not resolve or the client cannot be built.
pub async fn guarded_mcp_client(url: &str, url_policy: McpUrlPolicy) -> Result<reqwest::Client, ToolError> {
	let resolved_addrs = validate_and_resolve_remote_mcp_url(url, url_policy).await?;
	pinned_client(url, url_policy, &resolved_addrs)
}

impl StreamableHttpTransport {
	pub fn new(url: String, headers: HashMap<String, String>, url_policy: McpUrlPolicy, resolved_addrs: &[SocketAddr]) -> Result<Self, ToolError> {
		let client = pinned_client(&url, url_policy, resolved_addrs)?;

		Ok(Self {
			url,
			headers,
			client,
			url_policy,
			request_id: AtomicU64::new(1),
			session_id: ArcSwapOption::empty(),
		})
	}

	fn request(&self, method: reqwest::Method) -> reqwest::RequestBuilder {
		let mut req = self.client.request(method, &self.url);
		for (key, value) in &self.headers {
			req = req.header(key.as_str(), value.as_str());
		}
		req.header("MCP-Protocol-Version", MCP_PROTOCOL_VERSION)
	}

	fn take_close_request(&self) -> Option<reqwest::RequestBuilder> {
		let session = self.session_id.swap(None)?;
		Some(self.request(reqwest::Method::DELETE).header("Mcp-Session-Id", session.as_str()))
	}
}

impl Drop for StreamableHttpTransport {
	fn drop(&mut self) {
		// A displaced pool entry can still have active callers. Only the last owner retires it.
		if let (Some(request), Ok(runtime)) = (self.take_close_request(), tokio::runtime::Handle::try_current()) {
			runtime.spawn(async move {
				let _ = request.send().await;
			});
		}
	}
}

/// A JSON-RPC response with no payload, used for accepted notifications.
fn empty_response(id: u64) -> JsonRpcResponse {
	JsonRpcResponse {
		jsonrpc: "2.0".to_string(),
		id,
		result: None,
		error: None,
	}
}

/// Extract the JSON-RPC response for `expected_id` from an SSE (`text/event-stream`)
/// body. Non-matching data events (e.g. server notifications) are skipped; the
/// first parseable message is used as a fallback if no id matches.
fn parse_sse_response(body: &str, expected_id: u64) -> Result<JsonRpcResponse, ToolError> {
	let mut data_lines: Vec<String> = Vec::new();
	let mut events: Vec<String> = Vec::new();

	for line in body.lines() {
		if line.is_empty() {
			if !data_lines.is_empty() {
				events.push(data_lines.join("\n"));
				data_lines.clear();
			}
		} else if let Some(rest) = line.strip_prefix("data:") {
			data_lines.push(rest.strip_prefix(' ').unwrap_or(rest).to_string());
		}
	}
	if !data_lines.is_empty() {
		events.push(data_lines.join("\n"));
	}

	let mut fallback: Option<JsonRpcResponse> = None;
	for payload in events {
		if let Ok(resp) = serde_json::from_str::<JsonRpcResponse>(&payload) {
			if resp.id == expected_id {
				return Ok(resp);
			}
			if fallback.is_none() {
				fallback = Some(resp);
			}
		}
	}

	fallback.ok_or_else(|| ToolError::McpError("No JSON-RPC response found in SSE stream".to_string()))
}

#[async_trait]
impl McpTransport for StreamableHttpTransport {
	async fn send(&self, mut request: JsonRpcRequest) -> Result<JsonRpcResponse, ToolError> {
		parse_remote_mcp_url(&self.url, self.url_policy)?;

		let expected_id = self.request_id.fetch_add(1, Ordering::Relaxed);
		request.id = expected_id;

		let mut req = self.request(reqwest::Method::POST)
			.header(reqwest::header::CONTENT_TYPE, "application/json")
			.header(reqwest::header::ACCEPT, "application/json, text/event-stream");

		if let Some(session_id) = self.session_id.load_full() {
			req = req.header("Mcp-Session-Id", session_id.as_str());
		}

		let response = req
			.json(&request)
			.send()
			.await
			.map_err(|e| ToolError::McpError(format!("HTTP request failed: {}", e.without_url())))?;

		if let Some(session_id) = response.headers().get("mcp-session-id").and_then(|v| v.to_str().ok()) {
			self.session_id.store(Some(Arc::new(session_id.to_string())));
		}

		let status = response.status();
		let content_type = response
			.headers()
			.get(reqwest::header::CONTENT_TYPE)
			.and_then(|v| v.to_str().ok())
			.unwrap_or("")
			.to_lowercase();

		if status == reqwest::StatusCode::UNAUTHORIZED {
			return Err(ToolError::McpUnauthorized);
		}
		if !status.is_success() {
			return Err(ToolError::McpError(format!("MCP server returned HTTP {status}")));
		}

		if status == reqwest::StatusCode::ACCEPTED {
			return Ok(empty_response(expected_id));
		}

		let body = crate::utils::outbound::read_limited(response, super::http::MAX_TOOL_RESPONSE_BYTES)
			.await
			.map_err(|e| ToolError::McpError(format!("Failed to read response: {e}")))?;
		let body = String::from_utf8_lossy(&body);

		if content_type.contains("text/event-stream") {
			return parse_sse_response(&body, expected_id);
		}

		if body.trim().is_empty() {
			return Ok(empty_response(expected_id));
		}

		serde_json::from_str(&body).map_err(|e| ToolError::McpError(format!("Failed to parse response: {e}")))
	}

	async fn close(&self) -> Result<(), ToolError> {
		if let Some(request) = self.take_close_request() {
			let _ = request.send().await;
		}
		Ok(())
	}
}

pub struct McpClient {
	transport: Box<dyn McpTransport>,
}

impl McpClient {
	/// Create a new MCP client with the Streamable HTTP transport.
	///
	/// The host is resolved and validated once here and the HTTP client is
	/// pinned to the validated addresses, so later requests cannot be rebound
	/// to a different IP by DNS. The connection is initialized before returning
	/// so the client is ready to use.
	pub async fn new_http(url: String, headers: HashMap<String, String>, url_policy: McpUrlPolicy) -> Result<Self, ToolError> {
		let resolved_addrs = validate_and_resolve_remote_mcp_url(&url, url_policy).await?;
		let transport = StreamableHttpTransport::new(url, headers, url_policy, &resolved_addrs)?;
		let client = Self {
			transport: Box::new(transport),
		};
		client.initialize().await?;
		Ok(client)
	}

	/// Initialize the MCP connection
	pub async fn initialize(&self) -> Result<(), ToolError> {
		let request = JsonRpcRequest {
			jsonrpc: "2.0".to_string(),
			id: 0,
			method: "initialize".to_string(),
			params: Some(json!({
				"protocolVersion": MCP_PROTOCOL_VERSION,
				"capabilities": {},
				"clientInfo": {
					"name": "OxideChat",
					"version": "0.1.0"
				}
			})),
		};

		let response = self.transport.send(request).await?;

		if let Some(error) = response.error {
			return Err(ToolError::McpError(format!("Initialize failed: {}", error.message)));
		}

		let notification = JsonRpcRequest {
			jsonrpc: "2.0".to_string(),
			id: 0,
			method: "notifications/initialized".to_string(),
			params: None,
		};
		let _ = self.transport.send(notification).await;

		Ok(())
	}

	pub async fn list_tools(&self) -> Result<Vec<McpToolInfo>, ToolError> {
		let request = JsonRpcRequest {
			jsonrpc: "2.0".to_string(),
			id: 0,
			method: "tools/list".to_string(),
			params: None,
		};

		let response = self.transport.send(request).await?;

		if let Some(error) = response.error {
			return Err(ToolError::McpError(format!("List tools failed: {}", error.message)));
		}

		let result: ListToolsResult =
			serde_json::from_value(response.result.unwrap_or_default()).map_err(|e| ToolError::McpError(format!("Failed to parse tools list: {e}")))?;

		Ok(result.tools)
	}

	pub async fn call_tool(&self, tool_name: &str, arguments: Value) -> Result<Value, ToolError> {
		let request = JsonRpcRequest {
			jsonrpc: "2.0".to_string(),
			id: 0,
			method: "tools/call".to_string(),
			params: Some(json!({
				"name": tool_name,
				"arguments": arguments
			})),
		};

		let response = self.transport.send(request).await?;

		if let Some(error) = response.error {
			return Err(ToolError::McpError(format!("Tool call failed: {}", error.message)));
		}

		let result: CallToolResult =
			serde_json::from_value(response.result.unwrap_or_default()).map_err(|e| ToolError::McpError(format!("Failed to parse tool result: {e}")))?;

		if result.is_error {
			let error_text: String = result.content.iter().filter_map(|c| c.text.as_deref()).collect::<Vec<_>>().join("\n");
			return Err(ToolError::ExecutionFailed(error_text));
		}

		let text: String = result.content.iter().filter_map(|c| c.text.as_deref()).collect::<Vec<_>>().join("\n");

		Ok(json!({ "result": text }))
	}

	pub async fn close(&self) -> Result<(), ToolError> {
		self.transport.close().await
	}
}

type PoolEntries = HashMap<uuid::Uuid, Arc<PooledClient>>;

fn elapsed_millis() -> u64 {
	static START: OnceLock<std::time::Instant> = OnceLock::new();
	u64::try_from(START.get_or_init(std::time::Instant::now).elapsed().as_millis()).unwrap_or(u64::MAX)
}

/// A pooled MCP client together with the time it was last used, in milliseconds since process start.
struct PooledClient {
	version: ClientVersion,
	client: Arc<McpClient>,
	last_used: AtomicU64,
}

/// A server edit or a new bearer requires a new initialized transport.
pub type ClientVersion = (chrono::DateTime<chrono::Utc>, Option<[u8; 32]>);

/// Process-lifetime cache keyed by server ID or OAuth connection ID.
///
/// Reusing a client lets a single chat's multiple tool calls share one
/// initialized connection instead of spawning/killing a server per call.
#[derive(Clone, Default)]
pub struct McpConnectionPool {
	inner: Arc<ArcSwap<PoolEntries>>,
}

impl std::fmt::Debug for McpConnectionPool {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("McpConnectionPool").finish()
	}
}

impl McpConnectionPool {
	#[must_use]
	pub fn new() -> Self {
		Self::default()
	}

	/// Return a cached client for the server, updating its last-used time.
	pub async fn get(&self, id: &uuid::Uuid, version: ClientVersion) -> Option<Arc<McpClient>> {
		let map = self.inner.load();
		let pooled = map.get(id).filter(|entry| entry.version == version)?;
		pooled.last_used.store(elapsed_millis(), Ordering::Relaxed);
		Some(Arc::clone(&pooled.client))
	}

	/// Insert a freshly connected client into the pool.
	pub async fn insert(&self, id: uuid::Uuid, version: ClientVersion, client: Arc<McpClient>) {
		let pooled = Arc::new(PooledClient {
			version,
			client,
			last_used: AtomicU64::new(elapsed_millis()),
		});
		self.inner.rcu(|map| {
			let mut next = PoolEntries::clone(map);
			next.insert(id, Arc::clone(&pooled));
			Arc::new(next)
		});
	}

	/// Remove the cache reference. The transport closes when the last caller releases it.
	pub async fn evict(&self, id: &uuid::Uuid) {
		self.remove(id, None);
	}

	/// A late failure must not evict a replacement installed under the same key.
	pub fn evict_failed(&self, id: &uuid::Uuid, failed: &Arc<McpClient>) {
		self.remove(id, Some(failed));
	}

	fn remove(&self, id: &uuid::Uuid, expected: Option<&Arc<McpClient>>) {
		self.inner.rcu(|map| {
			if let Some(expected) = expected
				&& !map.get(id).is_some_and(|entry| Arc::ptr_eq(&entry.client, expected))
			{
				return Arc::clone(map);
			}
			let mut next = PoolEntries::clone(map);
			next.remove(id);
			Arc::new(next)
		});
	}

	/// Remove idle entries without closing sessions still in use by long-running calls.
	pub async fn reap_idle(&self, max_idle: std::time::Duration) -> usize {
		let idle_ms = u64::try_from(max_idle.as_millis()).unwrap_or(u64::MAX);
		let now = elapsed_millis();
		let mut reaped = 0;
		self.inner.rcu(|map| {
			let mut next = PoolEntries::clone(map);
			next.retain(|_, pooled| now.saturating_sub(pooled.last_used.load(Ordering::Relaxed)) <= idle_ms);
			reaped = map.len() - next.len();
			Arc::new(next)
		});
		reaped
	}
}
