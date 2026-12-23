#[cfg(test)]
mod helpers {
	use crate::types::tools::{McpConnection, checked_label, safe_return_to, with_account_argument};
	use crate::utils::tools::mcp_oauth::{account_from_id_token, canonical_resource, resource_metadata_url, well_known_urls};
	use base64::Engine;
	use base64::engine::general_purpose::URL_SAFE_NO_PAD;
	use serde_json::json;
	use uuid::Uuid;

	#[test]
	fn reads_resource_metadata_from_www_authenticate() {
		assert_eq!(
			resource_metadata_url(r#"Bearer realm="mcp", resource_metadata="https://a.test/.well-known/oauth-protected-resource""#).as_deref(),
			Some("https://a.test/.well-known/oauth-protected-resource")
		);
		assert_eq!(resource_metadata_url("Bearer resource_metadata=https://a.test/m, scope=x").as_deref(), Some("https://a.test/m"));
		assert_eq!(resource_metadata_url("Bearer realm=\"mcp\""), None);
	}

	#[test]
	fn well_known_urls_insert_the_path_first() {
		assert_eq!(well_known_urls("https://a.test", "openid-configuration"), vec!["https://a.test/.well-known/openid-configuration"]);
		assert_eq!(
			well_known_urls("https://a.test/tenant/v2/", "oauth-authorization-server"),
			vec![
				"https://a.test/.well-known/oauth-authorization-server/tenant/v2",
				"https://a.test/tenant/v2/.well-known/oauth-authorization-server",
				"https://a.test/.well-known/oauth-authorization-server",
			]
		);
		assert!(well_known_urls("not a url", "x").is_empty());
	}

	#[test]
	fn canonical_resource_drops_query_fragment_and_trailing_slash() {
		assert_eq!(canonical_resource("https://A.test/mcp/?x=1#f"), "https://a.test/mcp");
	}

	#[test]
	fn account_argument_is_required_and_keeps_the_tool_schema() {
		let labels = vec!["Work".to_string(), "Private".to_string()];
		let schema = with_account_argument(&json!({"type": "object", "properties": {"q": {"type": "string"}}, "required": ["q"]}), &labels);
		assert_eq!(schema["properties"]["q"]["type"], "string");
		assert_eq!(schema["properties"]["account"]["enum"], json!(["Work", "Private"]));
		assert_eq!(schema["required"], json!(["q", "account"]));

		let native = json!({"properties": {"account": {"type": "integer"}, "_account": {}}, "required": ["account"]});
		let routed = with_account_argument(&native, &labels);
		assert_eq!(routed["properties"]["account"], native["properties"]["account"]);
		assert_eq!(routed["properties"]["__account"]["enum"], json!(labels));
		assert_eq!(routed["required"], json!(["account", "__account"]));

		let bare = with_account_argument(&json!(null), &labels);
		assert_eq!(bare["type"], "object");
		assert_eq!(bare["required"], json!(["account"]));
	}

	#[test]
	fn return_to_stays_on_this_site() {
		assert_eq!(safe_return_to(Some("/settings/tools?tab=mcp")), "/settings/tools?tab=mcp");
		for bad in ["//evil.test", "https://evil.test", "/\\evil.test", "settings", "/a\nb"] {
			assert_eq!(safe_return_to(Some(bad)), "/", "{bad}");
		}
		assert_eq!(safe_return_to(None), "/");
	}

	#[test]
	fn labels_are_trimmed_and_bounded() {
		assert_eq!(checked_label("  Work ").ok(), Some("Work"));
		assert!(checked_label("   ").is_err());
		assert!(checked_label(&"x".repeat(51)).is_err());
		assert!(checked_label("a\tb").is_err());
	}

	#[test]
	fn account_comes_from_id_token_claims() {
		let token = |claims: serde_json::Value| format!("h.{}.s", URL_SAFE_NO_PAD.encode(claims.to_string()));
		assert_eq!(account_from_id_token(&token(json!({"sub": "1", "email": "a@b.test"}))).as_deref(), Some("a@b.test"));
		assert_eq!(account_from_id_token(&token(json!({"sub": "42"}))).as_deref(), Some("42"));
		assert_eq!(account_from_id_token("garbage"), None);
	}

	fn connection(label: &str) -> McpConnection {
		McpConnection {
			id: Uuid::new_v4(),
			label: label.to_string(),
			access_token: String::new(),
			refresh_token: None,
			expires_at: None,
			token_endpoint: String::new(),
			resource: String::new(),
		}
	}

	#[test]
	fn pick_needs_an_account_only_with_several_connections() {
		assert!(McpConnection::pick(&[], "Jira", None).unwrap_err().contains("Jira"));
		let one = [connection("Work")];
		assert_eq!(McpConnection::pick(&one, "Jira", None).map(|c| c.label.as_str()), Ok("Work"));
		let two = [connection("Work"), connection("Private")];
		assert_eq!(McpConnection::pick(&two, "Jira", Some("private")).map(|c| c.label.as_str()), Ok("Private"));
		let missing = McpConnection::pick(&two, "Jira", None).unwrap_err();
		assert!(missing.contains("Work") && missing.contains("Private"));
	}
}

#[cfg(test)]
mod flow {
	use crate::tests::support::insert_user;
	use crate::types::Chat;
	use crate::types::tools::{McpAuthError, McpConnection, McpServer, PendingSignIn};
	use axum::extract::State;
	use axum::http::{HeaderMap, StatusCode};
	use axum::response::{IntoResponse, Response};
	use axum::routing::{get, post};
	use axum::{Json, Router};
	use base64::Engine;
	use base64::engine::general_purpose::URL_SAFE_NO_PAD;
	use serde_json::{Value, json};
	use sha2::{Digest, Sha256};
	use sqlx::PgPool;
	use std::collections::HashMap;
	use std::sync::Arc;
	use std::sync::atomic::{AtomicUsize, Ordering};

