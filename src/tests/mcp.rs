#[cfg(test)]
mod tests {
	use crate::types::ClientToolPending;
	use crate::types::tools::McpServerResponse;
	use crate::types::tools::{McpServer, Tool, ToolSourceKind};
	use crate::utils::tools::mcp::{
		McpUrlPolicy, is_public_ip, is_public_ipv6, is_remote_mcp_url_syntax_allowed, validate_and_resolve_remote_mcp_url, validate_remote_mcp_url,
	};
	use crate::tests::support::insert_user;
	use sqlx::PgPool;
	use std::net::{IpAddr, Ipv6Addr, SocketAddr};
	use uuid::Uuid;

	async fn create_user(pool: &PgPool, suffix: &str) -> Uuid {
		insert_user(pool, &format!("user_{suffix}")).await.unwrap()
	}

	fn http_config(url: &str) -> serde_json::Value {
		serde_json::json!({ "url": url, "headers": {} })
	}

	fn http_config_with_secret(url: &str) -> serde_json::Value {
		serde_json::json!({ "url": url, "headers": { "Authorization": "Bearer secret" } })
	}

	#[tokio::test]
	async fn public_mcp_url_policy_rejects_restricted_targets() {
		assert!(validate_remote_mcp_url("http://localhost:8080/mcp", McpUrlPolicy::PublicOnly).await.is_err());
		assert!(validate_remote_mcp_url("http://127.0.0.1:8080/mcp", McpUrlPolicy::PublicOnly).await.is_err());
		assert!(validate_remote_mcp_url("http://10.0.0.4/mcp", McpUrlPolicy::PublicOnly).await.is_err());
		assert!(validate_remote_mcp_url("http://169.254.169.254/latest", McpUrlPolicy::PublicOnly).await.is_err());
		assert!(validate_remote_mcp_url("file:///tmp/mcp", McpUrlPolicy::PublicOnly).await.is_err());
	}

	#[test]
	fn admin_mcp_url_policy_allows_local_http_syntax() {
		assert!(is_remote_mcp_url_syntax_allowed("http://127.0.0.1:8080/mcp", McpUrlPolicy::TrustedAdmin));
		assert!(is_remote_mcp_url_syntax_allowed("https://mcp.example.test/rpc", McpUrlPolicy::TrustedAdmin));
		assert!(!is_remote_mcp_url_syntax_allowed("file:///tmp/mcp", McpUrlPolicy::TrustedAdmin));
	}

	#[test]
	fn ipv6_public_check_rejects_mapped_and_transition_prefixes() {
		let rejected = [
			"::ffff:127.0.0.1",
			"::ffff:169.254.169.254",
			"::ffff:10.0.0.5",
			"64:ff9b::a9fe:a9fe",
			"2002:7f00:1::",
			"2001:0::1",
			"::1",
			"fe80::1",
			"fc00::1",
		];
		for text in rejected {
			let ip: Ipv6Addr = text.parse().unwrap();
			assert!(!is_public_ipv6(ip), "{text} must not count as public");
			assert!(!is_public_ip(IpAddr::V6(ip)), "{text} must not count as public");
		}
		let public: Ipv6Addr = "2606:4700::1111".parse().unwrap();
		assert!(is_public_ipv6(public));
		assert!(is_public_ip(IpAddr::V6(public)));
	}

	#[test]
	fn ipv4_public_check_rejects_restricted_ranges() {
		for text in ["127.0.0.1", "10.0.0.5", "169.254.169.254", "0.0.0.0", "100.64.0.1"] {
			let ip: std::net::Ipv4Addr = text.parse().unwrap();
			assert!(!is_public_ip(IpAddr::V4(ip)), "{text} must not count as public");
		}
		let public: std::net::Ipv4Addr = "8.8.8.8".parse().unwrap();
		assert!(is_public_ip(IpAddr::V4(public)));
	}

