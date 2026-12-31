use super::{CreateToolRequest, McpServer, Tool, ToolFunction, ToolResponse, ToolSourceKind, UpdateToolRequest};
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::utils::encryption::{decrypt_object_values, decrypt_schema_secrets, encrypt_object_values, encrypt_schema_secrets, mask_schema_secrets};
use serde_json::Value;
use sqlx::types::Json;
use std::collections::HashMap;
use uuid::Uuid;

pub(super) fn protect_tool_source_config(kind: &ToolSourceKind, config: &Value, existing: Option<&Value>) -> Result<Value, crate::utils::encryption::EncryptionError> {
	if kind != &ToolSourceKind::Http || config.get("headers").is_none() {
		return Ok(config.clone());
	}
	let mut protected = config.clone();
	protected["headers"] = encrypt_object_values(config.get("headers").unwrap_or(&Value::Null), existing.and_then(|value| value.get("headers")))?;
	Ok(protected)
}

fn validate_http_entrypoints<'a>(base_url: Option<&str>, entrypoints: impl IntoIterator<Item = Option<&'a str>>) -> Result<(), crate::types::AppError> {
	let Some(base_url) = base_url else {
		return Ok(());
	};
	for entrypoint in entrypoints {
		crate::utils::tools::http::function_url(base_url, entrypoint).map_err(|_| crate::utils::response::ErrorCode::ValidationFailed)?;
	}
	Ok(())
}

impl Tool {
	/// Validates HTTP function entrypoints on a create request against the tool's `source_config.url`.
	///
	/// # Errors
	///
	/// Returns `ValidationFailed` when any entrypoint leaves the base URL's origin or is malformed.
	pub fn validate_create_entrypoints(request: &CreateToolRequest) -> Result<(), crate::types::AppError> {
		if request.source_kind == ToolSourceKind::Http {
			let base_url = request.source_config.get("url").and_then(Value::as_str);
			validate_http_entrypoints(base_url, request.functions.iter().map(|f| f.entrypoint.as_deref()))?;
		}
		Ok(())
	}

