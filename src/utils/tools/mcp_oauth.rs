//! OAuth for remote MCP servers, after the MCP authorization spec.
//!
//! A 401 from the server points at its protected resource metadata, which names the authorization server; its
//! metadata gives the endpoints. Clients register dynamically when the server allows it, sign in with the
//! authorization code flow, PKCE and the `resource` parameter, and refresh their tokens.

use super::mcp::{McpUrlPolicy, guarded_mcp_client};
use crate::types::tools::McpAuthError;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use serde::Deserialize;
use serde_json::{Value, json};

const MAX_METADATA_BYTES: usize = 256 * 1024;

/// The authorization server that signs users in to one MCP server.
#[derive(Debug, Clone)]
pub struct AuthServer {
	pub authorization_endpoint: String,
	pub token_endpoint: String,
	pub registration_endpoint: Option<String>,
	/// The canonical URI of the MCP server that tokens are requested for.
	pub resource: String,
	pub scopes: Vec<String>,
}

/// A client registered at an authorization server, or entered by an admin.
#[derive(Debug, Clone)]
pub struct ClientCredentials {
	pub client_id: String,
	pub client_secret: Option<String>,
}

/// Tokens returned by a token endpoint.
#[derive(Debug, Deserialize)]
pub struct TokenSet {
	pub access_token: String,
	pub refresh_token: Option<String>,
	pub expires_in: Option<i64>,
	pub id_token: Option<String>,
}

#[derive(Deserialize)]
struct ResourceMetadata {
	resource: Option<String>,
	#[serde(default)]
	authorization_servers: Vec<String>,
	#[serde(default)]
	scopes_supported: Vec<String>,
}

#[derive(Deserialize)]
struct ServerMetadata {
	authorization_endpoint: String,
	token_endpoint: String,
	registration_endpoint: Option<String>,
	#[serde(default)]
	scopes_supported: Vec<String>,
}

#[derive(Deserialize)]
struct Registration {
	client_id: String,
	client_secret: Option<String>,
}

async fn client_for(url: &str, policy: McpUrlPolicy) -> Result<reqwest::Client, McpAuthError> {
	let parsed = reqwest::Url::parse(url).map_err(|_| McpAuthError::Unsupported)?;
	if policy == McpUrlPolicy::PublicOnly && parsed.scheme() != "https" {
		return Err(McpAuthError::Unsupported);
	}
	guarded_mcp_client(url, policy).await.map_err(|_| McpAuthError::Unsupported)
}

async fn read_json<T: serde::de::DeserializeOwned>(response: reqwest::Response) -> Option<T> {
	if !response.status().is_success() {
		return None;
	}
	let body = crate::utils::outbound::read_limited(response, MAX_METADATA_BYTES).await.ok()?;
	serde_json::from_slice(&body).ok()
}

async fn get_json<T: serde::de::DeserializeOwned>(url: &str, policy: McpUrlPolicy) -> Option<T> {
	let client = client_for(url, policy).await.ok()?;
	read_json(client.get(url).header(reqwest::header::ACCEPT, "application/json").send().await.ok()?).await
}

/// The `resource_metadata` address in a `WWW-Authenticate: Bearer` header.
#[must_use]
pub fn resource_metadata_url(www_authenticate: &str) -> Option<String> {
	let start = www_authenticate.find("resource_metadata=")? + "resource_metadata=".len();
	let rest = &www_authenticate[start..];
	let value = match rest.strip_prefix('"') {
		Some(quoted) => &quoted[..quoted.find('"')?],
		None => rest.split([',', ' ']).next()?,
	};
	Some(value.to_string()).filter(|value| !value.is_empty())
}

/// The well-known addresses to look for metadata of `base` under `suffix`, with the path inserted after the
/// `.well-known` segment first, as RFC 8414 and RFC 9728 ask, then appended for OIDC issuers.
#[must_use]
pub fn well_known_urls(base: &str, suffix: &str) -> Vec<String> {
	let Ok(url) = reqwest::Url::parse(base) else {
		return vec![];
	};
	let origin = url.origin().ascii_serialization();
	let path = url.path().trim_end_matches('/');
	if path.is_empty() {
		return vec![format!("{origin}/.well-known/{suffix}")];
	}
	vec![
		format!("{origin}/.well-known/{suffix}{path}"),
		format!("{origin}{path}/.well-known/{suffix}"),
		format!("{origin}/.well-known/{suffix}"),
	]
}

