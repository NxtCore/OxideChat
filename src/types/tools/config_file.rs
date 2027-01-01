//! Tools and MCP servers that the configuration file sets.

use super::mcp_server::{protect_connection_config, reveal_connection_config};
use super::tool::protect_tool_source_config;
use super::{CreateToolFunctionRequest, McpServer, Tool, ToolFunction, ToolSettingsError, ToolSourceKind};
use crate::types::AppError;
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::utils::encryption::{EncryptionError, decrypt_schema_secrets, encrypt_schema_secrets};
use crate::utils::response::ErrorCode;
use serde_json::{Value, json};
use sqlx::types::Json;
use sqlx::{PgConnection, Postgres, Transaction};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// A tool as the configuration file describes it.
#[derive(Debug, Clone)]
pub struct ManagedTool {
	pub name: String,
	pub display_name: String,
	pub description: Option<String>,
	pub source_kind: ToolSourceKind,
	pub source_config: Value,
	pub functions: Vec<CreateToolFunctionRequest>,
	pub settings_schema: Value,
	/// The settings of the installation; `None` keeps the stored ones.
	pub settings: Option<Value>,
	pub system_prompt: Option<String>,
	pub is_enabled: bool,
	pub can_test: bool,
}

/// A tool of the installation with all that belongs to it.
#[derive(Debug)]
pub struct StoredTool {
	pub tool: Tool,
	pub functions: Vec<ToolFunction>,
	/// As stored, with encrypted secrets.
	pub settings: Option<Value>,
}

impl StoredTool {
	/// Whether the tool already is what the file describes. Secrets that cannot be decrypted count as different.
	#[must_use]
	pub fn matches(&self, wanted: &ManagedTool) -> bool {
		let tool = &self.tool;
		tool.name == wanted.name
			&& tool.display_name == wanted.display_name
			&& tool.description == wanted.description
			&& tool.settings_schema == wanted.settings_schema
			&& tool.system_prompt == wanted.system_prompt
			&& tool.is_enabled == wanted.is_enabled
			&& tool.can_test == wanted.can_test
			&& tool.revealed_source_config().is_ok_and(|config| config == wanted.source_config)
			&& self.same_functions(&wanted.functions)
			&& self.same_settings(wanted)
	}

	fn same_functions(&self, wanted: &[CreateToolFunctionRequest]) -> bool {
		self.functions.len() == wanted.len()
			&& self.functions.iter().zip(wanted).all(|(function, wanted)| {
				function.name == wanted.name
					&& function.description == wanted.description
					&& function.input_schema == wanted.input_schema
					&& function.entrypoint == wanted.entrypoint
			})
	}

	fn same_settings(&self, wanted: &ManagedTool) -> bool {
		let Some(settings) = &wanted.settings else {
			return true;
		};
		let stored = self.settings.as_ref().and_then(|stored| decrypt_schema_secrets(stored, &self.tool.settings_schema).ok());
		stored.as_ref() == Some(settings)
	}
}