	/// Create a system tool and its functions atomically.
	///
	/// # Errors
	///
	/// Returns an error when the transaction or a database operation fails.
	pub async fn create_system(pool: &sqlx::PgPool, request: &CreateToolRequest) -> Result<(Self, Vec<ToolFunction>), sqlx::Error> {
		let mut tx = pool.begin().await?;
		let source_config = protect_tool_source_config(&request.source_kind, &request.source_config, None).map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
		let legacy_schema = request
			.input_schema
			.clone()
			.unwrap_or_else(|| serde_json::json!({"type": "object", "properties": {}}));
		let tool = sqlx::query_as::<_, Tool>(
			r#"
			INSERT INTO tools (
				owner_id, name, display_name, description, icon,
				source_kind, source_config, input_schema, settings_schema,
				is_enabled, system_prompt, can_test
			)
			VALUES (NULL, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
			RETURNING *
			"#,
		)
		.bind(&request.name)
		.bind(&request.display_name)
		.bind(&request.description)
		.bind(&request.icon)
		.bind(&request.source_kind)
		.bind(&source_config)
		.bind(&legacy_schema)
		.bind(&request.settings_schema)
		.bind(request.is_enabled)
		.bind(&request.system_prompt)
		.bind(request.can_test)
		.fetch_one(&mut *tx)
		.await?;

		let function_count = if request.functions.is_empty() && request.input_schema.is_some() {
			1
		} else {
			request.functions.len()
		};
		let mut functions = Vec::with_capacity(function_count);
		for (index, function) in request.functions.iter().enumerate() {
			let created = sqlx::query_as::<_, ToolFunction>(
				r#"
				INSERT INTO tool_functions (tool_id, name, description, input_schema, entrypoint, sort_order)
				VALUES ($1, $2, $3, $4, $5, $6)
				RETURNING *
				"#,
			)
			.bind(tool.id)
			.bind(&function.name)
			.bind(&function.description)
			.bind(&function.input_schema)
			.bind(&function.entrypoint)
			.bind(index as i32)
			.fetch_one(&mut *tx)
			.await?;
			functions.push(created);
		}
		if request.functions.is_empty() && request.input_schema.is_some() {
			let created = sqlx::query_as::<_, ToolFunction>(
				r#"
				INSERT INTO tool_functions (tool_id, name, description, input_schema, entrypoint, sort_order)
				VALUES ($1, $2, $3, $4, NULL, 0)
				RETURNING *
				"#,
			)
			.bind(tool.id)
			.bind(&request.name)
			.bind(&request.description)
			.bind(&legacy_schema)
			.fetch_one(&mut *tx)
			.await?;
			functions.push(created);
		}

		tx.commit().await?;
		Ok((tool, functions))
	}

	/// Whether an update would point a system HTTP tool at another host while keeping its stored header secrets.
	///
	/// # Errors
	///
	/// Returns a database error when the tool cannot be loaded.
	#[cfg(test)]
	pub async fn update_redirects_secrets(pool: &sqlx::PgPool, tool_id: &Uuid, request: &UpdateToolRequest) -> Result<bool, sqlx::Error> {
		let Some(updated) = &request.source_config else {
			return Ok(false);
		};
		let existing = sqlx::query_as::<_, (ToolSourceKind, Json<Value>)>("SELECT source_kind, source_config FROM tools WHERE id = $1 AND owner_id IS NULL")
			.bind(tool_id)
			.fetch_optional(pool)
			.await?;
		Ok(existing.is_some_and(|(kind, config)| kind == ToolSourceKind::Http && crate::utils::encryption::config_redirects_secrets(&config.0, updated, &["headers"])))
	}

	async fn clear_secret_settings(tx: &mut sqlx::PgConnection, tool_id: &Uuid, schemas: &[&Value]) -> Result<(), sqlx::Error> {
		let rows = sqlx::query_as::<_, (Uuid, Json<Value>)>("SELECT id, settings FROM user_tool_settings WHERE tool_id = $1 FOR UPDATE")
			.bind(tool_id)
			.fetch_all(&mut *tx)
			.await?;
		for (id, settings) in rows {
			let stripped = schemas.iter().fold(settings.0.clone(), |value, schema| crate::utils::encryption::strip_schema_secrets(&value, schema));
			if stripped != settings.0 {
				sqlx::query("UPDATE user_tool_settings SET settings = $2 WHERE id = $1").bind(id).bind(Json(stripped)).execute(&mut *tx).await?;
			}
		}
		Ok(())
	}

	async fn sync_system_functions(tx: &mut sqlx::PgConnection, tool_id: &Uuid, request: &UpdateToolRequest) -> Result<Vec<ToolFunction>, sqlx::Error> {
		if let Some(delete_ids) = request.delete_function_ids.as_deref().filter(|ids| !ids.is_empty()) {
			sqlx::query("DELETE FROM tool_functions WHERE id = ANY($1) AND tool_id = $2")
				.bind(delete_ids)
				.bind(tool_id)
				.execute(&mut *tx)
				.await?;
		}

		if let Some(functions) = &request.functions {
			for (index, function) in functions.iter().enumerate() {
				if let Some(function_id) = function.id {
					sqlx::query(
						r#"
						UPDATE tool_functions SET
							name = $2,
							description = $3,
							input_schema = $4,
							entrypoint = $5,
							sort_order = $6
						WHERE id = $1 AND tool_id = $7
						"#,
					)
					.bind(function_id)
					.bind(&function.name)
					.bind(&function.description)
					.bind(&function.input_schema)
					.bind(&function.entrypoint)
					.bind(index as i32)
					.bind(tool_id)
					.execute(&mut *tx)
					.await?;
				} else {
					sqlx::query(
						r#"
						INSERT INTO tool_functions (tool_id, name, description, input_schema, entrypoint, sort_order)
						VALUES ($1, $2, $3, $4, $5, $6)
						"#,
					)
					.bind(tool_id)
					.bind(&function.name)
					.bind(&function.description)
					.bind(&function.input_schema)
					.bind(&function.entrypoint)
					.bind(index as i32)
					.execute(&mut *tx)
					.await?;
				}
			}
		}

		sqlx::query_as::<_, ToolFunction>("SELECT * FROM tool_functions WHERE tool_id = $1 ORDER BY sort_order, created_at")
			.bind(tool_id)
			.fetch_all(&mut *tx)
			.await
	}

	/// Update a system tool and its functions atomically.
	///
	/// # Errors
	///
	/// Returns an error when the transaction or a database operation fails.
	pub async fn update_system(pool: &sqlx::PgPool, tool_id: &Uuid, request: &UpdateToolRequest) -> Result<Option<(Self, Vec<ToolFunction>)>, crate::types::AppError> {
		let mut tx = pool.begin().await?;
		let existing = sqlx::query_as::<_, (ToolSourceKind, Json<Value>, Json<Value>)>(
			"SELECT source_kind, source_config, settings_schema FROM tools WHERE id = $1 AND owner_id IS NULL FOR UPDATE",
		)
		.bind(tool_id)
		.fetch_optional(&mut *tx)
		.await?;
		let Some((source_kind, existing_source_config, existing_settings_schema)) = existing else {
			tx.rollback().await?;
			return Ok(None);
		};
		Self::check_not_in_file(&mut tx, tool_id).await?;
		if source_kind == ToolSourceKind::Http
			&& let Some(updated) = &request.source_config
		{
			if crate::utils::encryption::config_redirects_secrets(&existing_source_config.0, updated, &["headers"]) {
				return Err(crate::utils::response::ErrorCode::SecretRequiredForNewHost.into());
			}
			let old_url = existing_source_config.0.get("url").and_then(Value::as_str).unwrap_or_default();
			let new_url = updated.get("url").and_then(Value::as_str).unwrap_or_default();
			if old_url != new_url && !crate::utils::outbound::same_origin(old_url, new_url) {
				let schemas: Vec<&Value> = std::iter::once(&existing_settings_schema.0).chain(request.settings_schema.as_ref()).collect();
				Self::clear_secret_settings(&mut tx, tool_id, &schemas).await?;
			}
		}
		let source_config = request
			.source_config
			.as_ref()
			.map(|config| protect_tool_source_config(&source_kind, config, Some(&existing_source_config.0)))
			.transpose()
			.map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
		let tool = sqlx::query_as::<_, Tool>(
			r#"
			UPDATE tools SET
				name = CASE WHEN source_kind = 'BUILTIN' THEN name ELSE COALESCE($2, name) END,
				display_name = COALESCE($3, display_name),
				description = COALESCE($4, description),
				icon = COALESCE($5, icon),
				source_config = COALESCE($6, source_config),
				input_schema = COALESCE($7, input_schema),
				settings_schema = COALESCE($8, settings_schema),
				is_enabled = COALESCE($9, is_enabled),
				system_prompt = COALESCE($10, system_prompt),
				updated_at = NOW()
			WHERE id = $1 AND owner_id IS NULL
			RETURNING *
			"#,
		)
		.bind(tool_id)
		.bind(&request.name)
		.bind(&request.display_name)
		.bind(&request.description)
		.bind(&request.icon)
		.bind(&source_config)
		.bind(&request.input_schema)
		.bind(&request.settings_schema)
		.bind(request.is_enabled)
		.bind(&request.system_prompt)
		.fetch_optional(&mut *tx)
		.await?;
		let Some(tool) = tool else {
			tx.rollback().await?;
			return Ok(None);
		};

		let functions = Self::sync_system_functions(&mut tx, tool_id, request).await?;
		if tool.source_kind == ToolSourceKind::Http && (request.source_config.is_some() || request.functions.is_some()) {
			let base_url = tool.source_config.get("url").and_then(Value::as_str).ok_or(crate::utils::response::ErrorCode::ValidationFailed)?;
			validate_http_entrypoints(Some(base_url), functions.iter().map(|f| f.entrypoint.as_deref()))?;
		}
		tx.commit().await?;
		Ok(Some((tool, functions)))
	}

	/// Store validated settings for a system tool.
	///
	/// # Errors
	///
	/// Returns an error when the tool does not exist, image model settings are invalid, or a database operation fails.
	pub async fn set_system_settings(pool: &sqlx::PgPool, tool_id: &Uuid, settings: &serde_json::Value) -> Result<(), super::ToolSettingsError> {
		let mut tx = pool.begin().await?;
		let tool = sqlx::query_as::<_, Tool>("SELECT * FROM tools WHERE id = $1 AND owner_id IS NULL FOR UPDATE")
			.bind(tool_id)
			.fetch_optional(&mut *tx)
			.await?
			.ok_or(super::ToolSettingsError::NotFound)?;
		Self::check_not_in_file(&mut tx, tool_id).await?;

		if tool.source_kind == ToolSourceKind::Builtin && tool.source_config.get("builtin_id").and_then(serde_json::Value::as_str) == Some("imagegen") {
			let model_id = settings
				.get("image_model_id")
				.and_then(serde_json::Value::as_str)
				.and_then(|value| Uuid::parse_str(value).ok())
				.ok_or(super::ToolSettingsError::Invalid)?;
			if !Self::makes_images(&mut *tx, &model_id).await? {
				return Err(super::ToolSettingsError::Invalid);
			}
		}

		let existing = sqlx::query_scalar::<_, Json<Value>>("SELECT settings FROM user_tool_settings WHERE tool_id = $1 AND user_id IS NULL")
			.bind(tool_id)
			.fetch_optional(&mut *tx)
			.await?
			.map(|settings| settings.0);
		let protected = encrypt_schema_secrets(settings, &tool.settings_schema, existing.as_ref())?;

		Self::store_system_settings(&mut tx, tool_id, &protected).await?;
		tx.commit().await?;
		Ok(())
	}

	/// Whether an enabled model can be used by the image tool.
	pub(super) async fn makes_images(executor: impl sqlx::PgExecutor<'_>, model_id: &Uuid) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar(
			r#"
			SELECT EXISTS (
				SELECT 1
				FROM models m
				JOIN providers p ON p.id = m.provider_id
				WHERE m.id = $1
				  AND m.is_enabled = true
				  AND p.is_enabled = true
				  AND p.kind IN ('OPENAI', 'OPENROUTER', 'GOOGLE')
				  AND EXISTS (
					  SELECT 1
					  FROM jsonb_array_elements_text(COALESCE(m.output_modalities, '[]'::jsonb)) AS modality(value)
					  WHERE LOWER(modality.value) = 'image'
				  )
			)
			"#,
		)
		.bind(model_id)
		.fetch_one(executor)
		.await
	}

