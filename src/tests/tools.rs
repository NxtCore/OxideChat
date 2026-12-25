#[cfg(test)]
mod tests {
	use std::collections::HashMap;
	use std::sync::Arc;
	use std::sync::atomic::{AtomicUsize, Ordering};

	use serde_json::{Value, json};
	use tokio::io::{AsyncReadExt, AsyncWriteExt};
	use tokio::net::{TcpListener, TcpStream};

	use crate::utils::tools::http::{HttpConfig, HttpExecutor};
	use crate::utils::tools::{ToolContext, ToolError, ToolExecutor};

	fn http_config(url: &str, body_template: Option<&str>, headers: &[(&str, &str)]) -> HttpConfig {
		HttpConfig {
			url: url.to_string(),
			method: "POST".to_string(),
			headers: headers.iter().map(|(k, v)| ((*k).to_string(), (*v).to_string())).collect::<HashMap<_, _>>(),
			body_template: body_template.map(str::to_string),
		}
	}

	fn ctx() -> ToolContext {
		ToolContext::default()
	}

	fn http_response(status: &str, body: &str, extra_headers: &str) -> String {
		format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\n{extra_headers}\r\n{body}", body.len())
	}

	fn ok_response() -> String {
		http_response("200 OK", "{\"ok\":true}", "Content-Type: application/json\r\n")
	}

	fn find_subsequence(haystack: &[u8], needle: &[u8]) -> Option<usize> {
		haystack.windows(needle.len()).position(|window| window == needle)
	}

	async fn read_request(socket: &mut TcpStream) -> String {
		let mut buf = Vec::new();
		let mut chunk = [0u8; 4096];
		loop {
			let n = socket.read(&mut chunk).await.unwrap();
			if n == 0 {
				break;
			}
			buf.extend_from_slice(&chunk[..n]);
			if let Some(head_end) = find_subsequence(&buf, b"\r\n\r\n") {
				let head = String::from_utf8_lossy(&buf[..head_end]).to_lowercase();
				let content_length = head
					.lines()
					.find_map(|line| line.strip_prefix("content-length:").and_then(|value| value.trim().parse::<usize>().ok()))
					.unwrap_or(0);
				if buf.len() >= head_end + 4 + content_length {
					break;
				}
			}
		}
		String::from_utf8_lossy(&buf).into_owned()
	}

	fn request_body(raw_request: &str) -> &str {
		raw_request.split("\r\n\r\n").nth(1).unwrap_or("")
	}

	struct TestServer {
		base_url: String,
		hits: Arc<AtomicUsize>,
		request: tokio::task::JoinHandle<String>,
	}

	async fn spawn_server(response: String) -> TestServer {
		let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
		let addr = listener.local_addr().unwrap();
		let hits = Arc::new(AtomicUsize::new(0));
		let task_hits = Arc::clone(&hits);
		let request = tokio::spawn(async move {
			let (mut socket, _) = listener.accept().await.unwrap();
			task_hits.fetch_add(1, Ordering::SeqCst);
			let raw = read_request(&mut socket).await;
			socket.write_all(response.as_bytes()).await.unwrap();
			raw
		});
		TestServer {
			base_url: format!("http://{addr}"),
			hits,
			request,
		}
	}