impl Tool {
	/// The built-in and HTTP tools of the installation, locked against changes.
	///
	/// # Errors
	/// Returns a database error when a query fails.
	pub async fn lock_system(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<StoredTool>, sqlx::Error> {
		sqlx::query("SELECT 1 FROM tools WHERE owner_id IS NULL AND source_kind IN ('BUILTIN', 'HTTP') FOR UPDATE")
			.execute(&mut **tx)
			.await?;
		Self::list_stored(tx).await
	}

	/// The built-in and HTTP tools of the installation.
	///
	/// # Errors
	/// Returns a database error when a query fails.
	pub async fn list_stored(connection: &mut PgConnection) -> Result<Vec<StoredTool>, sqlx::Error> {
		let tools: Vec<Self> = sqlx::query_as("SELECT * FROM tools WHERE owner_id IS NULL AND source_kind IN ('BUILTIN', 'HTTP') ORDER BY created_at, id")
			.fetch_all(&mut *connection)
			.await?;
		let ids: Vec<Uuid> = tools.iter().map(|tool| tool.id).collect();
		let mut functions: HashMap<Uuid, Vec<ToolFunction>> = HashMap::new();
		for function in ToolFunction::list_by_tool_ids(&mut *connection, &ids).await? {
			functions.entry(function.tool_id).or_default().push(function);
		}
		let settings: Vec<(Uuid, Json<Value>)> = sqlx::query_as("SELECT tool_id, settings FROM user_tool_settings WHERE user_id IS NULL AND tool_id = ANY($1)")
			.bind(&ids)
			.fetch_all(connection)
			.await?;
		let mut settings: HashMap<Uuid, Json<Value>> = settings.into_iter().collect();
		let stored = tools.into_iter().map(|tool| StoredTool {
			functions: functions.remove(&tool.id).unwrap_or_default(),
			settings: settings.remove(&tool.id).map(|settings| settings.0),
			tool,
		});
		Ok(stored.collect())
	}

	/// Creates the tool, or makes the one with `id` what `wanted` describes. Functions that keep their name keep their ID.
	///
	/// # Errors
	/// Returns an error when a secret cannot be encrypted or a write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: Option<&Uuid>, wanted: &ManagedTool) -> Result<Uuid, ToolSettingsError> {
		let source_config = protect_tool_source_config(&wanted.source_kind, &wanted.source_config, None)?;
		let id: Uuid = sqlx::query_scalar(
			r#"
			INSERT INTO tools (id, name, display_name, description, source_kind, source_config, input_schema, settings_schema, is_enabled, system_prompt, can_test)
			VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
			ON CONFLICT (id) DO UPDATE SET
				name = EXCLUDED.name, display_name = EXCLUDED.display_name, description = EXCLUDED.description,
				source_config = EXCLUDED.source_config, input_schema = EXCLUDED.input_schema, settings_schema = EXCLUDED.settings_schema,
				is_enabled = EXCLUDED.is_enabled, system_prompt = EXCLUDED.system_prompt, can_test = EXCLUDED.can_test, updated_at = NOW()
			RETURNING id
			"#,
		)
		.bind(id)
		.bind(&wanted.name)
		.bind(&wanted.display_name)
		.bind(&wanted.description)
		.bind(&wanted.source_kind)
		.bind(&source_config)
		.bind(json!({"type": "object", "properties": {}}))
		.bind(&wanted.settings_schema)
		.bind(wanted.is_enabled)
		.bind(&wanted.system_prompt)
		.bind(wanted.can_test)
		.fetch_one(&mut **tx)
		.await?;
		Self::store_managed_functions(tx, &id, &wanted.functions).await?;
		if wanted.settings_schema.is_null() {
			sqlx::query("DELETE FROM user_tool_settings WHERE tool_id = $1").bind(id).execute(&mut **tx).await?;
		}
		if let Some(settings) = &wanted.settings {
			let protected = encrypt_schema_secrets(settings, &wanted.settings_schema, None)?;
			Self::store_system_settings(tx, &id, &protected).await?;
		}
		Ok(id)
	}

	async fn store_managed_functions(tx: &mut Transaction<'_, Postgres>, id: &Uuid, functions: &[CreateToolFunctionRequest]) -> Result<(), sqlx::Error> {
		let names: Vec<&str> = functions.iter().map(|function| function.name.as_str()).collect();
		sqlx::query("DELETE FROM tool_functions WHERE tool_id = $1 AND name <> ALL($2)")
			.bind(id)
			.bind(names)
			.execute(&mut **tx)
			.await?;
		for (order, function) in (0_i32..).zip(functions) {
			sqlx::query(
				r#"
				INSERT INTO tool_functions (tool_id, name, description, input_schema, entrypoint, sort_order)
				VALUES ($1, $2, $3, $4, $5, $6)
				ON CONFLICT (tool_id, name) DO UPDATE SET
					description = EXCLUDED.description, input_schema = EXCLUDED.input_schema,
					entrypoint = EXCLUDED.entrypoint, sort_order = EXCLUDED.sort_order
				"#,
			)
			.bind(id)
			.bind(&function.name)
			.bind(&function.description)
			.bind(&function.input_schema)
			.bind(&function.entrypoint)
			.bind(order)
			.execute(&mut **tx)
			.await?;
		}
		Ok(())
	}

