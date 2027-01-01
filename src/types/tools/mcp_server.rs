use super::{McpAuthError, McpConnection, McpDiscoveryResponse, McpHttpConfig, McpServer, McpServerResponse, Tool};
use crate::types::AppError;
use crate::types::config_file::{ConfigFileEntries, EntityKind, refresh_presets};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use crate::utils::encryption::{decrypt_object_values, encrypt_object_values};
use crate::utils::tools::mcp::{McpToolInfo, is_browser_mcp_url};
use crate::utils::tools::{McpClient, McpConnectionPool, ToolError};
use serde_json::Value;
use axum::{http::StatusCode, response::Response};
use std::collections::HashMap;
use std::sync::Arc;
use uuid::Uuid;

/// The objects of a server's `connection_config` whose values are secrets.
pub const SECRET_MAPS: [&str; 3] = ["headers", "env", "oauth_secrets"];

pub(super) fn protect_connection_config(config: &Value, existing: Option<&Value>) -> Result<Value, crate::utils::encryption::EncryptionError> {
	let mut protected = config.clone();
	for key in SECRET_MAPS {
		if let Some(values) = config.get(key) {
			let previous = existing.and_then(|config| config.get(key));
			protected[key] = encrypt_object_values(values, previous)?;
		}
	}
	Ok(protected)
}

pub(super) fn reveal_connection_config(config: &Value) -> Result<Value, crate::utils::encryption::EncryptionError> {
	let mut revealed = config.clone();
	for key in SECRET_MAPS {
		if let Some(values) = config.get(key) {
			revealed[key] = decrypt_object_values(values)?;
		}
	}
	Ok(revealed)
}

fn reveal_mcp_server(mut server: McpServer) -> Result<McpServer, sqlx::Error> {
	server.connection_config = reveal_connection_config(&server.connection_config).map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
	Ok(server)
}

impl McpServer {
	/// Builds the response with the given discovered tool names.
	#[must_use]
	pub fn into_response_with_tool_names(self, discovered_tools: Vec<String>) -> McpServerResponse {
		let include_secrets = self.runs_in_browser();
		let mut response = McpServerResponse::from_server(self, include_secrets);
		response.discovered_tools = discovered_tools;
		response
	}

	/// Builds the response with the server's discovered tool names loaded.
	pub async fn into_response_with_tools(self, pool: &sqlx::PgPool, owner_id: Option<&Uuid>) -> McpServerResponse {
		let names = Tool::names_for_mcp_server(pool, &self.id, owner_id).await.unwrap_or_default();
		let managed_by_config_file = ConfigFileEntries::manages(pool, EntityKind::McpServer, &[self.id]).await.unwrap_or_default();
		McpServerResponse {
			managed_by_config_file,
			..self.into_response_with_tool_names(names)
		}
	}

	pub async fn names_by_ids(pool: &sqlx::PgPool, ids: &[Uuid]) -> Result<HashMap<Uuid, String>, sqlx::Error> {
		let rows = sqlx::query_as::<_, (Uuid, String)>("SELECT id, name FROM mcp_servers WHERE id = ANY($1)").bind(ids).fetch_all(pool).await?;
		Ok(rows.into_iter().collect())
	}

	pub async fn list_system(pool: &sqlx::PgPool) -> Result<Vec<Self>, sqlx::Error> {
		let servers = sqlx::query_as::<_, McpServer>(
			r#"
			SELECT id, owner_id, name, transport, connection_config, is_enabled,
			       last_health_check, health_status, created_at, updated_at
			FROM mcp_servers
			WHERE owner_id IS NULL
			ORDER BY name
			"#,
		)
		.fetch_all(pool)
		.await?;
		servers.into_iter().map(reveal_mcp_server).collect()
	}

	/// The installation's servers and the user's own, by name.
	pub async fn list_usable_by(pool: &sqlx::PgPool, user_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		let servers = sqlx::query_as::<_, McpServer>(
			r#"
			SELECT id, owner_id, name, transport, connection_config, is_enabled,
			       last_health_check, health_status, created_at, updated_at
			FROM mcp_servers
			WHERE owner_id IS NULL OR owner_id = $1
			ORDER BY name
			"#,
		)
		.bind(user_id)
		.fetch_all(pool)
		.await?;
		servers.into_iter().map(reveal_mcp_server).collect()
	}

