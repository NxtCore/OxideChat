//! Users' sign-ins to OAuth MCP servers (`mcp_connections`) and the sign-ins they started (`mcp_oauth_pending`).

use super::McpServer;
use crate::utils::encryption::{decrypt_api_key, encrypt_api_key};
use crate::utils::outbound::same_origin;
use crate::utils::tools::mcp::McpUrlPolicy;
use crate::utils::tools::mcp_oauth::{self, AuthorizationRequest, ClientCredentials};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{DateTime, Duration, Utc};
use rand::Rng;
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{AssertSqlSafe, FromRow, PgPool};
use std::collections::HashMap;
use uuid::Uuid;

/// The longest a connection label may be.
pub const MAX_LABEL_CHARS: usize = 50;

/// The path the authorization server sends users back to.
pub const CALLBACK_PATH: &str = "/api/v1/mcp/oauth/callback";

/// Why a sign-in to an MCP server could not be started, finished or used.
#[derive(Debug, thiserror::Error)]
pub enum McpAuthError {
	#[error("the server does not use OAuth")]
	NotOAuth,
	#[error("no account is connected")]
	NotConnected,
	#[error("the sign-in expired")]
	Expired,
	#[error("the server publishes no usable OAuth metadata")]
	Unsupported,
	#[error("the server allows no client registration and no client is configured")]
	RegistrationUnavailable,
	#[error("invalid label")]
	InvalidLabel,
	#[error("account label already in use")]
	LabelTaken,
	#[error("BASE_URL is not set")]
	MissingBaseUrl,
	#[error("the authorization server refused the sign-in")]
	Rejected,
	#[error("the sign-in was not started here or took too long")]
	StateMismatch,
	#[error("not found")]
	NotFound,
	#[error("secret protection failed: {0}")]
	Encryption(#[from] crate::utils::encryption::EncryptionError),
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

impl McpAuthError {
	/// The `details.reason` the client translates as `mcp.error.<reason>`.
	#[must_use]
	pub const fn reason(&self) -> &'static str {
		match self {
			Self::NotOAuth => "not_oauth",
			Self::NotConnected => "not_connected",
			Self::Expired => "expired",
			Self::Unsupported => "oauth_unsupported",
			Self::RegistrationUnavailable => "registration_unavailable",
			Self::LabelTaken => "label_taken",
			Self::InvalidLabel => "invalid_label",
			Self::MissingBaseUrl => "base_url_missing",
			Self::Rejected => "sign_in_rejected",
			Self::StateMismatch => "state_mismatch",
			Self::NotFound => "not_found",
			Self::Encryption(_) | Self::Database(_) => "internal",
		}
	}
}

/// One user's sign-in to an OAuth MCP server; tokens are stored encrypted.
#[derive(Debug, Clone, FromRow)]
pub struct McpConnection {
	pub id: Uuid,
	pub label: String,
	pub access_token: String,
	pub refresh_token: Option<String>,
	pub expires_at: Option<DateTime<Utc>>,
	pub token_endpoint: String,
	pub resource: String,
}

/// A connection as the owner sees it, without tokens.
#[derive(Debug, Serialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct McpConnectionResponse {
	pub id: Uuid,
	pub server_id: Uuid,
	pub server_name: String,
	pub label: String,
	pub account: Option<String>,
	pub expires_at: Option<DateTime<Utc>>,
	pub can_refresh: bool,
	pub needs_reconnect: bool,
	pub created_at: DateTime<Utc>,
}

/// An OAuth server the user can connect accounts to; `shared` servers belong to the installation.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct McpOAuthServerSummary {
	pub id: Uuid,
	pub name: String,
	pub shared: bool,
}

/// The servers a user can connect accounts to and the accounts they connected.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct McpConnectionsResponse {
	pub servers: Vec<McpOAuthServerSummary>,
	pub connections: Vec<McpConnectionResponse>,
}