	#[derive(Default)]
	struct Stub {
		base: String,
		refreshes: AtomicUsize,
		revoke: std::sync::atomic::AtomicBool,
		registrations: AtomicUsize,
		pause_registration: std::sync::atomic::AtomicBool,
		registering: tokio::sync::Notify,
		resume: tokio::sync::Notify,
		sessions: AtomicUsize,
		waiting: tokio::sync::Notify,
		closed: tokio::sync::Notify,
		challenge: arc_swap::ArcSwapOption<String>,
	}

	fn form(body: &str) -> HashMap<String, String> {
		reqwest::Url::parse(&format!("http://x/?{body}")).map(|url| url.query_pairs().into_owned().collect()).unwrap_or_default()
	}

	async fn mcp(State(stub): State<Arc<Stub>>, headers: HeaderMap, Json(request): Json<Value>) -> Response {
		let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default();
		if !matches!(auth, "Bearer at-1" | "Bearer at-2") {
			let challenge = format!(r#"Bearer resource_metadata="{}/.well-known/oauth-protected-resource/mcp""#, stub.base);
			return (StatusCode::UNAUTHORIZED, [("www-authenticate", challenge)]).into_response();
		}
		let result = match request["method"].as_str() {
			Some("tools/list") => json!({"tools": [{"name": "whoami", "description": "Who", "inputSchema": {"type": "object"}}]}),
			Some("tools/call") if request["params"]["name"] == "wait" => {
				stub.waiting.notify_one();
				stub.resume.notified().await;
				json!({"content": [{"type": "text", "text": "finished"}]})
			}
			Some("tools/call") if request["params"]["name"] == "fail" => json!({"isError": true, "content": []}),
			Some("tools/call") => json!({"content": [{"type": "text", "text": auth}]}),
			Some("initialize") => json!({"protocolVersion": "2025-06-18", "capabilities": {}}),
			_ => return StatusCode::ACCEPTED.into_response(),
		};
		let mut response = Json(json!({"jsonrpc": "2.0", "id": request["id"], "result": result})).into_response();
		if request["method"] == "initialize" {
			let session = if stub.sessions.fetch_add(1, Ordering::Relaxed) == 0 { "first" } else { "next" };
			response.headers_mut().insert("mcp-session-id", axum::http::HeaderValue::from_static(session));
		}
		response
	}

	async fn token(State(stub): State<Arc<Stub>>, body: String) -> Response {
		let form = form(&body);
		let tokens = match form.get("grant_type").map(String::as_str) {
			Some("authorization_code") => {
				let verifier = form.get("code_verifier").cloned().unwrap_or_default();
				let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
				let expected = stub.challenge.load_full().map(|c| c.to_string()).unwrap_or_default();
				if form.get("code").map(String::as_str) != Some("good") || challenge != expected || form.get("client_id").map(String::as_str) != Some("client-1") {
					return StatusCode::BAD_REQUEST.into_response();
				}
				let id_token = format!("h.{}.s", URL_SAFE_NO_PAD.encode(json!({"email": "ada@example.test"}).to_string()));
				json!({"access_token": "at-1", "refresh_token": "rt-1", "expires_in": 3600, "id_token": id_token, "token_type": "Bearer"})
			}
			Some("refresh_token") if form.get("refresh_token").map(String::as_str) == Some("rt-1") => {
				if stub.revoke.load(Ordering::Relaxed) {
					return (StatusCode::BAD_REQUEST, Json(json!({"error": "invalid_grant"}))).into_response();
				}
				stub.refreshes.fetch_add(1, Ordering::Relaxed);
				json!({"access_token": "at-2", "expires_in": 3600, "token_type": "Bearer"})
			}
			_ => return StatusCode::BAD_REQUEST.into_response(),
		};
		Json(tokens).into_response()
	}

	async fn start_stub() -> Arc<Stub> {
		let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
		let base = format!("http://{}", listener.local_addr().unwrap());
		let stub = Arc::new(Stub { base: base.clone(), ..Stub::default() });
		let resource = json!({"resource": format!("{base}/mcp"), "authorization_servers": [base], "scopes_supported": ["read"]});
		let metadata = json!({
			"issuer": base,
			"authorization_endpoint": format!("{base}/authorize"),
			"token_endpoint": format!("{base}/token"),
			"registration_endpoint": format!("{base}/register"),
		});
		let app = Router::new()
			.route("/mcp", post(mcp).delete(|State(stub): State<Arc<Stub>>, headers: HeaderMap| async move {
				if headers.get("mcp-session-id").is_some_and(|id| id == "first") && headers.get("authorization").is_some_and(|auth| auth == "Bearer at-1") {
					stub.closed.notify_one();
				}
				StatusCode::NO_CONTENT
			}))
			.route("/.well-known/oauth-protected-resource/mcp", get(move || async move { Json(resource) }))
			.route("/.well-known/oauth-authorization-server", get(move || async move { Json(metadata) }))
			.route(
				"/register",
				post(|State(stub): State<Arc<Stub>>| async move {
					stub.registrations.fetch_add(1, Ordering::Relaxed);
					if stub.pause_registration.load(Ordering::Relaxed) {
						stub.registering.notify_one();
						stub.resume.notified().await;
					}
					Json(json!({"client_id": "client-1"}))
				}),
			)
			.route("/token", post(token))
			.with_state(Arc::clone(&stub));
		tokio::spawn(async move { axum::serve(listener, app).await });
		stub
	}

	fn query(url: &str) -> HashMap<String, String> {
		reqwest::Url::parse(url).map(|url| url.query_pairs().into_owned().collect()).unwrap_or_default()
	}

	async fn sign_in(pool: &PgPool, stub: &Stub, server: &McpServer, user: &uuid::Uuid, label: &str) -> Result<McpConnection, Box<dyn std::error::Error>> {
		let url = server.start_sign_in(pool, user, label, Some("/settings/tools")).await?;
		let params = query(&url);
		assert!(url.starts_with(&format!("{}/authorize?", stub.base)));
		assert_eq!(params["resource"], format!("{}/mcp", stub.base));
		assert_eq!(params["scope"], "read");
		assert_eq!(params["code_challenge_method"], "S256");
		assert_eq!(params["redirect_uri"], "https://oxide.test/api/v1/mcp/oauth/callback");
		stub.challenge.store(Some(Arc::new(params["code_challenge"].clone())));
		let pending = PendingSignIn::take(pool, user, &params["state"]).await?;
		assert_eq!(pending.return_to, "/settings/tools");
		Ok(pending.complete(pool, "good").await?)
	}

	#[sqlx::test]
	async fn failed_call_retires_only_its_client_after_the_last_caller(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		use std::time::Duration;
		use tokio::time::timeout;

		let stub = start_stub().await;
		let config = json!({"url": format!("{}/mcp", stub.base), "headers": {}, "oauth": {}});
		let server = McpServer::create(&pool, None, "Stub", "http", &config, true).await?;
		let clients = crate::utils::tools::McpConnectionPool::new();
		let key = uuid::Uuid::new_v4();
		let auth = (key, Some("at-1"));
		let waiting = server.call_pooled_tool(&clients, auth, "wait", json!({}));
		let fail = async {
			stub.waiting.notified().await;
			let old = server.get_client(&clients, key, auth.1).await.unwrap();
			assert!(matches!(server.call_pooled_tool(&clients, auth, "fail", json!({})).await, Err(crate::utils::tools::ToolError::ExecutionFailed(_))));
			let next = server.get_client(&clients, key, auth.1).await.unwrap();
			assert!(!Arc::ptr_eq(&old, &next));
			clients.evict_failed(&key, &old);
			assert!(Arc::ptr_eq(&next, &server.get_client(&clients, key, auth.1).await.unwrap()));
			drop(old);
			assert!(timeout(Duration::from_millis(50), stub.closed.notified()).await.is_err());
			stub.resume.notify_one();
		};
		let (result, ()) = timeout(Duration::from_secs(5), async { tokio::join!(waiting, fail) }).await?;
		assert_eq!(result?["result"], "finished");
		timeout(Duration::from_secs(3), stub.closed.notified()).await?;
		Ok(())
	}

	#[sqlx::test]
	async fn signs_in_lists_refreshes_and_discovers(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		// shortcut: BASE_URL is process-wide; every test that reads it only distinguishes http from https
		#[allow(unsafe_code)]
		unsafe {
			std::env::set_var("BASE_URL", "https://oxide.test");
		}
		let stub = start_stub().await;
		let user = insert_user(&pool, "mcp_oauth_user").await?;
		let other = insert_user(&pool, "mcp_oauth_other").await?;
		let config = json!({"url": format!("{}/mcp", stub.base), "headers": {}, "oauth": {}});
		let server = McpServer::create(&pool, None, "Stub", "http", &config, true).await?;

		assert!(matches!(server.discover(None).await, Err(crate::utils::tools::ToolError::McpUnauthorized)));
		assert!(matches!(server.discovery_bearer(&pool, &user).await, Err(McpAuthError::NotConnected)));

		let work = sign_in(&pool, &stub, &server, &user, "Work").await?;
		let private = sign_in(&pool, &stub, &server, &user, "Private").await?;
		assert_eq!(stub.registrations.load(Ordering::Relaxed), 1, "the registered client is reused");
		assert_ne!(work.id, private.id);

		let listed = McpConnection::list_for_user(&pool, &user).await?;
		assert_eq!(listed.len(), 2);
		assert!(listed.iter().all(|c| c.account.as_deref() == Some("ada@example.test") && c.can_refresh));
		assert!(McpConnection::list_for_user(&pool, &other).await?.is_empty());
		let labels = McpConnection::labels_by_server(&pool, &user, &[server.id], None).await?;
		assert_eq!(labels[&server.id], vec!["Work".to_string(), "Private".to_string()]);

		assert_eq!(work.bearer(&pool, &server, false).await?, "at-1");
		let clients = crate::utils::tools::McpConnectionPool::new();
		let first = server.get_client(&clients, work.id, Some("at-1")).await?;
		assert!(Arc::ptr_eq(&first, &server.get_client(&clients, work.id, Some("at-1")).await?));
		let single = sqlx::postgres::PgPoolOptions::new()
			.max_connections(1)
			.connect_with(pool.connect_options().as_ref().clone())
			.await?;
		let next = work.bearer(&single, &server, true).await?;
		assert_eq!(next, "at-2");
		let refreshed = server.get_client(&clients, work.id, Some(&next)).await?;
		assert!(tokio::time::timeout(std::time::Duration::from_millis(50), stub.closed.notified()).await.is_err());
		drop(first);
		tokio::time::timeout(std::time::Duration::from_secs(3), stub.closed.notified()).await?;
		assert_eq!(refreshed.call_tool("whoami", json!({})).await?["result"], "Bearer at-2");
		assert_eq!(work.bearer(&pool, &server, true).await?, "at-2", "a stale snapshot takes the token another call refreshed");
		assert_eq!(stub.refreshes.load(Ordering::Relaxed), 1);

		let chat: uuid::Uuid = sqlx::query_scalar("INSERT INTO chats (user_id) VALUES ($1) RETURNING id").bind(user).fetch_one(&pool).await?;
		McpConnection::exclude_for_chat(&pool, &user, &chat, Some(&[private.id, uuid::Uuid::new_v4()])).await?;
		assert_eq!(Chat::find_by_id_and_user(&pool, &chat, &user).await?.ok_or("missing chat")?.excluded_mcp_connections, vec![private.id], "unknown IDs are dropped");
		let usable = McpConnection::for_server(&pool, &server.id, &user, Some(&chat)).await?;
		assert_eq!(usable.iter().map(|c| c.label.as_str()).collect::<Vec<_>>(), ["Work"]);
		assert!(McpConnection::labels_by_server(&pool, &user, &[server.id], Some(&chat)).await?.is_empty(), "one usable account needs no account argument");
		McpConnection::exclude_for_chat(&pool, &other, &chat, Some(&[])).await?;
		assert_eq!(Chat::find_by_id_and_user(&pool, &chat, &user).await?.ok_or("missing chat")?.excluded_mcp_connections, vec![private.id], "only the owner changes a chat");

		let bearer = server.discovery_bearer(&pool, &user).await?;
		let tools = server.discover(bearer.as_deref()).await?;
		assert_eq!(tools.len(), 1);

		assert!(matches!(McpConnection::rename(&pool, &private.id, &other, "Home").await, Err(McpAuthError::NotFound)));
		assert!(matches!(McpConnection::rename(&pool, &private.id, &user, "Work").await, Err(McpAuthError::LabelTaken)));
		assert!(matches!(McpConnection::rename(&pool, &private.id, &user, " ").await, Err(McpAuthError::InvalidLabel)));
		McpConnection::rename(&pool, &private.id, &user, " Home ").await?;
		assert_eq!(Chat::find_by_id_and_user(&pool, &chat, &user).await?.ok_or("missing chat")?.excluded_mcp_connections, vec![private.id]);
		let listed = McpConnection::list_for_user(&pool, &user).await?;
		assert!(listed.iter().any(|c| c.id == private.id && c.label == "Home" && !c.needs_reconnect));
		stub.revoke.store(true, Ordering::Relaxed);
		assert!(matches!(private.bearer(&pool, &server, true).await, Err(McpAuthError::Expired)));
		let listed = McpConnection::list_for_user(&pool, &user).await?;
		assert!(listed.iter().any(|c| c.id == private.id && c.needs_reconnect));
		assert_eq!(sign_in(&pool, &stub, &server, &user, "Home").await?.id, private.id);
		work.mark_rejected(&pool, "at-1").await?;
		assert!(McpConnection::list_for_user(&pool, &user).await?.iter().all(|c| !c.needs_reconnect));
		work.mark_rejected(&pool, "at-2").await?;
		assert!(McpConnection::list_for_user(&pool, &user).await?.iter().any(|c| c.id == work.id && c.needs_reconnect));
		sqlx::query("UPDATE mcp_connections SET refresh_token = NULL, expires_at = NOW() WHERE id = $1").bind(private.id).execute(&pool).await?;
		assert!(McpConnection::list_for_user(&pool, &user).await?.iter().all(|c| c.needs_reconnect));

		sqlx::query("UPDATE mcp_servers SET connection_config = connection_config - 'oauth' WHERE id = $1").bind(server.id).execute(&pool).await?;
		assert!(McpConnection::labels_by_server(&pool, &user, &[server.id], None).await?.is_empty());
		assert!(!McpConnection::delete(&pool, &private.id, &other).await?);
		assert!(McpConnection::delete(&pool, &private.id, &user).await?);
		assert!(McpConnection::labels_by_server(&pool, &user, &[server.id], None).await?.is_empty());
		Ok(())
	}

	#[sqlx::test]
	async fn a_sign_in_is_finished_once_and_only_by_its_user(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		#[allow(unsafe_code)]
		unsafe {
			std::env::set_var("BASE_URL", "https://oxide.test");
		}
		let stub = start_stub().await;
		let user = insert_user(&pool, "mcp_oauth_once").await?;
		let other = insert_user(&pool, "mcp_oauth_thief").await?;
		let config = json!({"url": format!("{}/mcp", stub.base), "headers": {}, "oauth": {}});
		let server = McpServer::create(&pool, None, "Stub", "http", &config, true).await?;

		let single = sqlx::postgres::PgPoolOptions::new()
			.max_connections(1)
			.connect_with(pool.connect_options().as_ref().clone())
			.await?;
		stub.pause_registration.store(true, Ordering::Relaxed);
		let check_pool = async {
			tokio::time::timeout(std::time::Duration::from_secs(3), stub.registering.notified()).await.unwrap();
			let probe = tokio::time::timeout(std::time::Duration::from_secs(2), sqlx::query("SELECT 1").execute(&single)).await;
			stub.resume.notify_one();
			probe.expect("registration must release the database connection").unwrap();
		};
		let (first, second, ()) = tokio::join!(server.start_sign_in(&single, &user, "Work", None), server.start_sign_in(&single, &other, "Work", None), check_pool);
		let first = first?;
		second?;
		assert_eq!(stub.registrations.load(Ordering::Relaxed), 1);
		let state = query(&first)["state"].clone();
		assert!(matches!(PendingSignIn::take(&pool, &other, &state).await, Err(McpAuthError::StateMismatch)));
		let pending = PendingSignIn::take(&pool, &user, &state).await?;
		assert_eq!(pending.return_to, "/");
		assert!(matches!(PendingSignIn::take(&pool, &user, &state).await, Err(McpAuthError::StateMismatch)));
		assert!(matches!(pending.complete(&pool, "bad").await, Err(McpAuthError::Rejected)));
		Ok(())
	}

	#[sqlx::test]
	async fn tokens_never_follow_the_server_to_another_host(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		#[allow(unsafe_code)]
		unsafe {
			std::env::set_var("BASE_URL", "https://oxide.test");
		}
		let stub = start_stub().await;
		let user = insert_user(&pool, "mcp_oauth_moved").await?;
		let config = json!({"url": format!("{}/mcp", stub.base), "headers": {}, "oauth": {}});
		let server = McpServer::create(&pool, None, "Stub", "http", &config, true).await?;
		let connection = sign_in(&pool, &stub, &server, &user, "Work").await?;

		let moved_config = json!({"url": "https://elsewhere.test/mcp", "headers": {}, "oauth": {}});
		let moved = McpServer::update_scoped(&pool, &server.id, None, None, None, Some(&moved_config), None).await?.ok_or("server missing")?;
		assert!(matches!(connection.bearer(&pool, &moved, false).await, Err(McpAuthError::NotConnected)));
		let client: Option<Value> = sqlx::query_scalar("SELECT oauth_client FROM mcp_servers WHERE id = $1").bind(server.id).fetch_one(&pool).await?;
		assert!(client.is_none(), "the registered client is dropped with the old host");
		Ok(())
	}

	#[sqlx::test]
	async fn servers_without_oauth_refuse_sign_in(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		let user = insert_user(&pool, "mcp_oauth_plain").await?;
		let server = McpServer::create(&pool, None, "Plain", "http", &json!({"url": "https://plain.test/mcp", "headers": {}}), true).await?;
		assert!(matches!(server.start_sign_in(&pool, &user, "Work", None).await, Err(McpAuthError::NotOAuth)));
		assert_eq!(server.discovery_bearer(&pool, &user).await?, None);
		Ok(())
	}
}