	/// List the servers owned by a specific user (excludes global/system servers).
	pub async fn list_owned(pool: &sqlx::PgPool, owner_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		let servers = sqlx::query_as::<_, McpServer>(
			r#"
			SELECT id, owner_id, name, transport, connection_config, is_enabled,
			       last_health_check, health_status, created_at, updated_at
			FROM mcp_servers
			WHERE owner_id = $1
			ORDER BY name
			"#,
		)
		.bind(owner_id)
		.fetch_all(pool)
		.await?;
		servers.into_iter().map(reveal_mcp_server).collect()
	}

	/// Fetch a server by id restricted to the given owner scope.
	///
	/// `owner_id = None` matches system (global) servers; `Some(uuid)` matches
	/// servers owned by that user.
	pub async fn find_scoped(pool: &sqlx::PgPool, id: &Uuid, owner_id: Option<&Uuid>) -> Result<Option<Self>, sqlx::Error> {
		let server = sqlx::query_as::<_, McpServer>(
			r#"
			SELECT id, owner_id, name, transport, connection_config, is_enabled,
			       last_health_check, health_status, created_at, updated_at
			FROM mcp_servers
			WHERE id = $1 AND owner_id IS NOT DISTINCT FROM $2
			"#,
		)
		.bind(id)
		.bind(owner_id)
		.fetch_optional(pool)
		.await?;
		server.map(reveal_mcp_server).transpose()
	}

	/// Fetch a server usable by a user for execution: their own or a global one.
	pub async fn find_owned_or_system(pool: &sqlx::PgPool, id: &Uuid, user_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		let server = sqlx::query_as::<_, McpServer>(
			r#"
			SELECT id, owner_id, name, transport, connection_config, is_enabled,
			       last_health_check, health_status, created_at, updated_at
			FROM mcp_servers
			WHERE id = $1 AND (owner_id = $2 OR owner_id IS NULL)
			"#,
		)
		.bind(id)
		.bind(user_id)
		.fetch_optional(pool)
		.await?;
		server.map(reveal_mcp_server).transpose()
	}

	#[allow(clippy::too_many_arguments)]
	pub async fn create(
		pool: &sqlx::PgPool,
		owner_id: Option<&Uuid>,
		name: &str,
		transport: &str,
		connection_config: &serde_json::Value,
		is_enabled: bool,
	) -> Result<Self, sqlx::Error> {
		let protected = protect_connection_config(connection_config, None).map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
		let server = sqlx::query_as::<_, McpServer>(
			r#"
			INSERT INTO mcp_servers (owner_id, name, transport, connection_config, is_enabled)
			VALUES ($1, $2, $3, $4, $5)
			RETURNING id, owner_id, name, transport, connection_config, is_enabled, last_health_check, health_status, created_at, updated_at
			"#,
		)
		.bind(owner_id)
		.bind(name)
		.bind(transport)
		.bind(&protected)
		.bind(is_enabled)
		.fetch_one(pool)
		.await?;
		reveal_mcp_server(server)
	}