/// A sign-in that was started and waits for the authorization server to send the user back.
#[derive(Debug, FromRow)]
pub struct PendingSignIn {
	pub user_id: Uuid,
	pub server_id: Uuid,
	pub label: String,
	pub code_verifier: String,
	pub token_endpoint: String,
	pub resource: String,
	pub return_to: String,
}

/// Leaves out the connections the chat bound as `$3` excludes; a NULL chat excludes none.
const USABLE_IN_CHAT: &str = "NOT (id = ANY(COALESCE((SELECT excluded_mcp_connections FROM chats WHERE chats.id = $3), '{}')))";

const COLUMNS: &str = "id, label, access_token, refresh_token, expires_at, token_endpoint, resource";

fn random_token() -> String {
	let mut bytes = [0u8; 32];
	rand::rng().fill_bytes(&mut bytes);
	URL_SAFE_NO_PAD.encode(bytes)
}

fn sha256_b64(value: &str) -> String {
	URL_SAFE_NO_PAD.encode(Sha256::digest(value.as_bytes()))
}

fn redirect_uri() -> Result<String, McpAuthError> {
	let base = std::env::var("BASE_URL").map_err(|_| McpAuthError::MissingBaseUrl)?;
	Ok(format!("{}{CALLBACK_PATH}", base.trim_end_matches('/')))
}

/// A trimmed label of 1 to `MAX_LABEL_CHARS` characters without control characters.
///
/// # Errors
///
/// Returns `InvalidLabel` otherwise.
pub fn checked_label(label: &str) -> Result<&str, McpAuthError> {
	let label = label.trim();
	let count = label.chars().count();
	if count == 0 || count > MAX_LABEL_CHARS || label.chars().any(char::is_control) {
		return Err(McpAuthError::InvalidLabel);
	}
	Ok(label)
}

/// A path on this site to send the user back to; anything else becomes `/`.
#[must_use]
pub fn safe_return_to(return_to: Option<&str>) -> String {
	match return_to {
		Some(path) if path.starts_with('/') && !path.starts_with("//") && !path.contains('\\') && !path.chars().any(char::is_control) => path.to_string(),
		_ => "/".to_string(),
	}
}

/// Derive the selector from the original schema at both request and execution time.
pub(crate) fn account_argument(schema: &Value) -> String {
	let mut name = String::from("account");
	while schema["properties"].get(&name).is_some() || schema["required"].as_array().is_some_and(|fields| fields.iter().any(|field| field == &name)) {
		name.insert(0, '_');
	}
	name
}

/// Add a required selector without changing the remote tool's own arguments.
#[must_use]
pub fn with_account_argument(schema: &Value, labels: &[String]) -> Value {
	let mut schema = if schema.is_object() { schema.clone() } else { json!({"type": "object"}) };
	if schema.get("properties").is_none_or(|properties| !properties.is_object()) {
		schema["properties"] = json!({});
	}
	let name = account_argument(&schema);
	schema["properties"][&name] = json!({
		"type": "string",
		"enum": labels,
		"description": "Which of the user's connected accounts to use",
	});
	let mut required: Vec<Value> = schema.get("required").and_then(Value::as_array).cloned().unwrap_or_default();
	required.push(Value::String(name));
	schema["required"] = Value::Array(required);
	schema
}

impl McpServer {
	/// Whether users sign in to this server with OAuth instead of sending fixed headers.
	#[must_use]
	pub fn uses_oauth(&self) -> bool {
		self.connection_config.get("oauth").is_some_and(Value::is_object)
	}

	/// The policy every request for this server follows: public addresses only for users' servers.
	#[must_use]
	pub const fn url_policy(&self) -> McpUrlPolicy {
		if self.owner_id.is_some() { McpUrlPolicy::PublicOnly } else { McpUrlPolicy::TrustedAdmin }
	}

	fn url(&self) -> &str {
		self.connection_config.get("url").and_then(Value::as_str).unwrap_or_default()
	}