async fn probe(mcp_url: &str, policy: McpUrlPolicy) -> Option<String> {
	let client = guarded_mcp_client(mcp_url, policy).await.ok()?;
	let body = json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "OxideChat", "version": "0.1.0"}}});
	let response = client
		.post(mcp_url)
		.header(reqwest::header::ACCEPT, "application/json, text/event-stream")
		.json(&body)
		.send()
		.await
		.ok()?;
	let header = response.headers().get(reqwest::header::WWW_AUTHENTICATE)?.to_str().ok()?;
	resource_metadata_url(header)
}

async fn resource_metadata(mcp_url: &str, policy: McpUrlPolicy) -> Option<ResourceMetadata> {
	let mut candidates: Vec<String> = probe(mcp_url, policy).await.into_iter().collect();
	candidates.extend(well_known_urls(mcp_url, "oauth-protected-resource"));
	for url in candidates {
		if let Some(metadata) = get_json::<ResourceMetadata>(&url, policy).await.filter(|m| !m.authorization_servers.is_empty()) {
			return Some(metadata);
		}
	}
	None
}

async fn server_metadata(issuer: &str, policy: McpUrlPolicy) -> Option<ServerMetadata> {
	let mut candidates = well_known_urls(issuer, "oauth-authorization-server");
	candidates.extend(well_known_urls(issuer, "openid-configuration"));
	for url in candidates {
		if let Some(metadata) = get_json::<ServerMetadata>(&url, policy).await {
			return Some(metadata);
		}
	}
	None
}

/// The canonical resource URI of an MCP server: its URL without fragment or query.
#[must_use]
pub fn canonical_resource(url: &str) -> String {
	reqwest::Url::parse(url.trim()).map_or_else(
		|_| url.trim().to_string(),
		|mut parsed| {
			parsed.set_fragment(None);
			parsed.set_query(None);
			parsed.to_string().trim_end_matches('/').to_string()
		},
	)
}

/// Finds the authorization server of an MCP server.
///
/// # Errors
///
/// Returns `Unsupported` when the server publishes no usable metadata or names a resource on another host.
pub async fn discover(mcp_url: &str, policy: McpUrlPolicy) -> Result<AuthServer, McpAuthError> {
	let resource_metadata = resource_metadata(mcp_url, policy).await;
	let (issuer, resource, resource_scopes) = match resource_metadata {
		Some(metadata) => {
			let resource = metadata.resource.unwrap_or_else(|| canonical_resource(mcp_url));
			if !crate::utils::outbound::same_origin(&resource, mcp_url) {
				return Err(McpAuthError::Unsupported);
			}
			(metadata.authorization_servers[0].clone(), resource, metadata.scopes_supported)
		}
		// shortcut: servers on the 2025-03-26 spec without protected resource metadata are their own issuer; their default endpoints without metadata are not tried
		None => {
			let origin = reqwest::Url::parse(mcp_url).map_err(|_| McpAuthError::Unsupported)?.origin().ascii_serialization();
			(origin, canonical_resource(mcp_url), vec![])
		}
	};
	let metadata = server_metadata(&issuer, policy).await.ok_or(McpAuthError::Unsupported)?;
	Ok(AuthServer {
		authorization_endpoint: metadata.authorization_endpoint,
		token_endpoint: metadata.token_endpoint,
		registration_endpoint: metadata.registration_endpoint,
		resource,
		scopes: if resource_scopes.is_empty() { metadata.scopes_supported } else { resource_scopes },
	})
}