	/// Changes what is given and returns the server, or `None` when it is not in this scope.
	///
	/// # Errors
	/// Returns an error when the configuration file sets the server or the database fails.
	#[allow(clippy::too_many_arguments)]
	pub async fn update_scoped(
		pool: &sqlx::PgPool,
		id: &Uuid,
		owner_id: Option<&Uuid>,
		name: Option<&str>,
		transport: Option<&str>,
		connection_config: Option<&serde_json::Value>,
		is_enabled: Option<bool>,
	) -> Result<Option<Self>, AppError> {
		let mut tx = pool.begin().await?;
		let existing: Option<Self> = sqlx::query_as("SELECT * FROM mcp_servers WHERE id = $1 AND owner_id IS NOT DISTINCT FROM $2 FOR UPDATE")
			.bind(id)
			.bind(owner_id)
			.fetch_optional(&mut *tx)
			.await?;
		let Some(existing) = existing.map(reveal_mcp_server).transpose()? else {
			return Ok(None);
		};
		Self::check_not_in_file(&mut tx, id).await?;
		let protected = if let Some(config) = connection_config {
			Some(protect_connection_config(config, Some(&existing.connection_config)).map_err(|error| sqlx::Error::Protocol(error.to_string()))?)
		} else {
			None
		};
		let server = sqlx::query_as::<_, McpServer>(
			r#"
			UPDATE mcp_servers
			SET name = COALESCE($3, name),
			    transport = COALESCE($4, transport),
			    connection_config = COALESCE($5, connection_config),
			    is_enabled = COALESCE($6, is_enabled),
			    oauth_client = CASE WHEN $5::jsonb IS NOT NULL AND $5::jsonb->>'url' IS DISTINCT FROM connection_config->>'url' THEN NULL ELSE oauth_client END,
			    updated_at = NOW()
			WHERE id = $1 AND owner_id IS NOT DISTINCT FROM $2
			RETURNING id, owner_id, name, transport, connection_config, is_enabled, last_health_check, health_status, created_at, updated_at
			"#,
		)
		.bind(id)
		.bind(owner_id)
		.bind(name)
		.bind(transport)
		.bind(protected.as_ref())
		.bind(is_enabled)
		.fetch_optional(&mut *tx)
		.await?;
		let server = server.map(reveal_mcp_server).transpose()?;
		tx.commit().await?;
		Ok(server)
	}

	/// Deletes a server with its tools and returns whether it existed.
	///
	/// # Errors
	/// Returns an error when the configuration file sets the server or the database fails.
	pub async fn delete_scoped(pool: &sqlx::PgPool, id: &Uuid, owner_id: Option<&Uuid>) -> Result<bool, AppError> {
		let mut tx = pool.begin().await?;

		sqlx::query("DELETE FROM tools WHERE source_kind = 'MCP' AND owner_id IS NOT DISTINCT FROM $1 AND source_config->>'mcp_server_id' = $2")
			.bind(owner_id)
			.bind(id.to_string())
			.execute(&mut *tx)
			.await?;

		let result = sqlx::query("DELETE FROM mcp_servers WHERE id = $1 AND owner_id IS NOT DISTINCT FROM $2")
			.bind(id)
			.bind(owner_id)
			.execute(&mut *tx)
			.await?;

		Self::check_not_in_file(&mut tx, id).await?;
		tx.commit().await?;
		Ok(result.rows_affected() > 0)
	}