	fn configured_client(&self) -> Option<ClientCredentials> {
		let oauth = self.connection_config.get("oauth")?;
		let client_id = oauth.get("client_id").and_then(Value::as_str).map(str::trim).filter(|id| !id.is_empty())?;
		let client_secret = self
			.connection_config
			.get("oauth_secrets")
			.and_then(|secrets| secrets.get("client_secret"))
			.and_then(Value::as_str)
			.filter(|secret| !secret.is_empty())
			.map(str::to_string);
		Some(ClientCredentials {
			client_id: client_id.to_string(),
			client_secret,
		})
	}

	fn configured_scopes(&self) -> Option<Vec<String>> {
		let scopes = self.connection_config.get("oauth")?.get("scopes")?.as_str()?;
		let scopes: Vec<String> = scopes.split_whitespace().map(str::to_string).collect();
		(!scopes.is_empty()).then_some(scopes)
	}

	async fn registered_client(&self, db: impl sqlx::PgExecutor<'_>, redirect_uri: &str) -> Result<Option<ClientCredentials>, McpAuthError> {
		let stored: Option<Value> = sqlx::query_scalar("SELECT oauth_client FROM mcp_servers WHERE id = $1").bind(self.id).fetch_one(db).await?;
		let Some(stored) = stored.filter(|client| client.get("redirect_uri").and_then(Value::as_str) == Some(redirect_uri)) else {
			return Ok(None);
		};
		let Some(client_id) = stored.get("client_id").and_then(Value::as_str) else {
			return Ok(None);
		};
		let client_secret = stored.get("client_secret").and_then(Value::as_str).map(decrypt_api_key).transpose()?;
		Ok(Some(ClientCredentials {
			client_id: client_id.to_string(),
			client_secret,
		}))
	}

	async fn oauth_client(&self, db: impl sqlx::PgExecutor<'_>, redirect_uri: &str) -> Result<ClientCredentials, McpAuthError> {
		if let Some(client) = self.configured_client() {
			return Ok(client);
		}
		self.registered_client(db, redirect_uri).await?.ok_or(McpAuthError::RegistrationUnavailable)
	}

	async fn sign_in_client(&self, pool: &PgPool, server: &mcp_oauth::AuthServer, redirect_uri: &str) -> Result<ClientCredentials, McpAuthError> {
		if let Some(client) = self.configured_client() {
			return Ok(client);
		}
		// Claim registration across instances without retaining a connection during provider I/O.
		// An abandoned claim expires. Only its owner may publish or clear it.
		let claim = Uuid::new_v4();
		let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(45);
		loop {
			if let Some(client) = self.registered_client(pool, redirect_uri).await? {
				return Ok(client);
			}
			let acquired = sqlx::query(
				"UPDATE mcp_servers SET oauth_client = jsonb_build_object('claim', $2::uuid, 'expires', NOW() + INTERVAL '40 seconds')
				 WHERE id = $1 AND connection_config->>'url' = $3
				   AND (oauth_client->>'client_id' IS NULL OR oauth_client->>'redirect_uri' IS DISTINCT FROM $4)
				   AND (oauth_client->>'expires' IS NULL OR (oauth_client->>'expires')::timestamptz <= NOW())",
			)
			.bind(self.id)
			.bind(claim)
			.bind(self.url())
			.bind(redirect_uri)
			.execute(pool)
			.await?;
			if acquired.rows_affected() == 1 {
				break;
			}
			if tokio::time::Instant::now() >= deadline {
				return Err(McpAuthError::RegistrationUnavailable);
			}
			tokio::time::sleep(std::time::Duration::from_millis(250)).await;
		}

		let registration = tokio::time::timeout(std::time::Duration::from_secs(35), mcp_oauth::register(server, redirect_uri, self.url_policy()))
			.await
			.unwrap_or(Err(McpAuthError::RegistrationUnavailable));
		let stored = registration.as_ref().ok().map(|client| {
			let secret = client.client_secret.as_deref().map(encrypt_api_key).transpose()?;
			Ok::<_, McpAuthError>(json!({"client_id": client.client_id, "client_secret": secret, "redirect_uri": redirect_uri}))
		}).transpose()?;
		let published = sqlx::query("UPDATE mcp_servers SET oauth_client = $3 WHERE id = $1 AND oauth_client->>'claim' = $2")
			.bind(self.id)
			.bind(claim.to_string())
			.bind(stored)
			.execute(pool)
			.await?;
		if published.rows_affected() == 0 {
			return Err(McpAuthError::RegistrationUnavailable);
		}
		registration
	}

