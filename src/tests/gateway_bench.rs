#[cfg(test)]
mod bench {
	use crate::tests::gateway::support::{TestResult, create_key, create_team, create_user, job_state};
	use crate::types::JobState;
	use axum::body::{Body, to_bytes};
	use axum::http::{Request, StatusCode};
	use axum::routing::{get, post};
	use axum::{Json, Router};
	use serde_json::json;
	use sqlx::PgPool;
	use std::sync::Arc;
	use std::time::{Duration, Instant};
	use tokio::net::TcpListener;
	use tower::ServiceExt;
	use uuid::Uuid;

	async fn mock_openai_chat() -> Json<serde_json::Value> {
		Json(json!({
			"id": "chatcmpl-bench",
			"object": "chat.completion",
			"created": 1_700_000_000,
			"model": "bench-model",
			"choices": [{
				"index": 0,
				"message": {
					"role": "assistant",
					"content": "ok"
				},
				"finish_reason": "stop"
			}],
			"usage": {
				"prompt_tokens": 10,
				"completion_tokens": 2,
				"total_tokens": 12
			}
		}))
	}

	async fn mock_openai_models() -> Json<serde_json::Value> {
		Json(json!({
			"object": "list",
			"data": [{
				"id": "bench-model",
				"object": "model",
				"created": 1_700_000_000,
				"owned_by": "bench"
			}]
		}))
	}

	async fn start_mock_upstream() -> TestResult<String> {
		let app = Router::new()
			.route("/v1/models", get(mock_openai_models))
			.route("/models", get(mock_openai_models))
			.route("/v1/chat/completions", post(mock_openai_chat))
			.route("/chat/completions", post(mock_openai_chat));
		let listener = TcpListener::bind("127.0.0.1:0").await?;
		let addr = listener.local_addr()?;
		tokio::spawn(async move {
			let _ = axum::serve(listener, app).await;
		});
		Ok(format!("http://{addr}"))
	}

	async fn seed_bench_provider(pool: &PgPool, base_url: &str) -> TestResult<String> {
		let provider_id = Uuid::new_v4();
		sqlx::query(
			"INSERT INTO providers (id, name, kind, base_url, is_enabled, owner_id) VALUES ($1, 'bench-openai', 'OPENAI_COMPAT', $2, true, NULL)",
		)
		.bind(provider_id)
		.bind(base_url)
		.execute(pool)
		.await?;
		let model_id = Uuid::new_v4();
		sqlx::query(
			"INSERT INTO models (id, provider_id, model_id, display_name, is_enabled) VALUES ($1, $2, 'bench-openai/bench-model', 'Bench Model', true)",
		)
		.bind(model_id)
		.bind(provider_id)
		.execute(pool)
		.await?;
		Ok("bench-openai/bench-model".to_string())
	}

	async fn run_load(router: &Router, token: &str, model: &str, total: usize, concurrency: usize) -> TestResult<(Duration, Vec<Duration>)> {
		let payload = Arc::new(
			serde_json::to_vec(&json!({
				"model": model,
				"messages": [{ "role": "user", "content": "hi" }],
				"max_tokens": 16
			}))?,
		);
		let auth = Arc::new(format!("Bearer {token}"));
		let sem = Arc::new(tokio::sync::Semaphore::new(concurrency));
		let mut handles = Vec::with_capacity(total);
		let start = Instant::now();
		for _ in 0..total {
			let permit = sem.clone().acquire_owned().await?;
			let router = router.clone();
			let payload = Arc::clone(&payload);
			let auth = Arc::clone(&auth);
			handles.push(tokio::spawn(async move {
				let _permit = permit;
				let req_start = Instant::now();
				let req = Request::builder()
					.method("POST")
					.uri("/openai/v1/chat/completions")
					.header("authorization", auth.as_str())
					.header("content-type", "application/json")
					.body(Body::from((*payload).clone()))
					.expect("valid request");
				let resp = router.oneshot(req).await.expect("router oneshot");
				let status = resp.status();
				let _ = to_bytes(resp.into_body(), 1024 * 1024).await;
				assert_eq!(status, StatusCode::OK, "expected 200 OK in benchmark");
				req_start.elapsed()
			}));
		}
		let mut latencies = Vec::with_capacity(total);
		for handle in handles {
			latencies.push(handle.await?);
		}
		let wall = start.elapsed();
		latencies.sort_unstable();
		Ok((wall, latencies))
	}