/// Registers `OxideChat` as a public client at the authorization server (RFC 7591).
///
/// # Errors
///
/// Returns `RegistrationUnavailable` when the server offers no registration or refuses it.
pub async fn register(server: &AuthServer, redirect_uri: &str, policy: McpUrlPolicy) -> Result<ClientCredentials, McpAuthError> {
	let endpoint = server.registration_endpoint.as_deref().ok_or(McpAuthError::RegistrationUnavailable)?;
	let client = client_for(endpoint, policy).await.map_err(|_| McpAuthError::RegistrationUnavailable)?;
	let body = json!({
		"client_name": "OxideChat",
		"redirect_uris": [redirect_uri],
		"grant_types": ["authorization_code", "refresh_token"],
		"response_types": ["code"],
		"token_endpoint_auth_method": "none",
	});
	let response = client.post(endpoint).json(&body).send().await.map_err(|_| McpAuthError::RegistrationUnavailable)?;
	let registration: Registration = read_json(response).await.ok_or(McpAuthError::RegistrationUnavailable)?;
	Ok(ClientCredentials {
		client_id: registration.client_id,
		client_secret: registration.client_secret,
	})
}

/// What the authorization request needs besides the server and client.
pub struct AuthorizationRequest<'a> {
	pub redirect_uri: &'a str,
	pub scopes: &'a [String],
	pub state: &'a str,
	pub code_challenge: &'a str,
}

/// The address to send the user to for signing in.
///
/// # Errors
///
/// Returns `Unsupported` when the authorization endpoint is not a valid URL.
pub fn authorization_url(server: &AuthServer, client: &ClientCredentials, request: &AuthorizationRequest<'_>) -> Result<String, McpAuthError> {
	let mut url = reqwest::Url::parse(&server.authorization_endpoint).map_err(|_| McpAuthError::Unsupported)?;
	if !matches!(url.scheme(), "https" | "http") {
		return Err(McpAuthError::Unsupported);
	}
	{
		let mut query = url.query_pairs_mut();
		query
			.append_pair("response_type", "code")
			.append_pair("client_id", &client.client_id)
			.append_pair("redirect_uri", request.redirect_uri)
			.append_pair("state", request.state)
			.append_pair("code_challenge", request.code_challenge)
			.append_pair("code_challenge_method", "S256")
			.append_pair("resource", &server.resource);
		if !request.scopes.is_empty() {
			query.append_pair("scope", &request.scopes.join(" "));
		}
	}
	Ok(url.to_string())
}

/// Sends a grant to the token endpoint, authenticating with the client secret when there is one.
///
/// # Errors
///
/// Returns `Rejected` when the endpoint is not allowed or refuses the grant.
pub async fn request_tokens(token_endpoint: &str, client: &ClientCredentials, grant: &[(&str, &str)], policy: McpUrlPolicy) -> Result<TokenSet, McpAuthError> {
	let http = client_for(token_endpoint, policy).await.map_err(|_| McpAuthError::Rejected)?;
	let mut form: Vec<(&str, &str)> = grant.to_vec();
	let mut request = http.post(token_endpoint).header(reqwest::header::ACCEPT, "application/json");
	match client.client_secret.as_deref() {
		Some(secret) => request = request.basic_auth(&client.client_id, Some(secret)),
		None => form.push(("client_id", &client.client_id)),
	}
	let body = reqwest::Url::parse_with_params("http://form.invalid/", &form).map_err(|_| McpAuthError::Rejected)?.query().unwrap_or_default().to_string();
	let response = request
		.header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
		.body(body)
		.send()
		.await
		.map_err(|_| McpAuthError::Rejected)?;
	if response.status() == reqwest::StatusCode::BAD_REQUEST && grant.contains(&("grant_type", "refresh_token")) {
		let body = crate::utils::outbound::read_limited(response, MAX_METADATA_BYTES).await.map_err(|_| McpAuthError::Rejected)?;
		if serde_json::from_slice::<Value>(&body).is_ok_and(|error| error["error"] == "invalid_grant") {
			return Err(McpAuthError::Expired);
		}
		return Err(McpAuthError::Rejected);
	}
	read_json(response).await.ok_or(McpAuthError::Rejected)
}

/// The account name shown for a connection, read from the ID token's claims when the server sent one.
///
/// The token is not verified: it came straight from the token endpoint and only labels the connection.
#[must_use]
pub fn account_from_id_token(id_token: &str) -> Option<String> {
	let payload = id_token.split('.').nth(1)?;
	let claims: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(payload.trim_end_matches('=')).ok()?).ok()?;
	["email", "preferred_username", "name", "sub"]
		.iter()
		.find_map(|claim| claims.get(claim).and_then(Value::as_str))
		.map(|account| account.chars().take(200).collect())
}