	pub async fn set_health(pool: &sqlx::PgPool, id: &Uuid, status: &str) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE mcp_servers SET health_status = $2, last_health_check = NOW(), updated_at = NOW() WHERE id = $1")
			.bind(id)
			.bind(status)
			.execute(pool)
			.await?;
		Ok(())
	}

	/// Whether this is a user's server on their own machine, which their browser calls instead of the server.
	#[must_use]
	pub fn runs_in_browser(&self) -> bool {
		self.owner_id.is_some() && self.connection_config.get("url").and_then(Value::as_str).is_some_and(is_browser_mcp_url)
	}

	/// Open a fresh, initialized MCP client that sends `bearer` as its access token when given.
	pub async fn connect_with(&self, bearer: Option<&str>) -> Result<McpClient, ToolError> {
		match self.transport.to_lowercase().as_str() {
			"http" | "streamable-http" | "streamable_http" => {
				let mut config: McpHttpConfig =
					serde_json::from_value(self.connection_config.clone()).map_err(|e| ToolError::McpError(format!("Invalid HTTP config: {e}")))?;
				if let Some(token) = bearer {
					config.headers.retain(|name, _| !name.eq_ignore_ascii_case("authorization"));
					config.headers.insert("Authorization".to_string(), format!("Bearer {token}"));
				}
				McpClient::new_http(config.url, config.headers, self.url_policy()).await
			}
			other => Err(ToolError::McpError(format!("Unsupported MCP transport: {other}"))),
		}
	}

	/// Obtain a shared client from the pool under `key` (the server, or the connection for OAuth servers), connecting on miss.
	pub async fn get_client(&self, mcp_pool: &McpConnectionPool, key: Uuid, bearer: Option<&str>) -> Result<Arc<McpClient>, ToolError> {
		use sha2::{Digest, Sha256};
		let version = (self.updated_at, bearer.map(|token| Sha256::digest(token).into()));
		if let Some(client) = mcp_pool.get(&key, version).await {
			return Ok(client);
		}
		let client = Arc::new(self.connect_with(bearer).await?);
		mcp_pool.insert(key, version, Arc::clone(&client)).await;
		Ok(client)
	}

	/// Reconnect after a failure only if this call still uses the cached client.
	pub(crate) async fn call_pooled_tool(
		&self,
		pool: &McpConnectionPool,
		(key, bearer): (Uuid, Option<&str>),
		name: &str,
		input: Value,
	) -> Result<Value, ToolError> {
		let client = self.get_client(pool, key, bearer).await?;
		client.call_tool(name, input).await.inspect_err(|_| pool.evict_failed(&key, &client))
	}

	/// Connect and list the tools this server exposes.
	pub async fn discover(&self, bearer: Option<&str>) -> Result<Vec<McpToolInfo>, ToolError> {
		let client = self.connect_with(bearer).await?;
		let tools = client.list_tools().await;
		let _ = client.close().await;
		tools
	}

	/// Discover this server's tools, store them for `owner_id` and answer with the
	/// discovery result, or with a 502 body when the server cannot be reached.
	///
	/// An OAuth server is asked with the first account `user_id` connected to it.
	pub async fn run_discovery(&self, pool: &sqlx::PgPool, mcp_pool: &McpConnectionPool, owner_id: Option<&Uuid>, user_id: &Uuid) -> Result<Response, AppError> {
		mcp_pool.evict(&self.id).await;
		let bearer = self.discovery_bearer(pool, user_id).await?;
		let discovered = match self.discover(bearer.as_deref()).await {
			Ok(tools) => tools,
			Err(e) => {
				tracing::warn!(server_id = %self.id, error = %e, "MCP discovery failed");
				let _ = Self::set_health(pool, &self.id, "unhealthy").await;
				return Ok(ResponseBuilder::new(ResponseBody::Json(serde_json::json!({
					"error": ErrorCode::ServiceUnavailable.message(),
					"server_name": self.name,
				})))
				.status(StatusCode::BAD_GATEWAY)
				.build());
			}
		};

		self.sync_tools(pool, owner_id, &discovered).await?;
		if owner_id.is_none() {
			refresh_presets(pool).await?;
		}
		let _ = Self::set_health(pool, &self.id, "healthy").await;
		Ok(ResponseBuilder::new(ResponseBody::Json(McpDiscoveryResponse::new(self.name.clone(), discovered))).build())
	}

	/// The access token of the first account `user_id` connected to this server, for OAuth servers.
	///
	/// # Errors
	///
	/// Returns `NotConnected` when the user has connected none, or why the token cannot be used.
	pub async fn discovery_bearer(&self, pool: &sqlx::PgPool, user_id: &Uuid) -> Result<Option<String>, McpAuthError> {
		if !self.uses_oauth() {
			return Ok(None);
		}
		let connections = McpConnection::for_server(pool, &self.id, user_id, None).await?;
		let connection = connections.first().ok_or(McpAuthError::NotConnected)?;
		Ok(Some(connection.bearer(pool, self, false).await?))
	}

	/// Keep existing tool IDs by remote name while synchronizing the freshly
	/// discovered tools, scoped to `owner_id` (`None` = system/global).
	///
	/// Each discovered MCP tool becomes one `Tool` row (`source_kind = MCP`)
	/// whose `input_schema` is passed to the model and whose `source_config`
	/// records the originating server and tool name.
	pub async fn sync_tools(&self, pool: &sqlx::PgPool, owner_id: Option<&Uuid>, discovered: &[McpToolInfo]) -> Result<Vec<Tool>, sqlx::Error> {
		let names: Vec<_> = discovered.iter().map(|info| info.name.as_str()).collect();
		let model_names: Vec<_> = names.iter().map(|name| sanitize_tool_name(&format!("mcp_{}_{name}", self.name))).collect();
		let server_id = self.id.to_string();
		let mut tx = pool.begin().await?;

		// Concurrent discoveries must see each other's inserts, including for global tools.
		sqlx::query("SELECT id FROM mcp_servers WHERE id = $1 FOR UPDATE")
			.bind(self.id)
			.fetch_one(&mut *tx)
			.await?;
		sqlx::query(
			"DELETE FROM tools WHERE source_kind = 'MCP' AND owner_id IS NOT DISTINCT FROM $1
			 AND source_config->>'mcp_server_id' = $2 AND source_config->>'tool_name' <> ALL($3)",
		)
		.bind(owner_id)
		.bind(&server_id)
		.bind(&names)
		.execute(&mut *tx)
		.await?;

		// Vacate changing names first. A server rename may move one tool into another's old name.
		if owner_id.is_some() {
			sqlx::query(
				"UPDATE tools t SET name = 'mcp_tmp_' || gen_random_uuid()::text
				 FROM unnest($3::text[], $4::text[]) AS d(remote_name, model_name)
				 WHERE t.owner_id = $1 AND t.source_kind = 'MCP' AND t.source_config->>'mcp_server_id' = $2
				   AND t.source_config->>'tool_name' = d.remote_name AND t.name <> d.model_name",
			)
			.bind(owner_id)
			.bind(&server_id)
			.bind(&names)
			.bind(&model_names)
			.execute(&mut *tx)
			.await?;
		}

		// Match the original remote name, since sanitizing or renaming the server changes the model name.
		let created = sqlx::query_as::<_, Tool>(
			r"
			INSERT INTO tools (id, owner_id, name, display_name, description, source_kind, source_config, input_schema)
			SELECT COALESCE(t.id, gen_random_uuid()), $1, ($3::text[])[d.pos], d.info->>'name', d.info->>'description',
			       'MCP', jsonb_build_object('mcp_server_id', $2::text, 'tool_name', d.info->>'name'), d.info->'inputSchema'
			FROM jsonb_array_elements($4) WITH ORDINALITY AS d(info, pos)
			LEFT JOIN tools t ON t.owner_id IS NOT DISTINCT FROM $1 AND t.source_kind = 'MCP'
				AND t.source_config->>'mcp_server_id' = $2 AND t.source_config->>'tool_name' = d.info->>'name'
			ORDER BY d.pos
			ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, display_name = EXCLUDED.display_name,
			    description = EXCLUDED.description, input_schema = EXCLUDED.input_schema, updated_at = NOW()
			RETURNING id, owner_id, name, display_name, description, icon, source_kind, source_config,
			          input_schema, settings_schema, is_enabled, can_test, system_prompt, created_at, updated_at
			",
		)
		.bind(owner_id)
		.bind(&server_id)
		.bind(&model_names)
		.bind(sqlx::types::Json(discovered))
		.fetch_all(&mut *tx)
		.await?;

		tx.commit().await?;
		Ok(created)
	}
}

/// Sanitize a name into a model-safe tool identifier: lowercase, only
/// `[a-z0-9_]`, collapsed underscores, capped at 100 characters.
fn sanitize_tool_name(raw: &str) -> String {
	let mut out = String::with_capacity(raw.len());
	let mut prev_underscore = false;
	for ch in raw.chars() {
		let mapped = if ch.is_ascii_alphanumeric() { ch.to_ascii_lowercase() } else { '_' };
		if mapped == '_' {
			if prev_underscore {
				continue;
			}
			prev_underscore = true;
		} else {
			prev_underscore = false;
		}
		out.push(mapped);
	}
	let trimmed = out.trim_matches('_');
	let mut result: String = trimmed.chars().take(100).collect();
	if result.is_empty() {
		result.push_str("mcp_tool");
	}
	result
}