	/// Starts a sign-in for `user_id` under `label` and returns the address to send the user to.
	///
	/// Signing in again under a label the user already has replaces that connection.
	///
	/// # Errors
	///
	/// Returns `NotOAuth` for servers without OAuth, `InvalidLabel`, or why the authorization server
	/// cannot be found or used.
	pub async fn start_sign_in(&self, pool: &PgPool, user_id: &Uuid, label: &str, return_to: Option<&str>) -> Result<String, McpAuthError> {
		if !self.uses_oauth() || !self.is_enabled || self.runs_in_browser() {
			return Err(McpAuthError::NotOAuth);
		}
		let label = checked_label(label)?;
		let redirect_uri = redirect_uri()?;
		let server = mcp_oauth::discover(self.url(), self.url_policy()).await?;
		let client = self.sign_in_client(pool, &server, &redirect_uri).await?;
		let scopes = self.configured_scopes().unwrap_or_else(|| server.scopes.clone());
		let (state, verifier) = (random_token(), random_token());
		let url = mcp_oauth::authorization_url(
			&server,
			&client,
			&AuthorizationRequest {
				redirect_uri: &redirect_uri,
				scopes: &scopes,
				state: &state,
				code_challenge: &sha256_b64(&verifier),
			},
		)?;

		let mut tx = pool.begin().await?;
		sqlx::query("DELETE FROM mcp_oauth_pending WHERE created_at < NOW() - INTERVAL '10 minutes'").execute(&mut *tx).await?;
		sqlx::query(
			"INSERT INTO mcp_oauth_pending (state_hash, user_id, server_id, label, code_verifier, token_endpoint, resource, return_to) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
		)
		.bind(sha256_b64(&state))
		.bind(user_id)
		.bind(self.id)
		.bind(label)
		.bind(encrypt_api_key(&verifier)?)
		.bind(&server.token_endpoint)
		.bind(&server.resource)
		.bind(safe_return_to(return_to))
		.execute(&mut *tx)
		.await?;
		tx.commit().await?;
		Ok(url)
	}
}

impl PendingSignIn {
	/// Takes the sign-in `user_id` started with `state` in the last ten minutes; it can be taken once.
	///
	/// # Errors
	///
	/// Returns `StateMismatch` when there is none.
	pub async fn take(pool: &PgPool, user_id: &Uuid, state: &str) -> Result<Self, McpAuthError> {
		sqlx::query_as::<_, Self>(
			r"DELETE FROM mcp_oauth_pending
			WHERE state_hash = $1 AND user_id = $2 AND created_at > NOW() - INTERVAL '10 minutes'
			RETURNING user_id, server_id, label, code_verifier, token_endpoint, resource, return_to",
		)
		.bind(sha256_b64(state))
		.bind(user_id)
		.fetch_optional(pool)
		.await?
		.ok_or(McpAuthError::StateMismatch)
	}

