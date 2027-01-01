#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, config_variable, start_with_file as start};
	use crate::types::config_file::{load, refresh_references};
	use crate::types::tools::{CreateToolRequest, Tool, ToolResponse};
	use crate::types::{AppError, McpServer};
	use crate::utils::response::ErrorCode;
	use serde_json::{Value, json};
	use sqlx::PgPool;
	use uuid::Uuid;

	async fn audit_rows(pool: &PgPool) -> Result<i64, sqlx::Error> {
		sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'config_updated'").fetch_one(pool).await
	}

	fn refused<T>(result: Result<T, impl Into<AppError>>) -> bool {
		matches!(result.map_err(Into::into), Err(AppError::Code(ErrorCode::ManagedByConfigFile)))
	}

	mod tools {
		use super::*;

		const HTTP: &str = "    weather:\n      display_name: Weather\n      description: Weather of a city\n      url: 'https://api.example.com/v1'\n      headers: { Authorization: { env: KEY } }\n      functions:\n        - { name: now, entrypoint: '/now?city={{input.city}}', input_schema: { type: object, properties: { city: { type: string } } } }\n        - { name: forecast, description: The next days, entrypoint: /forecast }\n";

		async fn find(pool: &PgPool, name: &str) -> Result<ToolResponse, sqlx::Error> {
			let tools = Tool::list_responses(pool, None).await?;
			tools.into_iter().find(|tool| tool.name == name).ok_or(sqlx::Error::RowNotFound)
		}

		fn http_request(name: &str) -> Result<CreateToolRequest, serde_json::Error> {
			serde_json::from_value(json!({
				"name": name, "display_name": "By hand", "source_kind": "HTTP", "source_config": {"method": "POST", "url": "https://old.example.com", "headers": {"X-Key": "old"}},
				"functions": [{"name": "now", "input_schema": {}}, {"name": "gone", "input_schema": {}}],
				"settings_schema": {"type": "object", "properties": {"token": {"type": "string", "secret": true}}},
			}))
		}

		#[sqlx::test]
		async fn built_in_tools_are_created_with_their_texts_and_settings(pool: PgPool) -> TestResult {
			let file = "settings: { language: de }\ntools:\n  web_search: { provider: exa, region: eu, api_key: { env: KEY }, system_prompt: Search first. }\n  subagents: {}\n  knowledge_search: { enabled: false }\n";
			start(&pool, file).await?;
			let search = find(&pool, "websearch").await?;
			assert!(search.is_enabled && search.can_test && search.managed_by_config_file);
			assert_eq!(search.system_prompt.as_deref(), Some("Search first."));
			assert_eq!(search.functions.iter().map(|function| function.name.as_str()).collect::<Vec<_>>(), ["websearch", "crawl"]);
			let german: String = sqlx::query_scalar("SELECT value FROM i18n_translations WHERE language = 'de' AND key_path = 'settings.tools.websearch.description'").fetch_one(&pool).await?;
			assert_eq!(search.description, Some(german));
			assert!(!search.settings_schema.to_string().contains('$'), "every text is translated");
			assert_eq!(Tool::effective_settings_for_user(&pool, &search.id, None).await?, json!({"provider": "exa", "region": "eu", "api_key": "sk-first"}));
			let stored: Value = sqlx::query_scalar("SELECT settings FROM user_tool_settings WHERE tool_id = $1").bind(search.id).fetch_one(&pool).await?;
			assert!(!stored.to_string().contains("sk-first"), "the key is encrypted");
			let (agents, knowledge) = (find(&pool, "agents").await?, find(&pool, "knowledge_search").await?);
			assert!(agents.is_enabled && !agents.can_test && !knowledge.is_enabled && !knowledge.can_test);
			assert!(Tool::builtin_enabled(&pool, "agents").await? && !Tool::builtin_enabled(&pool, "knowledge").await?);

			let rows = audit_rows(&pool).await?;
			start(&pool, file).await?;
			assert_eq!((audit_rows(&pool).await?, find(&pool, "websearch").await?.updated_at), (rows, search.updated_at), "nothing is written twice");
			start(&pool, &file.replace("{ env: KEY }", "{ env: NEW_KEY }").replace("language: de", "language: en")).await?;
			let changed = find(&pool, "websearch").await?;
			assert_eq!(Tool::effective_settings_for_user(&pool, &search.id, None).await?["api_key"], "sk-second");
			assert!(changed.id == search.id && changed.description != search.description);
			assert_eq!(changed.functions[0].id, search.functions[0].id, "functions keep their ID");
			Ok(())
		}

		#[sqlx::test]
		async fn http_tools_take_over_their_namesake_and_are_disabled_afterwards(pool: PgPool) -> TestResult {
			crate::utils::encryption::init_for_test([0x42; 32])?;
			let (own, functions) = Tool::create_system(&pool, &http_request("Weather")?).await?;
			Tool::set_system_settings(&pool, &own.id, &json!({"token": "secret"})).await?;
			let file = format!("tools:\n  http:\n{HTTP}");
			start(&pool, &file).await?;
			let tool = find(&pool, "weather").await?;
			assert_eq!((tool.id, tool.display_name.as_str(), &tool.settings_schema), (own.id, "Weather", &Value::Null));
			assert_eq!(tool.functions.iter().map(|function| function.name.as_str()).collect::<Vec<_>>(), ["now", "forecast"]);
			assert_eq!(tool.functions[0].id, functions[0].id);
			assert_eq!(Tool::system_settings_for_admin(&pool, &own.id).await?, json!({}), "a tool of the file has no settings");
			let stored = Tool::find_by_id_system(&pool, &own.id).await?.ok_or("tool missing")?;
			assert!(!stored.source_config.to_string().contains("sk-first"), "headers are encrypted");
			assert_eq!(
				stored.revealed_source_config()?,
				json!({"method": "GET", "url": "https://api.example.com/v1", "headers": {"Authorization": "sk-first"}, "body_template": null})
			);
			let rows = audit_rows(&pool).await?;
			start(&pool, &file).await?;
			assert_eq!((audit_rows(&pool).await?, find(&pool, "weather").await?.updated_at), (rows, tool.updated_at), "nothing is written twice");

			start(&pool, "tools: { subagents: {} }\n").await?;
			let released = find(&pool, "weather").await?;
			assert!(!released.is_enabled && !released.managed_by_config_file);
			Tool::update_system(&pool, &released.id, &serde_json::from_value(json!({"is_enabled": true}))?).await?;
			start(&pool, "tools: { subagents: {} }\n").await?;
			assert!(find(&pool, "weather").await?.is_enabled, "a released tool is not disabled again");
			Ok(())
		}

		#[sqlx::test]
		async fn a_built_in_tool_is_not_an_http_tool_with_its_name(pool: PgPool) -> TestResult {
			let (own, _) = Tool::create_system(&pool, &http_request("agents")?).await?;
			start(&pool, "tools: { subagents: {} }\n").await?;
			let tools = Tool::list_responses(&pool, None).await?;
			assert_eq!(tools.len(), 2);
			assert!(tools.iter().all(|tool| tool.managed_by_config_file != (tool.id == own.id)));
			Ok(())
		}

		#[sqlx::test]
		async fn the_image_tool_gets_its_model_once_it_exists(pool: PgPool) -> TestResult {
			let file = "providers: { main: { name: Main, kind: OPENAI, base_url: 'https://llm.example.com/v1' } }\ntools: { image_generation: { model: main/paint } }\n";
			start(&pool, file).await?;
			let tool = find(&pool, "imagegen").await?.id;
			assert_eq!(Tool::system_settings_for_admin(&pool, &tool).await?, json!({}));
			let model: Uuid = sqlx::query_scalar("INSERT INTO models (provider_id, model_id, display_name) SELECT id, 'paint', 'Paint' FROM providers RETURNING id").fetch_one(&pool).await?;
			refresh_references(&pool).await?;
			assert_eq!(Tool::system_settings_for_admin(&pool, &tool).await?, json!({}), "a chat model cannot be used");
			sqlx::query(r#"UPDATE models SET output_modalities = '["IMAGE"]'"#).execute(&pool).await?;
			refresh_references(&pool).await?;
			assert_eq!(Tool::system_settings_for_admin(&pool, &tool).await?, json!({"image_model_id": model}));
			let rows = audit_rows(&pool).await?;
			start(&pool, file).await?;
			refresh_references(&pool).await?;
			assert_eq!(audit_rows(&pool).await?, rows, "nothing is written twice");
			Ok(())
		}

		#[sqlx::test]
		async fn they_are_locked(pool: PgPool) -> TestResult {
			start(&pool, &format!("tools:\n  web_search: {{ provider: tavily, api_key: {{ env: KEY }} }}\n  http:\n{HTTP}")).await?;
			let (search, weather) = (find(&pool, "websearch").await?.id, find(&pool, "weather").await?.id);
			let off = serde_json::from_value(json!({"is_enabled": false}))?;
			for tool in [&search, &weather] {
				assert!(refused(Tool::update_system(&pool, tool, &off).await));
				assert!(refused(Tool::set_system_settings(&pool, tool, &json!({"provider": "exa"})).await));
				assert!(refused(Tool::delete_system(&pool, tool).await));
			}
			assert!(Tool::list_responses(&pool, None).await?.iter().all(|tool| tool.is_enabled && tool.managed_by_config_file));
			assert!(find(&pool, "weather").await?.id == weather, "it still exists");
			load(&pool, None, &config_variable).await?;
			assert!(find(&pool, "weather").await?.is_enabled, "without a file nothing is disabled");
			assert!(Tool::delete_system(&pool, &weather).await?);
			Ok(())
		}
	}

	mod mcp_servers {
		use super::*;
		use crate::types::config_file::{ConfigFileEntries, EntityKind};
		use crate::types::tools::McpScope;
		use axum::http::StatusCode;
		use axum::response::{IntoResponse, Response};
		use axum::{Json, Router, routing::post};

		async fn find(pool: &PgPool, name: &str) -> Result<McpServer, sqlx::Error> {
			McpServer::list_system(pool).await?.into_iter().find(|server| server.name == name).ok_or(sqlx::Error::RowNotFound)
		}

		async fn answer(Json(request): Json<Value>) -> Response {
			let Some(id) = request.get("id") else {
				return StatusCode::ACCEPTED.into_response();
			};
			let result = match request["method"].as_str() {
				Some("initialize") => json!({"protocolVersion": "2025-06-18", "capabilities": {"tools": {}}, "serverInfo": {"name": "stub", "version": "1"}}),
				_ => json!({"tools": [{"name": "lookup", "description": "Looks something up", "inputSchema": {"type": "object"}}]}),
			};
			Json(json!({"jsonrpc": "2.0", "id": id, "result": result})).into_response()
		}

		async fn tool_names(pool: &PgPool) -> Result<Vec<String>, sqlx::Error> {
			sqlx::query_scalar("SELECT name FROM tools WHERE source_kind = 'MCP' ORDER BY name").fetch_all(pool).await
		}

		async fn check(pool: &PgPool, name: &str) -> Result<Option<String>, sqlx::Error> {
			let in_file = ConfigFileEntries::ids(pool, EntityKind::McpServer).await?;
			find(pool, name).await?.check_health(pool, &in_file).await?;
			Ok(find(pool, name).await?.health_status)
		}

		#[sqlx::test]
		async fn their_tools_are_added_when_they_answer(pool: PgPool) -> TestResult {
			let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
			let url = format!("http://{}/mcp", listener.local_addr()?);
			tokio::spawn(async move { axum::serve(listener, Router::new().route("/mcp", post(answer))).await });
			let own = json!({"url": url, "headers": {}});
			McpServer::create(&pool, None, "By hand", "http", &own, true).await?;
			start(&pool, "mcp_servers: { docs: { url: 'http://127.0.0.1:9/mcp' } }\n").await?;
			assert_eq!((check(&pool, "docs").await?.as_deref(), tool_names(&pool).await?.len()), (Some("unhealthy"), 0));

			let file = format!("mcp_servers: {{ docs: {{ url: '{url}' }} }}\n");
			start(&pool, &file).await?;
			assert_eq!(find(&pool, "docs").await?.health_status, None, "a changed server is asked again");
			assert_eq!((check(&pool, "docs").await?.as_deref(), tool_names(&pool).await?), (Some("healthy"), vec!["mcp_docs_lookup".to_owned()]));
			sqlx::query("DELETE FROM tools").execute(&pool).await?;
			check(&pool, "docs").await?;
			assert!(tool_names(&pool).await?.is_empty(), "a server that keeps answering is left alone");
			check(&pool, "By hand").await?;
			assert!(tool_names(&pool).await?.is_empty(), "administrators add the tools of their own servers");

			start(&pool, &file.replace("docs: {", "docs: { name: Manuals,")).await?;
			check(&pool, "Manuals").await?;
			assert_eq!(tool_names(&pool).await?, ["mcp_manuals_lookup"]);
			Ok(())
		}

		#[sqlx::test]
		async fn they_take_over_their_namesake_and_keep_their_client(pool: PgPool) -> TestResult {
			crate::utils::encryption::init_for_test([0x42; 32])?;
			let own = McpServer::create(&pool, None, "docs", "http", &json!({"url": "https://docs.example.com/mcp", "headers": {"X-Key": "old"}}), true).await?;
			sqlx::query("UPDATE mcp_servers SET oauth_client = '{}'").execute(&pool).await?;
			let file = |url: &str| {
				format!("mcp_servers:\n  docs:\n    name: Docs\n    url: 'https://{url}/mcp'\n    headers: {{ X-Key: {{ env: KEY }} }}\n    oauth: {{ client_id: app, client_secret: {{ env: NEW_KEY }}, scopes: [read, write] }}\n")
			};
			start(&pool, &file("docs.example.com")).await?;
			let server = find(&pool, "Docs").await?;
			assert_eq!((server.id, server.uses_oauth()), (own.id, true));
			assert_eq!(
				server.connection_config,
				json!({"url": "https://docs.example.com/mcp", "headers": {"X-Key": "sk-first"}, "oauth": {"client_id": "app", "scopes": "read write"}, "oauth_secrets": {"client_secret": "sk-second"}})
			);
			let (stored, has_client): (Value, bool) = sqlx::query_as("SELECT connection_config, oauth_client IS NOT NULL FROM mcp_servers").fetch_one(&pool).await?;
			assert!(has_client && !stored.to_string().contains("sk-"), "secrets are encrypted");
			let rows = audit_rows(&pool).await?;
			start(&pool, &file("docs.example.com")).await?;
			assert_eq!((audit_rows(&pool).await?, find(&pool, "Docs").await?.updated_at), (rows, server.updated_at), "nothing is written twice");
			start(&pool, &file("new.example.com")).await?;
			let has_client: bool = sqlx::query_scalar("SELECT oauth_client IS NOT NULL FROM mcp_servers").fetch_one(&pool).await?;
			assert!(!has_client, "the client belongs to the old address");
			Ok(())
		}

		#[sqlx::test]
		async fn they_are_locked_and_disabled_afterwards(pool: PgPool) -> TestResult {
			start(&pool, "mcp_servers: { docs: { url: 'https://docs.example.com/mcp' } }\n").await?;
			let id = find(&pool, "docs").await?.id;
			let listed = McpScope::System.list(&pool).await?;
			assert!(listed.len() == 1 && listed[0].managed_by_config_file);
			assert!(find(&pool, "docs").await?.into_response_with_tools(&pool, None).await.managed_by_config_file);
			let off = serde_json::from_value(json!({"is_enabled": false}))?;
			assert!(refused(McpScope::System.update(&pool, &id, &off).await));
			assert!(refused(McpServer::delete_scoped(&pool, &id, None).await));
			assert!(find(&pool, "docs").await?.is_enabled);

			start(&pool, "").await?;
			let released = McpScope::System.list(&pool).await?;
			assert!(released.len() == 1 && !released[0].is_enabled && !released[0].managed_by_config_file);
			assert!(McpServer::delete_scoped(&pool, &id, None).await?);
			Ok(())
		}
	}
}