	/// Sets the model that the image tool uses and returns whether that changed something, or `None` when the model cannot
	/// be used.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_image_model(tx: &mut Transaction<'_, Postgres>, id: &Uuid, model_id: &Uuid) -> Result<Option<bool>, sqlx::Error> {
		if !Self::makes_images(&mut **tx, model_id).await? {
			return Ok(None);
		}
		let settings = json!({"image_model_id": model_id});
		let is_stored: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM user_tool_settings WHERE tool_id = $1 AND user_id IS NULL AND settings = $2)")
			.bind(id)
			.bind(&settings)
			.fetch_one(&mut **tx)
			.await?;
		if !is_stored {
			Self::store_system_settings(tx, id, &settings).await?;
		}
		Ok(Some(!is_stored))
	}

	/// Turns the tool off.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn disable(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE tools SET is_enabled = false, updated_at = NOW() WHERE id = $1 AND is_enabled")
			.bind(id)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	/// Refuses a change while the configuration file sets the tool.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid) -> Result<(), ToolSettingsError> {
		if ConfigFileEntries::manages(connection, EntityKind::Tool, &[*id]).await? {
			return Err(ToolSettingsError::ManagedByConfigFile);
		}
		Ok(())
	}
}

/// An MCP server as the configuration file describes it.
#[derive(Debug, Clone)]
pub struct ManagedMcpServer {
	pub name: String,
	pub connection_config: Value,
	pub is_enabled: bool,
}

impl McpServer {
	/// Whether the server already is what the file describes, given its row as stored. Secrets that cannot be decrypted
	/// count as different.
	#[must_use]
	pub fn matches(&self, wanted: &ManagedMcpServer) -> bool {
		self.name == wanted.name
			&& self.transport == "http"
			&& self.is_enabled == wanted.is_enabled
			&& reveal_connection_config(&self.connection_config).is_ok_and(|config| config == wanted.connection_config)
	}

	/// The MCP servers of the installation as stored, with encrypted secrets, locked against changes.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_system(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as("SELECT * FROM mcp_servers WHERE owner_id IS NULL ORDER BY created_at FOR UPDATE").fetch_all(&mut **tx).await
	}

	/// Creates the server, or makes the one with `id` what `wanted` describes. Its health is forgotten, so that the next
	/// check asks it for its tools.
	///
	/// # Errors
	/// Returns an error when a secret cannot be encrypted or a write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: Option<&Uuid>, wanted: &ManagedMcpServer) -> Result<Uuid, AppError> {
		let protected = protect_connection_config(&wanted.connection_config, None).map_err(|error: EncryptionError| sqlx::Error::Protocol(error.to_string()))?;
		let id = sqlx::query_scalar(
			r#"
			INSERT INTO mcp_servers (id, name, transport, connection_config, is_enabled)
			VALUES (COALESCE($1, gen_random_uuid()), $2, 'http', $3, $4)
			ON CONFLICT (id) DO UPDATE SET
				name = EXCLUDED.name, transport = EXCLUDED.transport, connection_config = EXCLUDED.connection_config, is_enabled = EXCLUDED.is_enabled,
				oauth_client = CASE WHEN EXCLUDED.connection_config->>'url' = mcp_servers.connection_config->>'url' THEN mcp_servers.oauth_client END,
				health_status = NULL, last_health_check = NULL, updated_at = NOW()
			RETURNING id
			"#,
		)
		.bind(id)
		.bind(&wanted.name)
		.bind(&protected)
		.bind(wanted.is_enabled)
		.fetch_one(&mut **tx)
		.await?;
		Ok(id)
	}

	/// Turns the server off.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn disable(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE mcp_servers SET is_enabled = false, updated_at = NOW() WHERE id = $1 AND is_enabled")
			.bind(id)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	/// Asks the server for its tools and records whether it answers. The tools of a server that the configuration file sets
	/// are stored when it answers for the first time or again, since no administrator adds them. Returns whether they were
	/// stored.
	///
	/// # Errors
	/// Returns a database error when a write fails.
	pub async fn check_health(&self, pool: &sqlx::PgPool, in_file: &HashSet<Uuid>) -> Result<bool, sqlx::Error> {
		let Ok(tools) = self.discover(None).await else {
			Self::set_health(pool, &self.id, "unhealthy").await?;
			return Ok(false);
		};
		let is_back = in_file.contains(&self.id) && self.health_status.as_deref() != Some("healthy");
		if is_back {
			self.sync_tools(pool, None, &tools).await?;
		}
		Self::set_health(pool, &self.id, "healthy").await?;
		Ok(is_back)
	}

	/// Refuses a change while the configuration file sets the server.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid) -> Result<(), AppError> {
		if ConfigFileEntries::manages(connection, EntityKind::McpServer, &[*id]).await? {
			return Err(ErrorCode::ManagedByConfigFile.into());
		}
		Ok(())
	}
}