	#[tokio::test]
	async fn json_body_placeholder_is_substituted_as_typed_escaped_value() {
		let server = spawn_server(ok_response()).await;
		let config = http_config(&format!("{}/hook", server.base_url), Some(r#"{"q": "{{input.q}}"}"#), &[]);
		let executor = HttpExecutor::new("t".to_string(), config).unwrap().with_allow_private(true);

		let result = executor.execute(json!({ "q": "x\", \"evil\": true" }), &ctx()).await.unwrap();
		assert_eq!(result, json!({ "ok": true }));

		let raw = server.request.await.unwrap();
		let parsed: Value = serde_json::from_str(request_body(&raw)).unwrap();
		assert_eq!(parsed["q"], "x\", \"evil\": true");
		assert!(parsed.get("evil").is_none());
	}

	#[tokio::test]
	async fn json_body_keeps_non_string_types_and_escapes_embedded_placeholders() {
		let server = spawn_server(ok_response()).await;
		let config = http_config(
			&format!("{}/hook", server.base_url),
			Some(r#"{"n": "{{input.n}}", "s": "pre {{input.s}} post"}"#),
			&[],
		);
		let executor = HttpExecutor::new("t".to_string(), config).unwrap().with_allow_private(true);

		executor.execute(json!({ "n": 42, "s": "va\"l" }), &ctx()).await.unwrap();

		let raw = server.request.await.unwrap();
		let parsed: Value = serde_json::from_str(request_body(&raw)).unwrap();
		assert_eq!(parsed["n"], 42);
		assert_eq!(parsed["s"], "pre va\"l post");
	}

	#[tokio::test]
	async fn non_json_body_template_uses_raw_substitution() {
		let server = spawn_server(ok_response()).await;
		let config = http_config(&format!("{}/hook", server.base_url), Some("q={{input.q}}"), &[]);
		let executor = HttpExecutor::new("t".to_string(), config).unwrap().with_allow_private(true);

		executor.execute(json!({ "q": "x\", \"evil\": true" }), &ctx()).await.unwrap();

		let raw = server.request.await.unwrap();
		assert_eq!(request_body(&raw), "q=x\", \"evil\": true");
	}

	#[tokio::test]
	async fn url_host_switch_via_input_placeholder_is_rejected() {
		for malicious in ["//evil.com", "@evil.com", "https://evil.com/hook", "file:///etc/passwd"] {
			let executor = HttpExecutor::new("t".to_string(), http_config("{{input.x}}", None, &[])).unwrap();
			let result = executor.execute(json!({ "x": malicious }), &ctx()).await;
			assert!(matches!(result, Err(ToolError::InvalidInput(_))), "input {malicious:?} must be rejected");
		}

		let executor = HttpExecutor::new("t".to_string(), http_config("https://{{input.x}}/hook", None, &[])).unwrap();
		let result = executor.execute(json!({ "x": "evil.com" }), &ctx()).await;
		assert!(matches!(result, Err(ToolError::InvalidInput(_))));

		let executor = HttpExecutor::new("t".to_string(), http_config("https://api.example.com{{input.x}}", None, &[])).unwrap();
		let result = executor.execute(json!({ "x": "@evil.com" }), &ctx()).await;
		assert!(matches!(result, Err(ToolError::InvalidInput(_))));
	}

	#[tokio::test]
	async fn same_host_path_and_query_substitution_is_allowed() {
		let server = spawn_server(ok_response()).await;
		let url = format!("{}/{{{{input.path}}}}?q={{{{input.q}}}}", server.base_url);
		let executor = HttpExecutor::new("t".to_string(), http_config(&url, None, &[])).unwrap().with_allow_private(true);

		let result = executor.execute(json!({ "path": "hook", "q": "a b" }), &ctx()).await.unwrap();
		assert_eq!(result, json!({ "ok": true }));

		let raw = server.request.await.unwrap();
		assert!(raw.contains("POST /hook?q=a%20b "), "unexpected request line in: {raw}");
	}

	#[tokio::test]
	async fn url_input_cannot_leave_its_path_segment_or_add_a_query() {
		let server = spawn_server(ok_response()).await;
		let url = format!("{}/items/{{{{input.id}}}}", server.base_url);
		let executor = HttpExecutor::new("t".to_string(), http_config(&url, None, &[])).unwrap().with_allow_private(true);

		executor.execute(json!({ "id": "../../admin/users?all=1#" }), &ctx()).await.unwrap();
		let raw = server.request.await.unwrap();
		assert!(raw.contains("POST /items/..%2F..%2Fadmin%2Fusers%3Fall%3D1%23 "), "unexpected request line in: {raw}");

		for dots in ["..", ".", "%2e%2e"] {
			let server = spawn_server(ok_response()).await;
			let url = format!("{}/items/{{{{input.id}}}}/details", server.base_url);
			let executor = HttpExecutor::new("t".to_string(), http_config(&url, None, &[])).unwrap().with_allow_private(true);
			let result = executor.execute(json!({ "id": dots }), &ctx()).await;
			if dots.starts_with('%') {
				result.unwrap();
				let raw = server.request.await.unwrap();
				assert!(raw.contains("POST /items/%252e%252e/details "), "unexpected request line in: {raw}");
			} else {
				assert!(matches!(result, Err(ToolError::InvalidInput(_))), "input {dots:?} must be rejected");
				assert_eq!(server.hits.load(Ordering::SeqCst), 0, "request must not be sent");
			}
		}
	}

	#[test]
	fn function_entrypoints_stay_on_the_tool_host() {
		use crate::utils::tools::http::function_url;

		assert_eq!(function_url("https://api.example.com/v1/", None).unwrap(), "https://api.example.com/v1/");
		assert_eq!(function_url("https://api.example.com/v1/", Some("/search")).unwrap(), "https://api.example.com/v1/search");
		assert_eq!(function_url("https://api.example.com/v1", Some("?action=list")).unwrap(), "https://api.example.com/v1?action=list");
		assert_eq!(function_url("https://api.example.com/v1", Some("https://api.example.com/v2/search")).unwrap(), "https://api.example.com/v2/search");
		assert_eq!(function_url("https://{{settings.host}}.example.com/v1", None).unwrap(), "https://{{settings.host}}.example.com/v1");
		assert_eq!(function_url("https://{{settings.host}}.example.com/v1", Some("/search")).unwrap(), "https://{{settings.host}}.example.com/v1/search");
		assert!(function_url("https://{{settings.host}}.example.com/v1", Some("https://evil.example.com/")).is_err());
		for foreign in [
			"https://evil.example/collect",
			"HTTPS://evil.example/collect",
			"http://api.example.com/v1",
			"https://api.example.com:8443/v1",
			"https://api.example.com.evil.example/",
			"@evil.example/collect",
			".evil.example/collect",
			":8443/collect",
			"//evil.example/collect",
			"https://user:pass@api.example.com/v1",
		] {
			assert!(matches!(function_url("https://api.example.com/v1", Some(foreign)), Err(ToolError::InvalidInput(_))), "{foreign} must be refused");
		}
	}

	#[test]
	fn exa_region_picks_the_endpoint() {
		use crate::utils::tools::builtin::websearch::exa_base_url;

		assert_eq!(exa_base_url(Some("eu")), "https://api.eu.exa.ai");
		for region in [None, Some("global"), Some("EU"), Some("us")] {
			assert_eq!(exa_base_url(region), "https://api.exa.ai", "{region:?} must use the global endpoint");
		}
	}

	#[test]
	fn a_config_that_moves_host_must_not_keep_stored_secrets() {
		use crate::utils::encryption::config_redirects_secrets;

		let existing = json!({"url": "https://api.example.com/mcp", "headers": {"Authorization": "Bearer stored"}});
		let moved_masked = json!({"url": "https://evil.example/mcp", "headers": {"Authorization": "***"}});
		let moved_retyped = json!({"url": "https://evil.example/mcp", "headers": {"Authorization": "Bearer new"}});
		let moved_without_headers = json!({"url": "https://evil.example/mcp"});
		let same_host_masked = json!({"url": "https://api.example.com/other", "headers": {"Authorization": "***"}});

		assert!(config_redirects_secrets(&existing, &moved_masked, &["headers", "env"]));
		assert!(!config_redirects_secrets(&existing, &moved_retyped, &["headers", "env"]));
		assert!(!config_redirects_secrets(&existing, &moved_without_headers, &["headers", "env"]));
		assert!(!config_redirects_secrets(&existing, &same_host_masked, &["headers", "env"]));
	}

	#[sqlx::test]
	async fn host_change_clears_secret_tool_settings(pool: sqlx::PgPool) {
		use crate::types::tools::{CreateToolRequest, Tool, ToolSourceKind, UpdateToolRequest};

		let create = CreateToolRequest {
			name: "secret_settings_http_tool".to_string(),
			display_name: "Secret Settings HTTP Tool".to_string(),
			description: None,
			icon: None,
			source_kind: ToolSourceKind::Http,
			source_config: json!({"url": "https://origin.example.com/v1", "method": "GET", "headers": {}}),
			input_schema: None,
			settings_schema: json!({
				"type": "object",
				"properties": {
					"api_key": { "type": "string", "secret": true }
				}
			}),
			functions: vec![],
			is_enabled: true,
			system_prompt: None,
			can_test: true,
		};
		let (tool, _) = Tool::create_system(&pool, &create).await.unwrap();

		let update_to = |url: &str| UpdateToolRequest {
			name: None,
			display_name: None,
			description: None,
			icon: None,
			source_config: Some(json!({"url": url, "method": "GET", "headers": {}})),
			input_schema: None,
			settings_schema: None,
			functions: None,
			delete_function_ids: None,
			is_enabled: None,
			system_prompt: None,
		};
		let update_moved = update_to("https://other.example.com/v1");
		let insert = "INSERT INTO user_tool_settings (user_id, tool_id, settings) VALUES (NULL, $1, $2)";
		sqlx::query(insert).bind(tool.id).bind(json!({"api_key": "enc:v1:ciphertext", "region": "eu"})).execute(&pool).await.unwrap();
		assert!(!Tool::update_redirects_secrets(&pool, &tool.id, &update_moved).await.unwrap());

		let stored = || sqlx::query_scalar::<_, serde_json::Value>("SELECT settings FROM user_tool_settings WHERE tool_id = $1").bind(tool.id).fetch_one(&pool);
		let update_same_origin = update_to("https://origin.example.com/v2");
		Tool::update_system(&pool, &tool.id, &update_same_origin).await.unwrap().unwrap();
		assert_eq!(stored().await.unwrap(), json!({"api_key": "enc:v1:ciphertext", "region": "eu"}));

		Tool::update_system(&pool, &tool.id, &update_moved).await.unwrap().unwrap();
		assert_eq!(stored().await.unwrap(), json!({"region": "eu"}));
	}

	#[sqlx::test]
	async fn a_builtin_tool_keeps_its_name(pool: sqlx::PgPool) -> crate::tests::support::TestResult {
		use crate::types::tools::{CreateToolRequest, Tool, ToolSourceKind, UpdateToolRequest};

		let create = CreateToolRequest {
			name: "websearch".to_string(),
			display_name: "Web Search".to_string(),
			description: None,
			icon: None,
			source_kind: ToolSourceKind::Builtin,
			source_config: json!({"builtin_id": "websearch"}),
			input_schema: None,
			settings_schema: json!({}),
			functions: vec![],
			is_enabled: true,
			system_prompt: None,
			can_test: true,
		};
		let (tool, _) = Tool::create_system(&pool, &create).await?;
		let rename = UpdateToolRequest {
			name: Some("search_the_web".to_string()),
			display_name: Some("Search".to_string()),
			description: None,
			icon: None,
			source_config: None,
			input_schema: None,
			settings_schema: None,
			functions: None,
			delete_function_ids: None,
			is_enabled: None,
			system_prompt: None,
		};
		let (updated, _) = Tool::update_system(&pool, &tool.id, &rename).await?.ok_or("tool not found")?;
		assert_eq!((updated.name.as_str(), updated.display_name.as_str()), ("websearch", "Search"));
		Ok(())
	}

	#[tokio::test]
	async fn http_executor_blocks_restricted_and_private_targets_by_default() {
		let server = spawn_server(ok_response()).await;
		let executor = HttpExecutor::new("t".to_string(), http_config(&format!("{}/hook", server.base_url), None, &[]))
			.unwrap()
			.with_allow_private(false);
		let result = executor.execute(json!({}), &ctx()).await;
		assert!(matches!(result, Err(ToolError::InvalidInput(_))), "loopback http must be blocked by default");
		assert_eq!(server.hits.load(Ordering::SeqCst), 0, "request must not be sent");

		for blocked in ["https://127.0.0.1/hook", "https://169.254.169.254/latest/meta-data/"] {
			let executor = HttpExecutor::new("t".to_string(), http_config(blocked, None, &[]))
				.unwrap()
				.with_allow_private(false);
			assert!(matches!(executor.execute(json!({}), &ctx()).await, Err(ToolError::InvalidInput(_))), "{blocked} must be blocked");
		}

		// Even when private hosts are allowed, link-local metadata must remain blocked.
		let metadata_executor = HttpExecutor::new("t".to_string(), http_config("http://169.254.169.254/latest/meta-data/", None, &[]))
			.unwrap()
			.with_allow_private(true);
		assert!(matches!(metadata_executor.execute(json!({}), &ctx()).await, Err(ToolError::InvalidInput(_))));
	}

	#[tokio::test]
	async fn oversized_response_bodies_are_refused() {
		use crate::utils::tools::http::MAX_TOOL_RESPONSE_BYTES;

		let body = "x".repeat(MAX_TOOL_RESPONSE_BYTES + 1);
		let server = spawn_server(http_response("200 OK", &body, "Content-Type: text/plain\r\n")).await;
		let executor = HttpExecutor::new("t".to_string(), http_config(&format!("{}/hook", server.base_url), None, &[]))
			.unwrap()
			.with_allow_private(true);
		let result = executor.execute(json!({}), &ctx()).await;
		assert!(matches!(result, Err(ToolError::HttpError(_))), "unexpected result: {:?}", result.map(|_| ()));
	}

	#[tokio::test]
	async fn connection_errors_do_not_reveal_the_tool_url() {
		let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
		let address = listener.local_addr().unwrap();
		drop(listener);
		let config = http_config(&format!("http://{address}/hook?api_key={{{{settings.key}}}}"), None, &[]);
		let executor = HttpExecutor::new("t".to_string(), config).unwrap().with_allow_private(true);
		let ctx = ToolContext {
			settings: json!({ "key": "s3cret-value" }),
			..ToolContext::default()
		};
		let error = executor.execute(json!({}), &ctx).await.unwrap_err().to_string();
		assert!(!error.contains("s3cret-value") && !error.contains("/hook"), "error reveals the URL: {error}");
	}

	#[test]
	fn image_fetches_use_the_shared_address_filter() {
		use crate::utils::outbound::is_allowed_ip;

		for blocked in ["100.64.0.1", "169.254.169.254", "10.0.0.1", "127.0.0.1", "64:ff9b::a00:1", "2002:a00:1::1"] {
			assert!(!is_allowed_ip(blocked.parse().unwrap(), false), "{blocked} must be refused");
		}
		assert!(is_allowed_ip("93.184.216.34".parse().unwrap(), false));
	}

	#[tokio::test]
	async fn redirect_responses_are_not_followed() {
		let target = spawn_server(ok_response()).await;
		let redirect_response = http_response("302 Found", "", &format!("Location: {}/hook\r\n", target.base_url));
		let redirector = spawn_server(redirect_response).await;

		let executor = HttpExecutor::new("t".to_string(), http_config(&format!("{}/hook", redirector.base_url), None, &[]))
			.unwrap()
			.with_allow_private(true);
		let result = executor.execute(json!({}), &ctx()).await;

		let err = result.unwrap_err();
		assert!(err.to_string().contains("302"), "unexpected error: {err}");
		assert!(!err.to_string().contains("ok"));
		assert_eq!(target.hits.load(Ordering::SeqCst), 0, "redirect target must not be contacted");
		redirector.request.await.unwrap();
	}

	#[tokio::test]
	async fn upstream_error_body_is_not_returned_to_caller() {
		let server = spawn_server(http_response("500 Internal Server Error", "SECRET-UPSTREAM-BODY", "")).await;
		let executor = HttpExecutor::new("t".to_string(), http_config(&format!("{}/hook", server.base_url), None, &[]))
			.unwrap()
			.with_allow_private(true);

		let err = executor.execute(json!({}), &ctx()).await.unwrap_err();
		let msg = err.to_string();
		assert!(msg.contains("500"), "unexpected error: {msg}");
		assert!(!msg.contains("SECRET-UPSTREAM-BODY"), "upstream body leaked into error: {msg}");
		server.request.await.unwrap();
	}

	#[tokio::test]
	async fn substituted_header_value_with_control_characters_is_rejected() {
		let server = spawn_server(ok_response()).await;
		let config = http_config(&format!("{}/hook", server.base_url), None, &[("X-API-Key", "{{input.key}}")]);
		let executor = HttpExecutor::new("t".to_string(), config).unwrap().with_allow_private(true);

		let result = executor.execute(json!({ "key": "abc\r\nX-Injected: 1" }), &ctx()).await;
		assert!(matches!(result, Err(ToolError::InvalidInput(_))));
		assert_eq!(server.hits.load(Ordering::SeqCst), 0, "request must not be sent");
	}

	#[tokio::test]
	async fn header_settings_substitution_still_works() {
		let server = spawn_server(ok_response()).await;
		let config = http_config(&format!("{}/hook", server.base_url), None, &[("X-Key", "{{settings.key}}")]);
		let executor = HttpExecutor::new("t".to_string(), config).unwrap().with_allow_private(true);
		let ctx = ToolContext {
			settings: json!({ "key": "s3cret" }),
			..ToolContext::default()
		};

		executor.execute(json!({}), &ctx).await.unwrap();

		let raw = server.request.await.unwrap();
		assert!(raw.to_lowercase().contains("x-key: s3cret"), "missing header in: {raw}");
	}
}

#[cfg(test)]
mod wasm_limits {
	use crate::utils::tools::http::MAX_TOOL_RESPONSE_BYTES;
	use crate::utils::tools::{ToolContext, ToolExecutor, WasmExecutor};
	use serde_json::json;
	use std::time::{Duration, Instant};

	const SPIN_WASM: &[u8] = &[
		0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x04, 0x01, 0x60, 0x00, 0x00, 0x03, 0x02, 0x01, 0x00, 0x05, 0x03, 0x01, 0x00, 0x01, 0x07,
		0x11, 0x02, 0x06, b'm', b'e', b'm', b'o', b'r', b'y', 0x02, 0x00, 0x04, b's', b'p', b'i', b'n', 0x00, 0x00, 0x0a, 0x09, 0x01, 0x07, 0x00, 0x03,
		0x40, 0x0c, 0x00, 0x0b, 0x0b,
	];

	const ALLOC_WASM: &[u8] = &[
		0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x04, 0x01, 0x60, 0x00, 0x00, 0x03, 0x02, 0x01, 0x00, 0x05, 0x03, 0x01, 0x00, 0x01, 0x07,
		0x12, 0x02, 0x06, b'm', b'e', b'm', b'o', b'r', b'y', 0x02, 0x00, 0x05, b'a', b'l', b'l', b'o', b'c', 0x00, 0x00, 0x0a, 0x10, 0x01, 0x0e, 0x00,
		0x41, 0x80, 0x20, 0x40, 0x00, 0x41, 0x7f, 0x46, 0x04, 0x40, 0x00, 0x0b, 0x0b,
	];

	#[test]
	fn effective_timeout_bounds_none_zero_and_excessive_values() {
		for (timeout_ms, expected) in [(None, 30_000), (Some(0), 30_000), (Some(250), 250), (Some(u64::MAX), 300_000)] {
			let ctx = ToolContext {
				timeout_ms,
				..ToolContext::default()
			};
			assert_eq!(ctx.effective_timeout(), Duration::from_millis(expected));
		}
	}

	#[test]
	fn wasm_output_is_bounded_before_parsing() {
		let mut output = vec![b' '; MAX_TOOL_RESPONSE_BYTES];
		output[0] = b'1';
		assert_eq!(WasmExecutor::parse_output(&output).unwrap(), json!(1));
		output.push(b'!');
		assert!(WasmExecutor::parse_output(&output).unwrap_err().to_string().contains("exceeds"));
	}

	#[tokio::test]
	async fn wasm_start_function_is_fuel_limited() {
		let mut module = SPIN_WASM.to_vec();
		let code = module.len() - 11;
		module.splice(code..code, [0x08, 0x01, 0x00]);
		let executor = WasmExecutor::new(&module, "spin".into()).unwrap();
		let err = executor.execute(json!({}), &ToolContext::default()).await.unwrap_err();
		assert!(err.to_string().contains("fuel"), "unexpected error: {err}");
	}

	#[tokio::test]
	async fn wasm_executor_enforces_memory_cap() {
		let executor = WasmExecutor::new(ALLOC_WASM, "alloc".to_string()).unwrap();
		let err = executor.execute(json!({}), &ToolContext::default()).await.unwrap_err();
		assert!(err.to_string().contains("WASM execution failed"), "unexpected error: {err}");
	}

	#[tokio::test]
	async fn wasm_executor_enforces_timeout_on_infinite_loop() {
		let executor = WasmExecutor::new(SPIN_WASM, "spin".to_string()).unwrap();
		let ctx = ToolContext {
			timeout_ms: Some(150),
			..ToolContext::default()
		};
		let started = Instant::now();
		let err = executor.execute(json!({}), &ctx).await.unwrap_err();
		assert!(started.elapsed() < Duration::from_secs(5), "infinite loop did not time out promptly: {:?}", started.elapsed());
		assert!(err.to_string().contains("WASM execution failed"), "unexpected error: {err}");
	}
}

#[cfg(test)]
mod websearch {
	use axum::{Json, Router, http::HeaderMap, http::StatusCode, routing::post};
	use serde_json::{Value, json};
	use tokio::net::TcpListener;

	use crate::i18n::Language;
	use crate::tests::support::TestResult;
	use crate::utils::tools::builtin::websearch::{StaanFetchResponse, StaanSearchResponse, WebsearchExecutor, WebsearchResult, staan_market};
	use crate::utils::tools::{ToolContext, ToolError, ToolExecutor};

	async fn echo_headers(headers: HeaderMap) -> Json<Value> {
		let header = |name: &str| headers.get(name).and_then(|value| value.to_str().ok()).map(str::to_owned);
		Json(json!({"authorization": header("authorization"), "content_type": header("content-type")}))
	}

	async fn post_error(executor: &WebsearchExecutor, url: &str, label: &str) -> Option<ToolError> {
		executor.post_json::<Value, Value>(url, None, label, &json!({})).await.err()
	}

	#[test]
	fn only_crawl_results_name_a_mode() {
		let results = [WebsearchResult {
			title: Some("Example".to_string()),
			url: "https://example.com".to_string(),
			description: Some("Snippet".to_string()),
		}];
		let search = WebsearchExecutor::format_results(&results, "exa", false);
		assert_eq!((&search["count"], &search["provider"]), (&json!(1), &json!("exa")));
		assert!(search.get("mode").is_none());
		let crawl = WebsearchExecutor::format_results(&results, "tavily", true);
		assert_eq!((&crawl["count"], &crawl["provider"], &crawl["mode"]), (&json!(1), &json!("tavily"), &json!("crawl")));
	}

	#[test]
	fn staan_results_keep_the_preview() -> TestResult {
		let response = json!({"search_id": "s", "query": {"q": "rust"}, "web": {"results": [
			{"title": "A", "url": "https://a.example", "snippet": "Preview A"},
			{"title": "B", "url": "https://b.example", "snippet": "Preview B"},
		]}});
		let all = serde_json::from_value::<StaanSearchResponse>(response)?.into_results();
		let descriptions: Vec<_> = all.iter().map(|result| result.description.as_deref()).collect();
		assert_eq!(descriptions, [Some("Preview A"), Some("Preview B")]);
		assert_eq!((staan_market(Language::En), staan_market(Language::De)), ("en-us", "de-de"));
		Ok(())
	}

	#[test]
	fn a_page_staan_could_not_fetch_is_an_error() -> TestResult {
		let page = json!({"request_id": "r", "results": [{"url": "https://a.example", "title": "A", "content": "# A"}], "errors": [], "usage": {"urls_billed": 1}});
		let results = serde_json::from_value::<StaanFetchResponse>(page)?
			.into_results()
			.map_err(|error| error.to_string())?;
		assert_eq!(results.first().and_then(|result| result.description.as_deref()), Some("# A"));

		let failed =
			json!({"request_id": "r", "results": [], "errors": [{"url": "https://a.example", "status": "not_found", "message": "The page was not found (HTTP 404)"}]});
		let error = serde_json::from_value::<StaanFetchResponse>(failed)?.into_results().err();
		assert!(
			matches!(&error, Some(ToolError::ExecutionFailed(message)) if message == "Staan could not fetch the page: The page was not found (HTTP 404)"),
			"{error:?}"
		);
		Ok(())
	}

	#[tokio::test]
	async fn requests_send_their_headers_and_errors_name_the_provider() -> TestResult {
		let app = Router::new()
			.route("/ok", post(echo_headers))
			.route("/err", post(|| async { (StatusCode::BAD_GATEWAY, "upstream down") }))
			.route("/bad-json", post(|| async { "not-json" }));
		let listener = TcpListener::bind("127.0.0.1:0").await?;
		let base = format!("http://{}", listener.local_addr()?);
		let server = tokio::spawn(async move { axum::serve(listener, app).await });
		let executor = WebsearchExecutor::new()?;

		let with_key: Value = executor.post_json(&format!("{base}/ok"), Some("secret"), "Exa", &json!({})).await?;
		assert_eq!(with_key, json!({"authorization": "Bearer secret", "content_type": "application/json"}));
		let without_key: Value = executor.post_json(&format!("{base}/ok"), None, "Tavily", &json!({})).await?;
		assert_eq!(without_key, json!({"authorization": null, "content_type": "application/json"}));

		let status = post_error(&executor, &format!("{base}/err"), "Tavily Extract").await;
		assert!(
			matches!(&status, Some(ToolError::HttpError(message)) if message == "Tavily Extract API error 502 Bad Gateway: upstream down"),
			"{status:?}"
		);
		let parse = post_error(&executor, &format!("{base}/bad-json"), "Exa").await;
		assert!(
			matches!(&parse, Some(ToolError::ExecutionFailed(message)) if message.starts_with("Failed to parse Exa response: ")),
			"{parse:?}"
		);

		server.abort();
		assert!(server.await.is_err_and(|error| error.is_cancelled()));
		let unreachable = post_error(&executor, &format!("{base}/ok"), "Exa").await;
		assert!(
			matches!(&unreachable, Some(ToolError::HttpError(message)) if message.starts_with("Exa API request failed: ")),
			"{unreachable:?}"
		);
		Ok(())
	}

	#[tokio::test]
	async fn search_and_crawl_refuse_invalid_input() -> TestResult {
		let executor = WebsearchExecutor::new()?;
		for (function, provider) in [
			("search", "staan"),
			("search", "exa"),
			("search", "tavily"),
			("crawl", "staan"),
			("crawl", "exa"),
			("crawl", "tavily"),
		] {
			let ctx = ToolContext {
				settings: json!({"api_key": "k", "provider": provider}),
				function_name: Some(function.to_string()),
				..ToolContext::default()
			};
			let error = executor.execute(json!({"wrong": 1}), &ctx).await.err();
			assert!(
				matches!(&error, Some(ToolError::InvalidInput(message)) if message.starts_with("Invalid input: ")),
				"{function} {provider}: {error:?}"
			);
		}
		Ok(())
	}

	#[tokio::test]
	async fn a_missing_or_unknown_provider_is_refused() -> TestResult {
		let executor = WebsearchExecutor::new()?;
		let input = json!({"query": "rust"});
		let missing = ToolContext {
			settings: json!({"api_key": "k"}),
			..ToolContext::default()
		};
		let error = executor.execute(input.clone(), &missing).await.err();
		assert!(matches!(&error, Some(ToolError::MissingSetting(setting)) if setting == "provider"), "{error:?}");

		let unknown = ToolContext {
			settings: json!({"api_key": "k", "provider": "bing"}),
			..ToolContext::default()
		};
		let error = executor.execute(input, &unknown).await.err();
		assert!(
			matches!(&error, Some(ToolError::ExecutionFailed(message)) if message == "Unknown web search provider: bing"),
			"{error:?}"
		);
		Ok(())
	}
}

#[cfg(test)]
mod tool_specs {
	use chrono::Utc;
	use omniference::types::ToolSpec;
	use serde_json::{Value, json};
	use uuid::Uuid;

	use crate::types::{Tool, ToolSourceKind};

	#[test]
	fn a_tool_without_functions_is_offered_with_its_own_schema() {
		let schema = json!({"type": "object", "properties": {"q": {"type": "string"}}});
		let tool = Tool {
			id: Uuid::nil(),
			owner_id: None,
			name: "mcp_search".to_string(),
			display_name: "MCP Search".to_string(),
			description: Some("Searches docs".to_string()),
			icon: None,
			source_kind: ToolSourceKind::Mcp,
			source_config: Value::Null,
			input_schema: schema.clone(),
			settings_schema: Value::Null,
			system_prompt: None,
			is_enabled: true,
			can_test: false,
			created_at: Utc::now(),
			updated_at: Utc::now(),
		};
		let specs = tool.to_tool_specs(&[]);
		let [
			ToolSpec::JsonSchema {
				name,
				description,
				schema: offered,
				strict,
				defer_loading,
			},
		] = specs.as_slice()
		else {
			panic!("expected one JSON schema tool, got {specs:?}");
		};
		assert_eq!((name.as_str(), description.as_deref(), offered), ("mcp_search", Some("Searches docs"), &schema));
		assert_eq!((*strict, *defer_loading), (Some(false), false));
	}
}