	/// Exchanges the code for tokens and stores the connection.
	///
	/// # Errors
	///
	/// Returns `NotFound` when the server is gone or no longer the user's to use, `Rejected` when the
	/// exchange fails, or a storage error.
	pub async fn complete(self, pool: &PgPool, code: &str) -> Result<McpConnection, McpAuthError> {
		let server = McpServer::find_owned_or_system(pool, &self.server_id, &self.user_id).await?.ok_or(McpAuthError::NotFound)?;
		if !server.uses_oauth() || !same_origin(&self.resource, server.url()) {
			return Err(McpAuthError::NotFound);
		}
		let redirect_uri = redirect_uri()?;
		let client = server.oauth_client(pool, &redirect_uri).await?;
		let verifier = decrypt_api_key(&self.code_verifier)?;
		let grant = [
			("grant_type", "authorization_code"),
			("code", code),
			("redirect_uri", redirect_uri.as_str()),
			("code_verifier", verifier.as_str()),
			("resource", self.resource.as_str()),
		];
		let tokens = mcp_oauth::request_tokens(&self.token_endpoint, &client, &grant, server.url_policy()).await?;
		let account = tokens.id_token.as_deref().and_then(mcp_oauth::account_from_id_token);
		let connection = sqlx::query_as::<_, McpConnection>(AssertSqlSafe(format!(
			r"INSERT INTO mcp_connections (server_id, user_id, label, account, access_token, refresh_token, expires_at, token_endpoint, resource)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			ON CONFLICT (server_id, user_id, label) DO UPDATE
			SET needs_reconnect = FALSE, account = EXCLUDED.account, access_token = EXCLUDED.access_token, refresh_token = EXCLUDED.refresh_token,
			    expires_at = EXCLUDED.expires_at, token_endpoint = EXCLUDED.token_endpoint, resource = EXCLUDED.resource, updated_at = NOW()
			RETURNING {COLUMNS}"
		)))
		.bind(self.server_id)
		.bind(self.user_id)
		.bind(&self.label)
		.bind(account)
		.bind(encrypt_api_key(&tokens.access_token)?)
		.bind(tokens.refresh_token.as_deref().map(encrypt_api_key).transpose()?)
		.bind(expires_at(tokens.expires_in))
		.bind(&self.token_endpoint)
		.bind(&self.resource)
		.fetch_one(pool)
		.await?;
		Ok(connection)
	}
}

fn expires_at(expires_in: Option<i64>) -> Option<DateTime<Utc>> {
	expires_in.filter(|seconds| *seconds > 0).map(|seconds| Utc::now() + Duration::seconds(seconds.min(10 * 365 * 24 * 3600)))
}

impl McpConnection {
	/// The user's connections with their server names, newest server first by name.
	///
	/// # Errors
	///
	/// Returns an error when the query fails.
	pub async fn list_for_user(pool: &PgPool, user_id: &Uuid) -> Result<Vec<McpConnectionResponse>, sqlx::Error> {
		sqlx::query_as::<_, McpConnectionResponse>(
			r"SELECT c.id, c.server_id, s.name AS server_name, c.label, c.account, c.expires_at,
			         c.refresh_token IS NOT NULL AS can_refresh, c.created_at,
			         c.needs_reconnect OR (c.refresh_token IS NULL AND c.expires_at IS NOT NULL AND c.expires_at <= NOW()) AS needs_reconnect
			FROM mcp_connections c
			JOIN mcp_servers s ON s.id = c.server_id
			WHERE c.user_id = $1 AND (s.owner_id IS NULL OR s.owner_id = $1)
			ORDER BY s.name, c.created_at",
		)
		.bind(user_id)
		.fetch_all(pool)
		.await
	}

	/// The OAuth servers the user can connect to: their own and the installation's, enabled and run by the server.
	///
	/// # Errors
	///
	/// Returns an error when the query fails.
	pub async fn servers_for_user(pool: &PgPool, user_id: &Uuid) -> Result<Vec<McpOAuthServerSummary>, sqlx::Error> {
		let servers = McpServer::list_usable_by(pool, user_id).await?;
		Ok(servers
			.into_iter()
			.filter(|server| server.uses_oauth() && server.is_enabled && !server.runs_in_browser())
			.map(|server| McpOAuthServerSummary {
				id: server.id,
				name: server.name,
				shared: server.owner_id.is_none(),
			})
			.collect())
	}

	pub async fn rename(pool: &PgPool, id: &Uuid, user_id: &Uuid, label: &str) -> Result<(), McpAuthError> {
		let result = sqlx::query("UPDATE mcp_connections SET label = $3, updated_at = NOW() WHERE id = $1 AND user_id = $2")
			.bind(id)
			.bind(user_id)
			.bind(checked_label(label)?)
			.execute(pool)
			.await
			.map_err(|e| if crate::types::is_unique_violation(&e) { McpAuthError::LabelTaken } else { e.into() })?;
		if result.rows_affected() == 0 {
			return Err(McpAuthError::NotFound);
		}
		Ok(())
	}