	#[tokio::test]
	async fn public_mcp_url_policy_rejects_ipv6_transition_and_cgnat_literals() {
		assert!(validate_remote_mcp_url("http://[::ffff:7f00:1]:8080/", McpUrlPolicy::PublicOnly).await.is_err());
		assert!(validate_remote_mcp_url("http://[64:ff9b::a9fe:a9fe]/", McpUrlPolicy::PublicOnly).await.is_err());
		assert!(validate_remote_mcp_url("http://[2002:7f00:1::]/", McpUrlPolicy::PublicOnly).await.is_err());
		assert!(validate_remote_mcp_url("http://100.64.0.1:8080/", McpUrlPolicy::PublicOnly).await.is_err());
		assert!(validate_remote_mcp_url("http://0.0.0.0:8080/", McpUrlPolicy::PublicOnly).await.is_err());
	}

	#[tokio::test]
	async fn resolve_returns_validated_addresses_for_pinned_client() {
		let addrs = validate_and_resolve_remote_mcp_url("http://[2606:4700::1111]:8080/mcp", McpUrlPolicy::PublicOnly)
			.await
			.unwrap();
		assert_eq!(addrs, vec!["[2606:4700::1111]:8080".parse::<SocketAddr>().unwrap()]);

		let admin = validate_and_resolve_remote_mcp_url("http://127.0.0.1:8080/", McpUrlPolicy::TrustedAdmin)
			.await
			.unwrap();
		assert_eq!(admin, vec!["127.0.0.1:8080".parse::<SocketAddr>().unwrap()]);

		assert!(
			validate_and_resolve_remote_mcp_url("http://[::ffff:7f00:1]:8080/", McpUrlPolicy::PublicOnly)
				.await
				.is_err()
		);
	}

	#[tokio::test]
	async fn trusted_admin_mcp_policy_allows_private_but_rejects_restricted_ips() {
		for allowed in ["http://127.0.0.1:8080/mcp", "http://10.0.0.4/mcp", "http://[::1]:8080/mcp"] {
			assert!(
				validate_and_resolve_remote_mcp_url(allowed, McpUrlPolicy::TrustedAdmin).await.is_ok(),
				"{allowed} should be allowed for TrustedAdmin"
			);
		}
		for blocked in [
			"http://169.254.169.254/latest/meta-data/",
			"http://[fe80::1]/mcp",
			"http://[::ffff:169.254.169.254]/mcp",
			"http://[64:ff9b::a9fe:a9fe]/mcp",
			"http://0.0.0.0:8080/mcp",
			"http://[::]:8080/mcp",
			"http://224.0.0.1/mcp",
			"http://[2001:0::1]/mcp",
		] {
			let err = validate_and_resolve_remote_mcp_url(blocked, McpUrlPolicy::TrustedAdmin)
				.await
				.expect_err(&format!("{blocked} must be rejected for TrustedAdmin"));
			assert!(
				err.to_string().contains("MCP URL resolves to a restricted network address"),
				"unexpected error for {blocked}: {err}"
			);
		}
	}