	/// Stores the settings of the installation for a tool; their secrets must be encrypted.
	pub(super) async fn store_system_settings(tx: &mut sqlx::PgConnection, tool_id: &Uuid, settings: &Value) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
			INSERT INTO user_tool_settings (user_id, tool_id, settings)
			VALUES (NULL, $1, $2)
			ON CONFLICT (tool_id) WHERE user_id IS NULL
			DO UPDATE SET settings = EXCLUDED.settings, updated_at = NOW()
			"#,
		)
		.bind(tool_id)
		.bind(settings)
		.execute(tx)
		.await?;
		Ok(())
	}

	pub async fn system_settings_for_admin(pool: &sqlx::PgPool, tool_id: &Uuid) -> Result<Value, super::ToolSettingsError> {
		let row = sqlx::query_as::<_, (Json<Value>, Option<Json<Value>>)>(
			r#"
			SELECT t.settings_schema, settings.settings
			FROM tools t
			LEFT JOIN user_tool_settings settings ON settings.tool_id = t.id AND settings.user_id IS NULL
			WHERE t.id = $1 AND t.owner_id IS NULL
			"#,
		)
		.bind(tool_id)
		.fetch_optional(pool)
		.await?
		.ok_or(super::ToolSettingsError::NotFound)?;
		Ok(row
			.1
			.map_or_else(|| Ok(serde_json::json!({})), |settings| mask_schema_secrets(&settings.0, &row.0.0))?)
	}

	pub async fn effective_settings_for_user(pool: &sqlx::PgPool, tool_id: &Uuid, user_id: Option<&Uuid>) -> Result<Value, super::ToolSettingsError> {
		let row = sqlx::query_as::<_, (Json<Value>, Option<Json<Value>>)>(
			r#"
			SELECT t.settings_schema, settings.settings
			FROM tools t
			LEFT JOIN LATERAL (
				SELECT user_tool_settings.settings
				FROM user_tool_settings
				WHERE user_tool_settings.tool_id = t.id
				  AND (user_tool_settings.user_id = $2 OR user_tool_settings.user_id IS NULL)
				ORDER BY user_tool_settings.user_id NULLS LAST
				LIMIT 1
			) settings ON true
			WHERE t.id = $1
			"#,
		)
		.bind(tool_id)
		.bind(user_id)
		.fetch_optional(pool)
		.await?
		.ok_or(super::ToolSettingsError::NotFound)?;
		Ok(row
			.1
			.map_or_else(|| Ok(serde_json::json!({})), |settings| decrypt_schema_secrets(&settings.0, &row.0.0))?)
	}

	pub fn revealed_source_config(&self) -> Result<Value, crate::utils::encryption::EncryptionError> {
		if self.source_kind != ToolSourceKind::Http || self.source_config.get("headers").is_none() {
			return Ok(self.source_config.clone());
		}
		let mut revealed = self.source_config.clone();
		revealed["headers"] = decrypt_object_values(self.source_config.get("headers").unwrap_or(&Value::Null))?;
		Ok(revealed)
	}

	pub fn to_tool_specs(&self, functions: &[ToolFunction]) -> Vec<omniference::types::ToolSpec> {
		if functions.is_empty() {
			return vec![omniference::types::ToolSpec::JsonSchema {
				name: self.name.clone(),
				description: self.description.clone(),
				schema: self.input_schema.clone(),
				strict: Some(false),
				defer_loading: false,
			}];
		}

		functions
			.iter()
			.map(|f| {
				let name = if functions.len() == 1 {
					self.name.clone()
				} else {
					format!("{}_{}", self.name, f.name)
				};
				omniference::types::ToolSpec::JsonSchema {
					name,
					description: f.description.clone().or_else(|| self.description.clone()),
					schema: f.input_schema.clone(),
					strict: Some(false),
					defer_loading: false,
				}
			})
			.collect()
	}

	pub async fn list_system(pool: &sqlx::PgPool) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Tool>("SELECT * FROM tools WHERE owner_id IS NULL ORDER BY created_at DESC")
			.fetch_all(pool)
			.await
	}

	pub async fn find_by_id_system(pool: &sqlx::PgPool, id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Tool>("SELECT * FROM tools WHERE id = $1 AND owner_id IS NULL")
			.bind(id)
			.fetch_optional(pool)
			.await
	}

	/// Deletes a system tool and returns whether it existed.
	///
	/// # Errors
	///
	/// Returns an error when the configuration file sets the tool or the database fails.
	pub async fn delete_system(pool: &sqlx::PgPool, id: &Uuid) -> Result<bool, crate::types::AppError> {
		let mut tx = pool.begin().await?;
		let result = sqlx::query("DELETE FROM tools WHERE id = $1 AND owner_id IS NULL").bind(id).execute(&mut *tx).await?;
		Self::check_not_in_file(&mut tx, id).await?;
		tx.commit().await?;
		Ok(result.rows_affected() > 0)
	}

	/// Whether any of the tools with these IDs belongs to a user rather than the installation.
	pub async fn any_personal(executor: impl sqlx::PgExecutor<'_>, ids: &[Uuid]) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM tools WHERE id = ANY($1) AND owner_id IS NOT NULL)").bind(ids).fetch_one(executor).await
	}

	/// Fetch enabled tools by id that the user may use (owned by the user or global).
	pub async fn find_enabled_for_user(pool: &sqlx::PgPool, ids: &[Uuid], user_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Tool>(
			r#"
			SELECT id, owner_id, name, display_name, description, icon, source_kind,
			       source_config, input_schema, settings_schema, is_enabled, can_test, system_prompt, created_at, updated_at
			FROM tools
			WHERE id = ANY($1) AND is_enabled = true AND (owner_id = $2 OR owner_id IS NULL)
			"#,
		)
		.bind(ids)
		.bind(user_id)
		.fetch_all(pool)
		.await
	}

	/// Like [`Self::find_enabled_for_user`], but also excludes MCP tools whose server is disabled.
	pub async fn find_runnable_for_user(pool: &sqlx::PgPool, ids: &[Uuid], user_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Tool>(
			r#"
			SELECT t.id, t.owner_id, t.name, t.display_name, t.description, t.icon, t.source_kind,
			       t.source_config, t.input_schema, t.settings_schema, t.is_enabled, t.can_test, t.system_prompt, t.created_at, t.updated_at
			FROM tools t
			LEFT JOIN mcp_servers s ON t.source_kind = 'MCP' AND s.id::text = t.source_config->>'mcp_server_id'
			WHERE t.id = ANY($1)
			  AND t.is_enabled = true
			  AND (t.owner_id = $2 OR t.owner_id IS NULL)
			  AND (t.source_kind <> 'MCP' OR s.is_enabled IS NOT FALSE)
			"#,
		)
		.bind(ids)
		.bind(user_id)
		.fetch_all(pool)
		.await
	}

	/// The ID of the enabled system builtin tool `builtin_id` among `ids`, if it is one of them.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn enabled_builtin_among(pool: &sqlx::PgPool, ids: &[Uuid], builtin_id: &str) -> Result<Option<Uuid>, sqlx::Error> {
		sqlx::query_scalar(
			r#"
			SELECT id FROM tools
			WHERE id = ANY($1) AND is_enabled = true AND owner_id IS NULL
			  AND source_kind = 'BUILTIN' AND source_config->>'builtin_id' = $2
			LIMIT 1
			"#,
		)
		.bind(ids)
		.bind(builtin_id)
		.fetch_optional(pool)
		.await
	}

	/// The tools among `ids` that run on the server: tools of a user's MCP server on their own machine run in their browser.
	pub async fn server_side_among(pool: &sqlx::PgPool, ids: &[Uuid]) -> Result<Vec<Uuid>, sqlx::Error> {
		let rows: Vec<(Uuid, Option<String>)> = sqlx::query_as(
			"SELECT t.id, s.connection_config->>'url' FROM tools t
			 LEFT JOIN mcp_servers s ON t.source_kind = 'MCP' AND t.owner_id IS NOT NULL AND s.id::text = t.source_config->>'mcp_server_id'
			 WHERE t.id = ANY($1)",
		)
		.bind(ids)
		.fetch_all(pool)
		.await?;
		Ok(rows
			.into_iter()
			.filter(|(_, url)| !url.as_deref().is_some_and(crate::utils::tools::mcp::is_browser_mcp_url))
			.map(|(id, _)| id)
			.collect())
	}

	/// Whether an enabled system builtin tool `builtin_id` exists.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn builtin_enabled(pool: &sqlx::PgPool, builtin_id: &str) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar(
			"SELECT EXISTS (SELECT 1 FROM tools WHERE is_enabled = true AND owner_id IS NULL AND source_kind = 'BUILTIN' AND source_config->>'builtin_id' = $1)",
		)
		.bind(builtin_id)
		.fetch_one(pool)
		.await
	}

	/// Look up an enabled tool by name that the user may use, preferring the
	/// user-owned tool over a global one on a name collision.
	pub async fn find_enabled_by_name_for_user(pool: &sqlx::PgPool, name: &str, user_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Tool>(
			r#"
			SELECT id, owner_id, name, display_name, description, icon, source_kind,
			       source_config, input_schema, settings_schema, is_enabled, can_test, system_prompt, created_at, updated_at
			FROM tools
			WHERE name = $1 AND is_enabled = true AND (owner_id = $2 OR owner_id IS NULL)
			ORDER BY owner_id NULLS LAST
			LIMIT 1
			"#,
		)
		.bind(name)
		.bind(user_id)
		.fetch_optional(pool)
		.await
	}

	/// Display names of the generated tools for a given MCP server and owner scope.
	pub async fn names_for_mcp_server(pool: &sqlx::PgPool, server_id: &Uuid, owner_id: Option<&Uuid>) -> Result<Vec<String>, sqlx::Error> {
		Ok(Self::names_for_mcp_servers(pool, std::slice::from_ref(server_id), owner_id).await?.remove(server_id).unwrap_or_default())
	}

	/// Display names of the generated tools for a batch of MCP servers in an owner scope.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn names_for_mcp_servers(pool: &sqlx::PgPool, server_ids: &[Uuid], owner_id: Option<&Uuid>) -> Result<HashMap<Uuid, Vec<String>>, sqlx::Error> {
		if server_ids.is_empty() {
			return Ok(HashMap::new());
		}
		let id_strings: Vec<String> = server_ids.iter().map(Uuid::to_string).collect();
		let rows = sqlx::query!(
			r#"SELECT source_config->>'mcp_server_id' AS "server_id!", display_name FROM tools
			 WHERE source_kind = 'MCP' AND owner_id IS NOT DISTINCT FROM $2 AND (source_config->>'mcp_server_id') = ANY($1::text[])
			 ORDER BY display_name"#,
			&id_strings,
			owner_id
		)
		.fetch_all(pool)
		.await?;
		let mut by_server: HashMap<Uuid, Vec<String>> = HashMap::new();
		for row in rows {
			if let Ok(server_id) = Uuid::parse_str(&row.server_id) {
				by_server.entry(server_id).or_default().push(row.display_name);
			}
		}
		Ok(by_server)
	}

	/// List enabled tools visible to the user in the chat tool selector
	/// (their own tools plus global tools).
	pub async fn list_for_user(pool: &sqlx::PgPool, user_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Tool>(
			r#"
			SELECT id, owner_id, name, display_name, description, icon, source_kind,
			       source_config, input_schema, settings_schema, is_enabled, can_test, system_prompt, created_at, updated_at
			FROM tools
			WHERE is_enabled = true AND (owner_id = $1 OR owner_id IS NULL)
			ORDER BY created_at DESC
			"#,
		)
		.bind(user_id)
		.fetch_all(pool)
		.await
	}

	/// The tool as the settings pages see it.
	///
	/// # Errors
	///
	/// Returns a database error when a query fails.
	pub async fn into_admin_response(self, pool: &sqlx::PgPool) -> Result<ToolResponse, sqlx::Error> {
		let functions = ToolFunction::list_by_tool(pool, &self.id).await?;
		let managed_by_config_file = ConfigFileEntries::manages(pool, EntityKind::Tool, &[self.id]).await?;
		Ok(ToolResponse {
			managed_by_config_file,
			..ToolResponse::from_tool_with_functions(self, functions)
		})
	}

	/// List tools as API responses: all system tools for `None`, or the enabled
	/// tools a user may use (without system prompts) for `Some(user_id)`.
	pub async fn list_responses(pool: &sqlx::PgPool, user_id: Option<&Uuid>) -> Result<Vec<ToolResponse>, sqlx::Error> {
		let tools = match user_id {
			Some(user_id) => Self::list_for_user(pool, user_id).await?,
			None => Self::list_system(pool).await?,
		};

		let tool_ids: Vec<Uuid> = tools.iter().map(|t| t.id).collect();
		let mut functions_by_tool: HashMap<Uuid, Vec<ToolFunction>> = HashMap::new();
		for f in ToolFunction::list_by_tool_ids(pool, &tool_ids).await.unwrap_or_default() {
			functions_by_tool.entry(f.tool_id).or_default().push(f);
		}

		let mut responses: Vec<ToolResponse> = tools
			.into_iter()
			.map(|t| {
				let funcs = functions_by_tool.remove(&t.id).unwrap_or_default();
				ToolResponse::from_tool_with_functions(t, funcs)
			})
			.collect();

		let server_ids: Vec<Uuid> = responses.iter().filter_map(|r| r.mcp_server_id).collect();
		if !server_ids.is_empty() {
			let server_names = McpServer::names_by_ids(pool, &server_ids).await.unwrap_or_default();
			for r in &mut responses {
				r.mcp_server_name = r.mcp_server_id.and_then(|id| server_names.get(&id).cloned());
			}
		}

		if user_id.is_some() {
			responses = responses.into_iter().map(ToolResponse::into_public).collect();
		} else {
			let in_file = ConfigFileEntries::ids(pool, EntityKind::Tool).await?;
			for response in &mut responses {
				response.managed_by_config_file = in_file.contains(&response.id);
			}
		}
		Ok(responses)
	}
}