	pub async fn mark_rejected(&self, pool: &PgPool, rejected: &str) -> Result<(), McpAuthError> {
		let current: Option<String> = sqlx::query_scalar("SELECT access_token FROM mcp_connections WHERE id = $1").bind(self.id).fetch_optional(pool).await?;
		if let Some(current) = current && decrypt_api_key(&current)? == rejected {
			sqlx::query("UPDATE mcp_connections SET needs_reconnect = TRUE WHERE id = $1 AND access_token = $2")
				.bind(self.id)
				.bind(current)
				.execute(pool)
				.await?;
		}
		Ok(())
	}

	/// Removes one of the user's connections.
	///
	/// # Errors
	///
	/// Returns an error when the query fails.
	pub async fn delete(pool: &PgPool, id: &Uuid, user_id: &Uuid) -> Result<bool, sqlx::Error> {
		let result = sqlx::query("DELETE FROM mcp_connections WHERE id = $1 AND user_id = $2").bind(id).bind(user_id).execute(pool).await?;
		Ok(result.rows_affected() > 0)
	}

	/// The user's connections to one server that `chat_id` may use (all without a chat), oldest first.
	///
	/// # Errors
	///
	/// Returns an error when the query fails.
	pub async fn for_server(pool: &PgPool, server_id: &Uuid, user_id: &Uuid, chat_id: Option<&Uuid>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Self>(AssertSqlSafe(format!(
			"SELECT {COLUMNS} FROM mcp_connections WHERE server_id = $1 AND user_id = $2 AND {USABLE_IN_CHAT} ORDER BY created_at"
		)))
		.bind(server_id)
		.bind(user_id)
		.bind(chat_id)
		.fetch_all(pool)
		.await
	}