	async fn insert_tool(pool: &PgPool, owner_id: Option<&Uuid>, name: &str) -> Uuid {
		sqlx::query_scalar::<_, Uuid>(
			r#"
			INSERT INTO tools (owner_id, name, display_name, source_kind, source_config, input_schema, is_enabled)
			VALUES ($1, $2, $2, 'HTTP', '{}'::jsonb, '{"type":"object"}'::jsonb, true)
			RETURNING id
			"#,
		)
		.bind(owner_id)
		.bind(name)
		.fetch_one(pool)
		.await
		.unwrap()
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn create_and_scope_servers(pool: PgPool) {
		let user = create_user(&pool, "mcp_owner").await;

		let system = McpServer::create(&pool, None, "sys", "http", &http_config("https://sys.example"), true)
			.await
			.unwrap();
		let owned = McpServer::create(&pool, Some(&user), "mine", "http", &http_config("https://mine.example"), true)
			.await
			.unwrap();

		// list_owned returns only the user's servers, not system ones.
		let owned_list = McpServer::list_owned(&pool, &user).await.unwrap();
		assert_eq!(owned_list.len(), 1);
		assert_eq!(owned_list[0].id, owned.id);

		// list_system returns only system servers.
		let system_list = McpServer::list_system(&pool).await.unwrap();
		assert_eq!(system_list.len(), 1);
		assert_eq!(system_list[0].id, system.id);

		// A user can resolve their own and system servers for execution, but not another owner's.
		assert!(McpServer::find_owned_or_system(&pool, &owned.id, &user).await.unwrap().is_some());
		assert!(McpServer::find_owned_or_system(&pool, &system.id, &user).await.unwrap().is_some());

		let other = create_user(&pool, "mcp_other").await;
		assert!(McpServer::find_owned_or_system(&pool, &owned.id, &other).await.unwrap().is_none());
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn update_and_delete_are_owner_scoped(pool: PgPool) {
		let user = create_user(&pool, "mcp_scope").await;
		let other = create_user(&pool, "mcp_scope_other").await;
		let server = McpServer::create(&pool, Some(&user), "srv", "http", &http_config("https://a.example"), true)
			.await
			.unwrap();

		// A different owner scope cannot update or delete the server.
		assert!(
			McpServer::update_scoped(&pool, &server.id, Some(&other), Some("hacked"), None, None, None)
				.await
				.unwrap()
				.is_none()
		);
		assert!(!McpServer::delete_scoped(&pool, &server.id, Some(&other)).await.unwrap());
		assert!(!McpServer::delete_scoped(&pool, &server.id, None).await.unwrap());

		// The real owner can.
		let updated = McpServer::update_scoped(&pool, &server.id, Some(&user), Some("renamed"), None, None, Some(false))
			.await
			.unwrap()
			.unwrap();
		assert_eq!(updated.name, "renamed");
		assert!(!updated.is_enabled);
		assert!(McpServer::delete_scoped(&pool, &server.id, Some(&user)).await.unwrap());
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn sync_tools_preserves_matching_ids_and_removes_missing_tools(pool: PgPool) {
		let user = create_user(&pool, "mcp_sync").await;
		let server = McpServer::create(&pool, Some(&user), "toolsrv", "http", &http_config("https://t.example"), true)
			.await
			.unwrap();

		let discovered = vec![
			crate::utils::tools::mcp::McpToolInfo {
				name: "search".to_string(),
				description: Some("Search".to_string()),
				input_schema: serde_json::json!({"type": "object"}),
			},
			crate::utils::tools::mcp::McpToolInfo {
				name: "fetch".to_string(),
				description: None,
				input_schema: serde_json::json!({"type": "object"}),
			},
		];

		let created = server.sync_tools(&pool, Some(&user), &discovered).await.unwrap();
		assert_eq!(created.len(), 2);
		assert!(created.iter().all(|t| t.source_kind == ToolSourceKind::Mcp));

		let names = Tool::names_for_mcp_server(&pool, &server.id, Some(&user)).await.unwrap();
		assert_eq!(names.len(), 2);

		// Re-discovery updates metadata without breaking saved selections.
		let smaller = vec![crate::utils::tools::mcp::McpToolInfo {
			name: "search".to_string(),
			description: Some("Updated".to_string()),
			input_schema: serde_json::json!({"type": "object"}),
		}];
		let created2 = server.sync_tools(&pool, Some(&user), &smaller).await.unwrap();
		assert_eq!(created2.len(), 1);
		assert_eq!(created2[0].id, created[0].id);
		assert_eq!(created2[0].description.as_deref(), Some("Updated"));
		let names2 = Tool::names_for_mcp_server(&pool, &server.id, Some(&user)).await.unwrap();
		assert_eq!(names2.len(), 1);
	}

	#[sqlx::test]
	async fn rediscovery_can_reuse_a_retained_tools_old_name(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		let user = create_user(&pool, "mcp_sync_rename").await;
		let server = McpServer::create(&pool, Some(&user), "Search", "http", &http_config("https://t.example"), true).await?;
		let tools = ["query", "api_query"].map(|name| crate::utils::tools::mcp::McpToolInfo {
			name: name.into(),
			description: None,
			input_schema: serde_json::json!({"type": "object"}),
		});
		let before = server.sync_tools(&pool, Some(&user), &tools).await?;
		let renamed = McpServer::update_scoped(&pool, &server.id, Some(&user), Some("Search API"), None, None, None).await?.ok_or("missing server")?;
		let after = renamed.sync_tools(&pool, Some(&user), &tools).await?;
		assert_eq!(after[0].id, before[0].id);
		assert_eq!(after[1].id, before[1].id);
		assert_eq!(after[0].name, "mcp_search_api_query");
		assert_eq!(after[1].name, "mcp_search_api_api_query");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn only_tools_of_local_user_servers_run_in_the_browser(pool: PgPool) {
		let user = create_user(&pool, "mcp_split").await;
		let tool = |name: &str| crate::utils::tools::mcp::McpToolInfo {
			name: name.to_string(),
			description: None,
			input_schema: serde_json::json!({"type": "object"}),
		};
		let local = McpServer::create(&pool, Some(&user), "local", "http", &http_config("http://localhost:3000/mcp"), true)
			.await
			.unwrap();
		let remote = McpServer::create(&pool, Some(&user), "remote", "http", &http_config("https://mcp.example.com/mcp"), true)
			.await
			.unwrap();
		let system = McpServer::create(&pool, None, "system", "http", &http_config("http://localhost:4000/mcp"), true)
			.await
			.unwrap();
		assert!(local.runs_in_browser());
		assert!(!remote.runs_in_browser());
		assert!(!system.runs_in_browser());

		let local_tool = local.sync_tools(&pool, Some(&user), &[tool("a")]).await.unwrap()[0].id;
		let remote_tool = remote.sync_tools(&pool, Some(&user), &[tool("b")]).await.unwrap()[0].id;
		let system_tool = system.sync_tools(&pool, None, &[tool("c")]).await.unwrap()[0].id;

		let mut server_side = Tool::server_side_among(&pool, &[local_tool, remote_tool, system_tool]).await.unwrap();
		server_side.sort();
		let mut expected = vec![remote_tool, system_tool];
		expected.sort();
		assert_eq!(server_side, expected);

		// Disabling an MCP server excludes its tools from chat resolution (find_runnable_for_user),
		// while find_enabled_for_user keeps them so presets referencing the tool can still be saved.
		McpServer::update_scoped(&pool, &local.id, Some(&user), None, None, None, Some(false)).await.unwrap();
		let runnable = Tool::find_runnable_for_user(&pool, &[local_tool, remote_tool], &user).await.unwrap();
		assert_eq!(runnable.len(), 1);
		assert_eq!(runnable[0].id, remote_tool);
		let enabled = Tool::find_enabled_for_user(&pool, &[local_tool, remote_tool], &user).await.unwrap();
		assert_eq!(enabled.len(), 2);
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn lookup_prefers_owned_over_global(pool: PgPool) {
		let user = create_user(&pool, "mcp_lookup").await;

		// Same name owned by the user and globally.
		let global_id = insert_tool(&pool, None, "shared").await;
		let owned_id = insert_tool(&pool, Some(&user), "shared").await;

		let found = Tool::find_enabled_by_name_for_user(&pool, "shared", &user).await.unwrap().unwrap();
		assert_eq!(found.id, owned_id, "user-owned tool should win on name collision");

		// A global-only tool is still resolvable by name.
		insert_tool(&pool, None, "global_only").await;
		let g = Tool::find_enabled_by_name_for_user(&pool, "global_only", &user).await.unwrap().unwrap();
		assert_eq!(g.owner_id, None);

		// find_enabled_for_user includes both owned and global by id.
		let by_ids = Tool::find_enabled_for_user(&pool, &[global_id, owned_id], &user).await.unwrap();
		assert_eq!(by_ids.len(), 2);

		// Another user cannot resolve the first user's owned tool by name (falls back to global).
		let other = create_user(&pool, "mcp_lookup_other").await;
		let found_other = Tool::find_enabled_by_name_for_user(&pool, "shared", &other).await.unwrap().unwrap();
		assert_eq!(found_other.id, global_id);
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn mcp_server_response_masks_secrets_when_requested(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		let server = McpServer::create(&pool, None, "sys_secret", "http", &http_config_with_secret("https://sys.example"), true).await?;

		let masked = McpServerResponse::from_server(server.clone(), false);
		assert_eq!(masked.connection_config["headers"]["Authorization"], "***");

		let unmasked = McpServerResponse::from_server(server, true);
		assert_eq!(unmasked.connection_config["headers"]["Authorization"], "Bearer secret");

		let user = create_user(&pool, "mcp_secret_split").await;
		let local = McpServer::create(&pool, Some(&user), "local_secret", "http", &http_config_with_secret("http://localhost:3000/mcp"), true).await?;
		let remote = McpServer::create(&pool, Some(&user), "remote_secret", "http", &http_config_with_secret("https://remote.example/mcp"), true).await?;
		let local_resp = local.into_response_with_tools(&pool, Some(&user)).await;
		let remote_resp = remote.into_response_with_tools(&pool, Some(&user)).await;
		assert_eq!(local_resp.connection_config["headers"]["Authorization"], "Bearer secret");
		assert_eq!(remote_resp.connection_config["headers"]["Authorization"], "***");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn stdio_servers_are_refused_on_create_and_connect(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		let stdio_config = serde_json::json!({ "command": "echo", "args": ["hi"], "env": {} });
		let request = crate::types::tools::CreateMcpServerRequest {
			name: "stdio_sys".to_string(),
			transport: "stdio".to_string(),
			connection_config: stdio_config.clone(),
			is_enabled: true,
		};
		assert!(crate::types::tools::McpScope::System.create(&pool, &request).await.is_err());

		let legacy = McpServer::create(&pool, None, "legacy_stdio", "stdio", &stdio_config, true).await?;
		assert!(legacy.connect_with(None).await.is_err());
		Ok(())
	}

	#[tokio::test]
	async fn pending_client_tool_results_are_user_scoped() {
		let pending = ClientToolPending::new();
		let owner = Uuid::new_v4();
		let other = Uuid::new_v4();
		let mut call = pending.register("call-1".to_string(), owner).await;

		assert!(!pending.resolve("call-1", other, serde_json::json!({"value": "bad"})).await);
		assert!(pending.resolve("call-1", owner, serde_json::json!({"value": "ok"})).await);

		let result = call.wait(std::time::Duration::from_secs(1)).await.unwrap();
		assert_eq!(result["value"], "ok");
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn mcp_scope_list_batches_tool_names_per_server_and_owner(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		use crate::types::tools::McpScope;

		crate::utils::encryption::init_for_test([0x42; 32])?;
		let user_a = create_user(&pool, "mcp_batch_a").await;
		let user_b = create_user(&pool, "mcp_batch_b").await;

		assert!(Tool::names_for_mcp_servers(&pool, &[], Some(&user_a)).await?.is_empty());
		assert!(McpScope::User(user_a).list(&pool).await?.is_empty());

		let s1 = McpServer::create(&pool, Some(&user_a), "srv_one", "http", &http_config_with_secret("https://one.example/mcp"), true).await?;
		let s2 = McpServer::create(&pool, Some(&user_a), "srv_two", "http", &http_config("https://two.example/mcp"), true).await?;
		let s_other = McpServer::create(&pool, Some(&user_b), "srv_other", "http", &http_config("https://other.example/mcp"), true).await?;

		let tool = |name: &str| crate::utils::tools::mcp::McpToolInfo {
			name: name.to_string(),
			description: None,
			input_schema: serde_json::json!({"type": "object"}),
		};
		s1.sync_tools(&pool, Some(&user_a), &[tool("zeta"), tool("alpha")]).await?;
		s_other.sync_tools(&pool, Some(&user_b), &[tool("foreign")]).await?;

		let listed = McpScope::User(user_a).list(&pool).await?;
		assert_eq!(listed.len(), 2);
		let by_id: std::collections::HashMap<Uuid, McpServerResponse> = listed.into_iter().map(|r| (r.id, r)).collect();
		assert_eq!(by_id[&s1.id].discovered_tools, vec!["alpha".to_string(), "zeta".to_string()]);
		assert_eq!(by_id[&s1.id].connection_config["headers"]["Authorization"], "***");
		assert!(by_id[&s2.id].discovered_tools.is_empty());
		Ok(())
	}
}