	fn report(name: &str, wall: Duration, latencies: &[Duration]) {
		let n = latencies.len();
		let p50 = latencies[n * 50 / 100];
		let p95 = latencies[n * 95 / 100];
		let p99 = latencies[(n * 99 / 100).min(n - 1)];
		let avg = latencies.iter().sum::<Duration>() / u32::try_from(n).unwrap_or(1);
		let rps = n as f64 / wall.as_secs_f64();
		println!(
			"[BENCH] {name}: n={n} wall={:.2}ms rps={rps:.1} avg={:.2}ms p50={:.2}ms p95={:.2}ms p99={:.2}ms",
			wall.as_secs_f64() * 1000.0,
			avg.as_secs_f64() * 1000.0,
			p50.as_secs_f64() * 1000.0,
			p95.as_secs_f64() * 1000.0,
			p99.as_secs_f64() * 1000.0,
		);
	}

	#[test]
	fn gateway_cache_hits_and_invalidates_by_epoch() {
		use crate::types::gateway::cache::{GatewayCache, budgets_epoch, guards_epoch, invalidate_budgets, invalidate_guards};
		use crate::types::{BudgetSubject, GuardSource, GuardStage, GuardSubject};

		let cache = GatewayCache::with_ttl(Duration::from_secs(5));
		assert!(cache.is_enabled());

		let budget_subj = BudgetSubject::user(Uuid::new_v4());
		assert!(!cache.budgets_are_empty(budget_subj));
		assert!((0..5).any(|_| {
			cache.set_budgets_empty(budget_subj, budgets_epoch());
			cache.budgets_are_empty(budget_subj)
		}));
		invalidate_budgets();
		assert!(!cache.budgets_are_empty(budget_subj));
		let before_load = budgets_epoch();
		invalidate_budgets();
		cache.set_budgets_empty(budget_subj, before_load);
		assert!(!cache.budgets_are_empty(budget_subj));

		let guard_subj = GuardSubject {
			user_id: Some(Uuid::new_v4()),
			team_id: Some(Uuid::new_v4()),
			api_key_id: Some(Uuid::new_v4()),
			model_id: Some(Uuid::new_v4()),
			preset_id: None,
		};
		assert!(!cache.guards_are_empty(GuardSource::Gateway, GuardStage::Input, &guard_subj));
		assert!((0..5).any(|_| {
			cache.set_guards_empty(GuardSource::Gateway, GuardStage::Input, &guard_subj, guards_epoch());
			cache.guards_are_empty(GuardSource::Gateway, GuardStage::Input, &guard_subj)
		}));
		invalidate_guards();
		assert!(!cache.guards_are_empty(GuardSource::Gateway, GuardStage::Input, &guard_subj));
	}

	#[sqlx::test(migrations = "./migrations")]
	#[ignore]
	async fn gateway_chat_completions_benchmark(pool: PgPool) -> TestResult {
		crate::utils::encryption::init().ok();
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;

		let base_url = start_mock_upstream().await?;
		let model = seed_bench_provider(&pool, &base_url).await?;
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Bench Team", true).await?;
		let (_key_id, token) = create_key(&pool, user_id, team_id, json!(["inference:read", "inference:write"])).await?;

		let mut state_val = (*job_state(pool)).clone();
		state_val.gateway_cache = Arc::new(crate::types::GatewayCache::with_ttl(Duration::from_secs(5)));
		let state: Arc<JobState> = Arc::new(state_val);
		crate::ai::init(&state).await;
		let router = crate::routes::build_router(Arc::clone(&state));

		// Warmup (populates lock-free GatewayCache)
		let _ = run_load(&router, &token, &model, 20, 4).await?;

		// Sequential (pure overhead)
		let (wall, lats) = run_load(&router, &token, &model, 200, 1).await?;
		report("seq_c1", wall, &lats);

		// Concurrent (c=50)
		let (wall, lats) = run_load(&router, &token, &model, 500, 50).await?;
		report("conc_c50", wall, &lats);

		// High concurrency (c=200)
		let (wall, lats) = run_load(&router, &token, &model, 1000, 200).await?;
		report("conc_c200", wall, &lats);

		crate::ai::shutdown().await;
		Ok(())
	}
}