	/// The labels of the connections `chat_id` may use per server, for the servers where that leaves two or more.
	///
	/// # Errors
	///
	/// Returns an error when the query fails.
	pub async fn labels_by_server(pool: &PgPool, user_id: &Uuid, server_ids: &[Uuid], chat_id: Option<&Uuid>) -> Result<HashMap<Uuid, Vec<String>>, sqlx::Error> {
		if server_ids.is_empty() {
			return Ok(HashMap::new());
		}
		let rows: Vec<(Uuid, Vec<String>)> = sqlx::query_as(AssertSqlSafe(format!(
			r"SELECT server_id, array_agg(label ORDER BY created_at)
			FROM mcp_connections
			WHERE user_id = $1 AND server_id = ANY($2) AND {USABLE_IN_CHAT}
			  AND EXISTS (SELECT 1 FROM mcp_servers s WHERE s.id = server_id AND jsonb_typeof(s.connection_config->'oauth') = 'object')
			GROUP BY server_id
			HAVING COUNT(*) > 1"
		)))
		.bind(user_id)
		.bind(server_ids)
		.bind(chat_id)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().collect())
	}

	/// The accounts a chat may not use.
	///
	/// # Errors
	///
	/// Returns an error when the query fails.
	#[cfg(test)]
	pub async fn excluded_for_chat(pool: &PgPool, chat_id: &Uuid) -> Result<Vec<Uuid>, sqlx::Error> {
		let ids: Option<Vec<Uuid>> = sqlx::query_scalar("SELECT excluded_mcp_connections FROM chats WHERE id = $1").bind(chat_id).fetch_optional(pool).await?;
		Ok(ids.unwrap_or_default())
	}

	/// Replaces the accounts the user's chat may not use, keeping only IDs of their own connections; `None` keeps them.
	///
	/// # Errors
	///
	/// Returns an error when the query fails.
	pub async fn exclude_for_chat(pool: &PgPool, user_id: &Uuid, chat_id: &Uuid, ids: Option<&[Uuid]>) -> Result<(), sqlx::Error> {
		let Some(ids) = ids else {
			return Ok(());
		};
		sqlx::query(
			r"UPDATE chats
			SET excluded_mcp_connections = ARRAY(SELECT id FROM mcp_connections WHERE user_id = $1 AND id = ANY($3))
			WHERE id = $2 AND user_id = $1",
		)
		.bind(user_id)
		.bind(chat_id)
		.bind(ids)
		.execute(pool)
		.await?;
		Ok(())
	}

	/// The connection a tool call should use: the only one, or the one named by `account`.
	///
	/// # Errors
	///
	/// Returns a message for the model when the user has none or `account` names none of several.
	pub fn pick<'a>(connections: &'a [Self], server_name: &str, account: Option<&str>) -> Result<&'a Self, String> {
		match connections {
			[] => Err(format!(
				"The user has not connected an account to the MCP server \"{server_name}\". Ask them to connect one in the MCP server settings."
			)),
			[only] => Ok(only),
			several => {
				let account = account.map(str::trim).unwrap_or_default();
				several.iter().find(|c| c.label == account).or_else(|| several.iter().find(|c| c.label.eq_ignore_ascii_case(account))).ok_or_else(|| {
					let labels: Vec<&str> = several.iter().map(|c| c.label.as_str()).collect();
					format!("Pass \"account\" as one of: {}.", labels.join(", "))
				})
			}
		}
	}

	/// The access token to send to `server`, refreshed first when it expires within a minute or `force` asks.
	///
	/// A refresh locks the row, so parallel calls do not use up a rotating refresh token twice.
	///
	/// # Errors
	///
	/// Returns `Expired` when the token cannot be refreshed, `NotConnected` when the server moved to
	/// another host since the sign-in, or a storage error.
	pub async fn bearer(&self, pool: &PgPool, server: &McpServer, force: bool) -> Result<String, McpAuthError> {
		if !same_origin(&self.resource, server.url()) {
			return Err(McpAuthError::NotConnected);
		}
		let margin = if self.refresh_token.is_some() { Duration::seconds(60) } else { Duration::zero() };
		let fresh = self.expires_at.is_none_or(|at| at > Utc::now() + margin);
		if fresh && !force {
			return Ok(decrypt_api_key(&self.access_token)?);
		}

		let mut tx = pool.begin().await?;
		let current = sqlx::query_as::<_, Self>(AssertSqlSafe(format!("SELECT {COLUMNS} FROM mcp_connections WHERE id = $1 FOR UPDATE")))
			.bind(self.id)
			.fetch_optional(&mut *tx)
			.await?
			.ok_or(McpAuthError::NotConnected)?;
		if current.access_token != self.access_token {
			return Ok(decrypt_api_key(&current.access_token)?);
		}
		let refresh = if let Some(token) = current.refresh_token.as_deref() {
			let refresh_token = decrypt_api_key(token)?;
			let client = server.oauth_client(&mut *tx, &redirect_uri()?).await?;
			let grant = [("grant_type", "refresh_token"), ("refresh_token", refresh_token.as_str()), ("resource", current.resource.as_str())];
			mcp_oauth::request_tokens(&current.token_endpoint, &client, &grant, server.url_policy()).await
		} else {
			Err(McpAuthError::Expired)
		};
		if matches!(refresh, Err(McpAuthError::Expired)) {
			sqlx::query("UPDATE mcp_connections SET needs_reconnect = TRUE WHERE id = $1").bind(self.id).execute(&mut *tx).await?;
			tx.commit().await?;
			return Err(McpAuthError::Expired);
		}
		let tokens = refresh?;
		let next_refresh = match tokens.refresh_token.as_deref() {
			Some(token) => Some(encrypt_api_key(token)?),
			None => current.refresh_token,
		};
		sqlx::query("UPDATE mcp_connections SET needs_reconnect = FALSE, access_token = $2, refresh_token = $3, expires_at = $4, updated_at = NOW() WHERE id = $1")
			.bind(self.id)
			.bind(encrypt_api_key(&tokens.access_token)?)
			.bind(next_refresh)
			.bind(expires_at(tokens.expires_in))
			.execute(&mut *tx)
			.await?;
		tx.commit().await?;
		Ok(tokens.access_token)
	}
}
