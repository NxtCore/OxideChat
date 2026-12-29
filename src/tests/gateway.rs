#[cfg(test)]
pub mod support {
	use crate::types::*;
	use crate::utils::auth::hash_api_secret;
	use omniference::types::{ModelRef, ProviderConfig, ProviderEndpoint, ProviderKind};
	use sqlx::PgPool;
	use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
	use std::collections::BTreeMap;
	use std::sync::Arc;
	use uuid::Uuid;

	pub use crate::tests::support::{TestResult, insert_user};

	pub fn request() -> GatewayAdmissionRequest {
		GatewayAdmissionRequest {
			team_id: Uuid::from_u128(1),
			key_id: Uuid::from_u128(2),
			policy: Arc::new(GatewayRatePolicy::default()),
			route_class: GatewayRouteClass::Inference,
			tokens: 0,
		}
	}

	pub fn rule(id: u128, metric: GatewayRuleMetric, capacity: u64, seconds: u32) -> GatewayRateRule {
		GatewayRateRule {
			id: Uuid::from_u128(id),
			route_class: GatewayRouteClass::Inference,
			metric,
			capacity,
			refill_period_seconds: seconds,
		}
	}

	pub fn utility_token_rule() -> GatewayRateRule {
		GatewayRateRule {
			route_class: GatewayRouteClass::Utility,
			..rule(10, GatewayRuleMetric::Tokens, 100, 60)
		}
	}

	pub fn assert_rejected(result: Result<GatewayAdmission, GatewayLimitError>, expected: GatewayLimitDimension) {
		assert!(
			matches!(result, Err(GatewayLimitError::Rejected { dimension, .. }) if dimension == expected),
			"expected a {expected:?} rejection"
		);
	}

	pub fn job_state(db: PgPool) -> Arc<JobState> {
		Arc::new(JobState {
			db,
			gateway_limiter: GatewayLimiter::spawn(),
			gateway_cache: Arc::new(GatewayCache::from_env()),
			budget_ledger: BudgetLedger::spawn(),
			login_limiter: crate::utils::login_limit::LoginRateLimiter::spawn(),
			mcp_pool: crate::utils::tools::McpConnectionPool::new(),
			client_tool_pending: crate::types::state::ClientToolPending::new(),
			rag_ingest_notify: std::sync::Arc::new(tokio::sync::Notify::new()),
			running_turns: crate::types::RunningTurns::default(),
		})
	}

	pub fn detached_job_state() -> Arc<JobState> {
		job_state(PgPoolOptions::new().connect_lazy_with(PgConnectOptions::new()))
	}

	pub async fn create_user(pool: &PgPool) -> TestResult<Uuid> {
		Ok(insert_user(pool, "gateway").await?)
	}

	pub async fn create_key(pool: &PgPool, user_id: Uuid, team_id: Uuid, scopes: serde_json::Value) -> TestResult<(Uuid, String)> {
		insert_key(pool, Some(user_id), team_id, scopes).await
	}

	pub async fn create_key_in_new_team(pool: &PgPool, user_id: Uuid, scopes: serde_json::Value) -> TestResult<(Uuid, String)> {
		let team_id = create_team(pool, user_id, &format!("Key Team {}", Uuid::new_v4()), false).await?;
		create_key(pool, user_id, team_id, scopes).await
	}

	pub async fn insert_key(pool: &PgPool, user_id: Option<Uuid>, team_id: Uuid, scopes: serde_json::Value) -> TestResult<(Uuid, String)> {
		let key_id = Uuid::new_v4();
		let secret = "abcdefghijklmnopqrstuvwxyz_0123456789";
		let token = format!("oxc_{}_{}", key_id.simple(), secret);
		sqlx::query(
			"INSERT INTO gateway_api_keys (id, user_id, team_id, name, secret_hash, key_prefix, last_four, scopes)
			 VALUES ($1, $2, $3, 'Test', $4, $5, $6, $7)",
		)
		.bind(key_id)
		.bind(user_id)
		.bind(team_id)
		.bind(hash_api_secret(secret))
		.bind(format!("oxc_{}", key_id.simple()))
		.bind(&secret[secret.len() - 4..])
		.bind(scopes)
		.execute(pool)
		.await?;
		Ok((key_id, token))
	}

	pub async fn create_team(pool: &PgPool, user_id: Uuid, name: &str, allow_all_models: bool) -> TestResult<Uuid> {
		let team_id: Uuid = sqlx::query_scalar("INSERT INTO teams (name, allow_all_models) VALUES ($1, $2) RETURNING id")
			.bind(name)
			.bind(allow_all_models)
			.fetch_one(pool)
			.await?;
		sqlx::query("INSERT INTO team_members (team_id, user_id) VALUES ($1, $2)")
			.bind(team_id)
			.bind(user_id)
			.execute(pool)
			.await?;
		Ok(team_id)
	}

	pub async fn create_provider_model(pool: &PgPool, provider_name: &str, model_name: &str) -> TestResult<(Uuid, Uuid)> {
		let provider_id: Uuid =
			sqlx::query_scalar("INSERT INTO providers (kind, name, base_url, is_enabled) VALUES ('OPENAI', $1, 'https://example.com', true) RETURNING id")
				.bind(provider_name)
				.fetch_one(pool)
				.await?;
		let model_id: Uuid = sqlx::query_scalar("INSERT INTO models (provider_id, model_id, display_name, is_enabled) VALUES ($1, $2, $2, true) RETURNING id")
			.bind(provider_id)
			.bind(model_name)
			.fetch_one(pool)
			.await?;
		Ok((provider_id, model_id))
	}

	pub fn model_ref() -> ModelRef {
		ModelRef {
			source_model: None,
			capabilities: Vec::new(),
			reasoning_budget: None,
			alias: "provider/test-model".to_string(),
			provider: ProviderConfig {
				name: "provider".to_string(),
				endpoint: ProviderEndpoint {
					kind: ProviderKind::OpenAICompat,
					base_url: "https://example.com".to_string(),
					api_key: None,
					extra_headers: BTreeMap::new(),
					timeout: None,
					reported_cost: None,
					protocols: Vec::new(),
					paths: Default::default(),
					chat_protocol: None,
					options: Default::default(),
				},
				enabled: true,
				catalog_provider_slug: None,
				profile: None,
				resolved_profile: None,
			},
			model_id: "test-model".to_string(),
			input_modalities: Vec::new(),
			output_modalities: Vec::new(),
		}
	}
}

#[cfg(test)]
mod limiter {
	use super::support::*;
	use crate::types::*;
	use crate::utils::omniference_cost::OxideCostQueue;
	use ::axum::body::{Body, Bytes, to_bytes};
	use ::axum::response::Response;
	use futures_util::StreamExt;
	use http_body::Body as _;
	use omniference::catalog::UsageBreakdown;
	use omniference::middleware::cost::{CostFinalization, CostSink};
	use std::collections::BTreeMap;
	use std::pin::Pin;
	use std::sync::Arc;
	use std::time::Duration;
	use uuid::Uuid;

	#[tokio::test(start_paused = true)]
	async fn terminal_usage_reconciles_every_finalization_once() -> TestResult {
		let state = detached_job_state();
		let queue = OxideCostQueue::spawn(Arc::clone(&state));
		for finalization in [
			CostFinalization::ProviderReported,
			CostFinalization::Done,
			CostFinalization::Error,
			CostFinalization::EndOfStream,
			CostFinalization::Dropped,
		] {
			let mut request = request();
			request.team_id = Uuid::new_v4();
			request.tokens = 90;
			Arc::make_mut(&mut request.policy).team_rules.push(rule(10, GatewayRuleMetric::Tokens, 100, 60));
			let admission = state.gateway_limiter.admit(request.clone()).await?;
			let metadata = BTreeMap::from([("oxide_reservation_id".to_string(), admission.reservation.id.to_string())]);
			let usage = UsageBreakdown {
				input_tokens: 5,
				output_tokens: 10,
				reasoning_tokens: 15,
				..Default::default()
			};
			drop(admission);
			queue.terminal_usage(finalization, &metadata, &usage);
			queue.terminal_usage(finalization, &metadata, &UsageBreakdown::default());
			request.tokens = 80;
			let next = state.gateway_limiter.admit(request).await?;
			assert_eq!(next.snapshot.tokens.as_ref().map(|snapshot| snapshot.remaining), Some(0));
		}
		queue.shutdown().await;
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn a_moderation_without_usage_keeps_its_estimate() -> TestResult {
		let state = detached_job_state();
		let queue = OxideCostQueue::spawn(Arc::clone(&state));
		let mut request = request();
		request.tokens = 90;
		Arc::make_mut(&mut request.policy).team_rules.push(rule(10, GatewayRuleMetric::Tokens, 100, 60));
		let admission = state.gateway_limiter.admit(request.clone()).await?;
		let metadata = BTreeMap::from([
			("oxide_reservation_id".to_string(), admission.reservation.id.to_string()),
			("oxide_request_type".to_string(), "gateway.moderations".to_string()),
		]);
		drop(admission);
		queue.terminal_usage(CostFinalization::Done, &metadata, &UsageBreakdown::default());
		assert_rejected(state.gateway_limiter.admit(request).await, GatewayLimitDimension::Tokens);
		assert_eq!(state.gateway_limiter.state_counts().await?.reservations, 0);
		queue.shutdown().await;
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn team_and_key_request_rules_are_atomic() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_rules.push(rule(10, GatewayRuleMetric::Requests, 2, 60));
		Arc::make_mut(&mut request.policy).key_rules.push(rule(11, GatewayRuleMetric::Requests, 1, 60));
		drop(limiter.admit(request.clone()).await?);
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Requests);
		request.key_id = Uuid::from_u128(3);
		drop(limiter.admit(request.clone()).await?);
		request.key_id = Uuid::from_u128(4);
		assert_rejected(limiter.admit(request).await, GatewayLimitDimension::Requests);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn team_wins_over_permissive_key() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_rules.push(rule(10, GatewayRuleMetric::Requests, 1, 60));
		Arc::make_mut(&mut request.policy).key_rules.push(rule(11, GatewayRuleMetric::Requests, 100, 60));
		drop(limiter.admit(request.clone()).await?);
		assert_rejected(limiter.admit(request).await, GatewayLimitDimension::Requests);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn overlapping_request_windows_and_maximum_retry() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_rules = vec![rule(10, GatewayRuleMetric::Requests, 1, 10), rule(11, GatewayRuleMetric::Requests, 2, 60)];
		drop(limiter.admit(request.clone()).await?);
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Requests);
		tokio::time::advance(Duration::from_secs(10)).await;
		drop(limiter.admit(request.clone()).await?);
		let Err(GatewayLimitError::Rejected { retry_after, .. }) = limiter.admit(request.clone()).await else {
			return Err("expected rejection".into());
		};
		assert_eq!(retry_after, Duration::from_secs(20));
		tokio::time::advance(retry_after).await;
		drop(limiter.admit(request).await?);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn overlapping_million_token_windows() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		request.tokens = 1_000_000;
		Arc::make_mut(&mut request.policy).team_rules = vec![
			rule(10, GatewayRuleMetric::Tokens, 1_000_000, 120),
			rule(11, GatewayRuleMetric::Tokens, 2_000_000, 300),
		];
		drop(limiter.admit(request.clone()).await?);
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Tokens);
		tokio::time::advance(Duration::from_secs(120)).await;
		drop(limiter.admit(request.clone()).await?);
		tokio::time::advance(Duration::from_secs(120)).await;
		drop(limiter.admit(request.clone()).await?);
		tokio::time::advance(Duration::from_secs(120)).await;
		drop(limiter.admit(request.clone()).await?);
		tokio::time::advance(Duration::from_secs(120)).await;
		drop(limiter.admit(request.clone()).await?);
		tokio::time::advance(Duration::from_secs(120)).await;
		drop(limiter.admit(request.clone()).await?);
		tokio::time::advance(Duration::from_secs(120)).await;
		assert_rejected(limiter.admit(request).await, GatewayLimitDimension::Tokens);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn reconciliation_refunds_every_rule_once_and_charges_excess() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		request.tokens = 80;
		Arc::make_mut(&mut request.policy).team_rules = vec![rule(10, GatewayRuleMetric::Tokens, 100, 60), rule(11, GatewayRuleMetric::Tokens, 200, 300)];
		Arc::make_mut(&mut request.policy).key_rules = vec![rule(12, GatewayRuleMetric::Tokens, 100, 60)];
		let first = limiter.admit(request.clone()).await?;
		limiter.reconcile(first.reservation.id, 20);
		limiter.reconcile(first.reservation.id, 0);
		drop(first);
		let second = limiter.admit(request.clone()).await?;
		assert_eq!(second.snapshot.tokens.as_ref().map(|snapshot| snapshot.remaining), Some(0));
		limiter.reconcile(second.reservation.id, 120);
		drop(second);
		request.tokens = 1;
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Tokens);
		tokio::time::advance(Duration::from_secs(25)).await;
		drop(limiter.admit(request).await?);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn team_and_key_concurrency_are_composed() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_concurrency = Some(2);
		Arc::make_mut(&mut request.policy).key_concurrency = Some(1);
		let first = limiter.admit(request.clone()).await?;
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Concurrency);
		request.key_id = Uuid::from_u128(3);
		let second = limiter.admit(request.clone()).await?;
		request.key_id = Uuid::from_u128(4);
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Concurrency);
		drop(first);
		drop(limiter.admit(request).await?);
		drop(second);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn nonstreaming_and_body_error_release() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_concurrency = Some(1);
		let reservation = limiter.admit(request.clone()).await?.reservation;
		let response = reservation.attach(Response::new(Body::from("complete")));
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Concurrency);
		assert_eq!(to_bytes(response.into_body(), 100).await?.as_ref(), b"complete");
		let reservation = limiter.admit(request.clone()).await?.reservation;
		let stream = futures_util::stream::iter([Err::<Bytes, _>(std::io::Error::other("provider failure"))]);
		let mut body = reservation.attach(Response::new(Body::from_stream(stream))).into_body();
		let frame = futures_util::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await;
		assert!(matches!(frame, Some(Err(_))));
		drop(limiter.admit(request).await?);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn streaming_holds_reservation_until_eof() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_concurrency = Some(1);
		let reservation = limiter.admit(request.clone()).await?.reservation;
		let stream = futures_util::stream::iter([Ok::<_, std::io::Error>(Bytes::from_static(b"a")), Ok(Bytes::from_static(b"b"))]);
		let mut body = reservation.attach(Response::new(Body::from_stream(stream))).into_body();
		assert!(futures_util::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await.is_some());
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Concurrency);
		to_bytes(body, 100).await?;
		drop(limiter.admit(request).await?);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn unpolled_stream_drop_and_serving_task_cancellation_release() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_concurrency = Some(1);
		let reservation = limiter.admit(request.clone()).await?.reservation;
		let stream = futures_util::stream::pending::<Result<Bytes, std::io::Error>>();
		let response = reservation.attach(Response::new(Body::from_stream(stream)));
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Concurrency);
		drop(response);
		let reservation = limiter.admit(request.clone()).await?.reservation;
		let response = reservation.attach(Response::new(Body::from_stream(futures_util::stream::pending::<Result<Bytes, std::io::Error>>())));
		let (ready, started) = tokio::sync::oneshot::channel();
		let task = tokio::spawn(async move {
			let _ = ready.send(());
			let _ = to_bytes(response.into_body(), 100).await;
		});
		started.await?;
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Concurrency);
		task.abort();
		assert!(task.await.is_err());
		drop(limiter.admit(request).await?);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn utility_is_independent_and_never_reserves_tokens_or_concurrency() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_concurrency = Some(1);
		Arc::make_mut(&mut request.policy).team_rules = vec![rule(10, GatewayRuleMetric::Requests, 1, 60), rule(11, GatewayRuleMetric::Tokens, 1, 60)];
		let inference = limiter.admit(request.clone()).await?;
		request.route_class = GatewayRouteClass::Utility;
		request.tokens = u64::MAX;
		let utility = limiter.admit(request.clone()).await?;
		assert!(utility.snapshot.requests.is_none() && utility.snapshot.tokens.is_none() && utility.snapshot.concurrency.is_none());
		let mut utility_rule = rule(12, GatewayRuleMetric::Requests, 1, 60);
		utility_rule.route_class = GatewayRouteClass::Utility;
		Arc::make_mut(&mut request.policy).team_rules.push(utility_rule);
		drop(limiter.admit(request.clone()).await?);
		assert_rejected(limiter.admit(request).await, GatewayLimitDimension::Requests);
		drop(inference);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn no_limits_and_inactive_state_eviction() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		let first = limiter.admit(request.clone()).await?;
		let second = limiter.admit(request.clone()).await?;
		assert!(first.snapshot.requests.is_none() && second.snapshot.concurrency.is_none());
		drop((first, second));
		request.tokens = 100;
		Arc::make_mut(&mut request.policy).team_rules.push(rule(10, GatewayRuleMetric::Tokens, 100, 60));
		drop(limiter.admit(request).await?);
		assert_eq!(limiter.state_counts().await?.buckets, 1);
		tokio::time::advance(Duration::from_secs(121)).await;
		tokio::task::yield_now().await;
		assert_eq!(
			limiter.state_counts().await?,
			GatewayStateCounts {
				buckets: 0,
				concurrency: 0,
				reservations: 0
			}
		);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn edits_clamp_without_refilling_unrelated_buckets() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		Arc::make_mut(&mut request.policy).team_rules = vec![rule(10, GatewayRuleMetric::Requests, 2, 60), rule(11, GatewayRuleMetric::Requests, 10, 300)];
		drop(limiter.admit(request.clone()).await?);
		Arc::make_mut(&mut request.policy).team_rules[0].capacity = 100;
		drop(limiter.admit(request.clone()).await?);
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Requests);
		Arc::make_mut(&mut request.policy).team_rules.remove(0);
		let admission = limiter.admit(request).await?;
		assert_eq!(admission.snapshot.requests.map(|value| value.remaining), Some(7));
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn active_streams_survive_eviction_and_partial_body_drop_releases() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		request.tokens = 10;
		Arc::make_mut(&mut request.policy).team_concurrency = Some(1);
		Arc::make_mut(&mut request.policy).team_rules.push(rule(10, GatewayRuleMetric::Tokens, 100, 60));
		let admission = limiter.admit(request.clone()).await?;
		let stream = futures_util::stream::iter([Ok::<_, std::io::Error>(Bytes::from_static(b"partial"))]).chain(futures_util::stream::pending());
		let mut body = admission.reservation.attach(Response::new(Body::from_stream(stream))).into_body();
		assert!(futures_util::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await.is_some());
		tokio::time::advance(Duration::from_secs(121)).await;
		assert_rejected(limiter.admit(request.clone()).await, GatewayLimitDimension::Concurrency);
		assert_eq!(limiter.state_counts().await?.reservations, 1);
		drop(body);
		drop(limiter.admit(request).await?);
		Ok(())
	}

	#[tokio::test]
	async fn unavailable_actor_fails_closed_only_for_configured_limits() -> TestResult {
		let limiter = GatewayLimiter::unavailable();
		let mut request = request();
		drop(limiter.admit(request.clone()).await?);
		Arc::make_mut(&mut request.policy).team_concurrency = Some(1);
		assert!(matches!(limiter.admit(request).await, Err(GatewayLimitError::Unavailable)));
		Ok(())
	}

	#[tokio::test]
	async fn full_admission_queue_overloads_only_limited_routes() -> TestResult {
		let limiter = GatewayLimiter::saturated();
		let mut request = request();
		drop(limiter.admit(request.clone()).await?);
		Arc::make_mut(&mut request.policy).team_concurrency = Some(1);
		assert!(matches!(limiter.admit(request).await, Err(GatewayLimitError::Overloaded)));
		Ok(())
	}
}

#[cfg(test)]
mod policy {
	use super::support::*;
	use crate::types::*;
	use serde_json::json;
	use sqlx::PgPool;
	use uuid::Uuid;

	#[test]
	fn malformed_signed_policy_fails_closed() {
		let value = json!({"id": Uuid::nil(), "route_class": "inference", "metric": "tokens", "capacity": -1, "refill_period_seconds": 60});
		assert!(serde_json::from_value::<GatewayRateRule>(value).is_err());
	}

	#[test]
	fn utility_token_rules_fail_closed_for_teams_and_keys() -> TestResult {
		let team = GatewayRatePolicy::from_stored(vec![utility_token_rule()], Vec::new(), None, None);
		let key = GatewayRatePolicy::from_stored(Vec::new(), vec![utility_token_rule()], None, None);
		assert!(matches!(team, Err(GatewayLimitError::Misconfigured)));
		assert!(matches!(key, Err(GatewayLimitError::Misconfigured)));
		Ok(())
	}

	#[test]
	fn invalid_stored_concurrency_is_misconfigured() -> TestResult {
		for (team, key) in [(Some(-1), None), (None, Some(-1)), (Some(0), None), (None, Some(0))] {
			let policy = GatewayRatePolicy::from_stored(Vec::new(), Vec::new(), team, key);
			assert!(matches!(policy, Err(GatewayLimitError::Misconfigured)));
		}
		Ok(())
	}

	#[test]
	fn valid_stored_policy_is_loaded() -> TestResult {
		let rules = vec![rule(10, GatewayRuleMetric::Tokens, 100, 60)];
		let policy = GatewayRatePolicy::from_stored(rules, Vec::new(), Some(3), None)?;
		assert_eq!(policy.team_concurrency, Some(3));
		assert_eq!(policy.key_concurrency, None);
		assert!(policy.has_token_rules());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn database_rejects_utility_token_rules(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (key_id, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		for (team_id, api_key_id) in [(Some(context.team_id), None), (None, Some(key_id))] {
			let result = sqlx::query(
				"INSERT INTO gateway_rate_limit_rules (team_id, api_key_id, route_class, metric, capacity, refill_period_seconds) VALUES ($1, $2, 'utility', 'tokens', 100, 60)",
			)
			.bind(team_id)
			.bind(api_key_id)
			.execute(&pool)
			.await;
			let error = result.expect_err("utility token rules must violate the policy constraint");
			assert_eq!(error.as_database_error().and_then(|error| error.constraint()), Some("gateway_utility_requests_only"));
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn database_rejects_duplicate_rule_windows(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (_, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		let insert = "INSERT INTO gateway_rate_limit_rules (team_id, route_class, metric, capacity, refill_period_seconds) VALUES ($1, 'inference', 'tokens', 7, 120)";
		sqlx::query(insert).bind(context.team_id).execute(&pool).await?;
		let result = sqlx::query(insert).bind(context.team_id).execute(&pool).await;
		let error = result.expect_err("a duplicate window must violate the unique index");
		assert_eq!(
			error.as_database_error().and_then(|error| error.constraint()),
			Some("idx_gateway_rate_limit_rules_team_window")
		);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn team_and_key_policies_load_together_and_disabled_rules_are_ignored(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (key_id, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let initial = GatewayCredential::authenticate(&pool, &token).await?;
		assert!(!initial.policy.applies(GatewayRouteClass::Inference));
		sqlx::query("UPDATE teams SET gateway_max_concurrent_requests = 3 WHERE id = $1")
			.bind(initial.team_id)
			.execute(&pool)
			.await?;
		sqlx::query("UPDATE gateway_api_keys SET max_concurrent_requests = 2 WHERE id = $1")
			.bind(key_id)
			.execute(&pool)
			.await?;
		sqlx::query("INSERT INTO gateway_rate_limit_rules (team_id, route_class, metric, capacity, refill_period_seconds) VALUES ($1, 'inference', 'tokens', 1000000, 120), ($1, 'inference', 'tokens', 2000000, 300)")
			.bind(initial.team_id).execute(&pool).await?;
		sqlx::query("INSERT INTO gateway_rate_limit_rules (api_key_id, route_class, metric, capacity, refill_period_seconds, is_enabled) VALUES ($1, 'utility', 'requests', 10, 60, true), ($1, 'inference', 'requests', 1, 60, false)")
			.bind(key_id).execute(&pool).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		assert_eq!(context.policy.team_concurrency, Some(3));
		assert_eq!(context.policy.key_concurrency, Some(2));
		assert_eq!(context.policy.team_rules.len(), 2);
		assert_eq!(context.policy.key_rules.len(), 1);
		assert_eq!(context.policy.key_rules[0].route_class, GatewayRouteClass::Utility);
		Ok(())
	}
}

#[cfg(test)]
mod estimate {
	use super::support::*;
	use crate::types::*;
	use uuid::Uuid;

	#[test]
	fn token_estimation_uses_output_and_external_input_bounds() -> TestResult {
		let inference = GatewayInference {
			model_id: Uuid::nil(),
			provider_id: Uuid::nil(),
			provider_kind: crate::types::providers::ProviderKind::Openai,
			override_pricing: None,
			cached_pricing: None,
			engine_model_id: String::new(),
			public_model_id: String::new(),
			provider_name: String::new(),
			max_output_tokens: Some(100),
			context_length: Some(1000),
			budget: BudgetAdmission::default(),
			preset: None,
			gateway: None,
			estimate: crate::types::TokenEstimate::default(),
			uncapped: None,
		};
		let mut limited = GatewayRatePolicy::default();
		limited.key_rules.push(rule(1, GatewayRuleMetric::Tokens, 1_000_000, 60));
		let mut default_req: omniference::types::providers::openai::OpenAIChatRequest =
			serde_json::from_value(serde_json::json!({"model": "m", "n": 1, "messages": [{"role": "user", "content": "hello"}]}))?;
		let mut explicit_req: omniference::types::providers::openai::OpenAIChatRequest = serde_json::from_value(
			serde_json::json!({"model": "m", "n": 1, "max_completion_tokens": 200, "messages": [{"role": "user", "content": "hello"}]}),
		)?;
		let mut two_choices_req: omniference::types::providers::openai::OpenAIChatRequest =
			serde_json::from_value(serde_json::json!({"model": "m", "n": 2, "messages": [{"role": "user", "content": "hello"}]}))?;
		let mut external = fields(serde_json::json!({"previous_response_id": "opaque-history"}));
		let default = inference.chat_estimate(&limited, &mut default_req, &mut None).limiter_tokens()?;
		let explicit = inference.chat_estimate(&limited, &mut explicit_req, &mut None).limiter_tokens()?;
		assert_eq!(explicit, default + 100);
		assert_eq!(inference.chat_estimate(&limited, &mut two_choices_req, &mut None).limiter_tokens()?, default * 2);
		assert_eq!(inference.messages_estimate(&limited, &mut external, &mut None).limiter_tokens()?, 1100);
		let unknown = GatewayInference {
			model_id: Uuid::nil(),
			provider_id: Uuid::nil(),
			provider_kind: crate::types::providers::ProviderKind::Openai,
			override_pricing: None,
			cached_pricing: None,
			engine_model_id: String::new(),
			public_model_id: String::new(),
			provider_name: String::new(),
			max_output_tokens: None,
			context_length: None,
			budget: BudgetAdmission::default(),
			preset: None,
			gateway: None,
			estimate: crate::types::TokenEstimate::default(),
			uncapped: None,
		};
		let mut unknown_text = fields(serde_json::json!({"messages": [{"role": "user", "content": "hello"}]}));
		let mut unknown_external = fields(serde_json::json!({"previous_response_id": "opaque-history", "max_tokens": 100}));
		assert!(unknown.messages_estimate(&limited, &mut unknown_text, &mut None).limiter_tokens().is_err());
		assert!(unknown.messages_estimate(&limited, &mut unknown_external, &mut None).limiter_tokens().is_err());
		Ok(())
	}

	fn fields(value: serde_json::Value) -> serde_json::Map<String, serde_json::Value> {
		value.as_object().cloned().unwrap_or_default()
	}

	fn no_model() -> GatewayInference {
		GatewayInference {
			model_id: Uuid::nil(),
			provider_id: Uuid::nil(),
			provider_kind: crate::types::providers::ProviderKind::Openai,
			override_pricing: None,
			cached_pricing: None,
			engine_model_id: String::new(),
			public_model_id: String::new(),
			provider_name: String::new(),
			max_output_tokens: None,
			context_length: None,
			budget: BudgetAdmission::default(),
			preset: None,
			gateway: None,
			estimate: crate::types::TokenEstimate::default(),
			uncapped: None,
		}
	}

	#[test]
	fn media_estimates_count_the_units_each_kind_is_billed_by() -> TestResult {
		let inference = no_model();
		let policy = GatewayRatePolicy::default();
		let estimate = |kind: MediaKind, body: serde_json::Value| inference.media_estimate(&policy, kind, &fields(body), &mut None).tokens();
		let one_request = UnitEstimate {
			requests: 1,
			..UnitEstimate::default()
		};

		let embeddings = estimate(MediaKind::Embeddings, serde_json::json!({"model": "m", "input": "hello"}));
		assert!(embeddings.input > 0);
		assert_eq!((embeddings.output, embeddings.units), (0, one_request.clone()));
		let rerank = estimate(MediaKind::Rerank, serde_json::json!({"model": "m", "query": "q", "documents": ["a", "b"]}));
		assert_eq!(estimate(MediaKind::Rerank, serde_json::json!({"model": "m", "query": "q", "documents": vec!["a"; 101]})).units.searches, 2);
		assert_eq!(rerank.units, UnitEstimate { searches: 1, ..one_request.clone() });
		let document = serde_json::json!({"type": "document_url", "document_url": "data:application/pdf;base64,JVBERi0xLjQK"});
		let ocr = estimate(MediaKind::Ocr, serde_json::json!({"model": "m", "document": document, "pages": [0, 2, 4]}));
		assert_eq!((ocr.input, ocr.output, ocr.units), (0, 0, UnitEstimate { pages: 3, ..one_request.clone() }));
		assert_eq!(estimate(MediaKind::Ocr, serde_json::json!({"model": "m", "document": document})).units.pages, 1);

		let image = estimate(MediaKind::Image { images: 1 }, serde_json::json!({"model": "m", "prompt": "a cat", "n": "2"}));
		assert_eq!((image.units.requests, image.output), (2, 16_000));
		assert!(image.input > 6_000);
		assert_eq!(estimate(MediaKind::Image { images: 0 }, serde_json::json!({"model": "m", "prompt": "a cat"})).units.requests, 1);

		let transcription = estimate(MediaKind::Transcription { audio_bytes: 10_001 }, serde_json::json!({"model": "m", "prompt": "names: Oxide"}));
		assert_eq!((transcription.units.audio_seconds, transcription.units.input_audio_tokens, transcription.output), (6, 150, 48));
		let speech = estimate(MediaKind::Speech, serde_json::json!({"model": "m", "input": "héllo", "voice": "alloy"}));
		assert_eq!((speech.units.characters, speech.units.output_audio_tokens, speech.output), (5, 10, 0));

		let decision_with_image = fields(serde_json::json!({"model": "m", "input": [{"type": "input_image", "image_url": "https://example.com/cat.png"}]}));
		assert!(inference.media_estimate(&policy, MediaKind::Decision, &decision_with_image, &mut None).limiter_tokens().is_ok());
		let mut limited = GatewayRatePolicy::default();
		limited.key_rules.push(rule(1, GatewayRuleMetric::Tokens, 1_000_000, 60));
		assert!(inference.media_estimate(&limited, MediaKind::Decision, &decision_with_image, &mut None).limiter_tokens().is_err());
		assert_eq!(inference.media_estimate(&limited, MediaKind::Speech, &fields(serde_json::json!({"model": "m", "input": "hi"})), &mut None).limiter_tokens()?, speech_input_tokens());
		Ok(())
	}

	#[test]
	fn videos_reserve_the_seconds_they_ask_for() {
		let estimate = |body| no_model().media_estimate(&GatewayRatePolicy::default(), MediaKind::Video, &fields(body), &mut None).tokens();
		let video = |body: serde_json::Value| estimate(body).units.video;
		let expected = |seconds, resolution: &str, audio| Some(VideoEstimate { seconds, resolutions: resolution.split(' ').map(str::to_owned).collect(), audio });
		assert_eq!(video(serde_json::json!({"model": "m", "prompt": "a cat", "seconds": "4", "size": "1080x1920", "generate_audio": "off"})), expected(4, "1080x1920", false));
		assert_eq!(video(serde_json::json!({"model": "m", "prompt": "a cat", "duration": 3.5, "resolution": "4K"})), expected(4, "4K", true));
		assert_eq!(video(serde_json::json!({"model": "m", "prompt": "a cat"})), expected(8, "720p", true));
		let both = serde_json::json!({"model": "m", "seconds": 0, "duration": 60, "resolution": "480p", "size": "3840x2160", "service_tier": "priority"});
		assert_eq!(video(both.clone()), expected(60, "480p 3840x2160", true));
		assert_eq!(estimate(both).service_tier.as_deref(), Some("priority"));
	}

	#[test]
	fn a_video_with_an_unknown_status_still_runs_and_its_prompt_is_not_stored() {
		use crate::types::{ObjectKind, is_finished};
		for (status, finished) in [("queued", false), ("processing", false), ("completed", true), ("expired", true)] {
			assert_eq!(is_finished(ObjectKind::Video, &serde_json::json!({"status": status})), finished, "{status}");
		}
		assert!(is_finished(ObjectKind::Response, &serde_json::json!({"status": "incomplete"})));
		let raw = serde_json::json!({"id": "video_1", "prompt": "a secret", "seconds": "4"});
		let mut created = omniference::types::VideoJob { id: "video_1".to_owned(), raw, provider_cost: None, requested: serde_json::Map::new() };
		crate::routes::gateway::videos::keep_billed_fields(&mut created);
		assert_eq!(created.raw, serde_json::json!({"id": "video_1", "seconds": "4"}));
	}

	#[test]
	fn moderation_reserves_one_request_and_its_text() {
		use crate::types::gateway::estimate::inspect_map;
		let body = fields(serde_json::json!({"model": "m", "input": "hello"}));
		let estimate = no_model().media_estimate(&GatewayRatePolicy::default(), MediaKind::Moderation, &body, &mut None).tokens();
		assert_eq!((estimate.input, estimate.output), (inspect_map(&body).bytes.div_ceil(4), 0));
		assert_eq!(estimate.units, UnitEstimate { requests: 1, ..UnitEstimate::default() });

		let image = |url: String| fields(serde_json::json!({"input": [{"type": "image_url", "image_url": {"url": url}}]}));
		let input = |body| no_model().media_estimate(&GatewayRatePolicy::default(), MediaKind::Moderation, &body, &mut None).tokens().input;
		assert_eq!(input(image(format!("data:image/png;base64,{}", "A".repeat(100_000)))), input(image("data:".to_owned())));
	}

	#[test]
	fn completions_reserve_every_choice_of_every_prompt() {
		let policy = GatewayRatePolicy::default();
		let completion = |body: serde_json::Value| no_model().completion_estimate(&policy, &fields(body), &mut None).tokens();
		assert_eq!(completion(serde_json::json!({"model": "m", "prompt": ["a", "b"], "n": 2, "best_of": 3, "max_tokens": 10})).output, 60);
		assert_eq!(completion(serde_json::json!({"model": "m", "prompt": ["a", "b"], "n": "2", "best_of": 3.0, "max_tokens": "10"})).output, 60);
		assert_eq!(completion(serde_json::json!({"model": "m", "prompt": [1, 2, 3], "max_tokens": 10})).output, 10);
		assert_eq!(completion(serde_json::json!({"model": "m", "prompt": ["a", 2, 3], "max_tokens": 10})).output, 10);
		assert_eq!(completion(serde_json::json!({"model": "m", "prompt_embeds": ["x", "y"], "max_tokens": 10})).output, 20);
		assert_eq!(completion(serde_json::json!({"model": "m", "Prompt": ["x", "y"], "max_tokens": 10})).output, 20);
		assert_eq!(completion(serde_json::json!({"model": "m", "prompt": "a", "n": 100, "N": "x", "max_tokens": 10})).output, 1000);
		let tiered = completion(serde_json::json!({"model": "m", "prompt": "a", "max_tokens": 10, "service_tier": "flex"}));
		assert_eq!(tiered, tiered.clone().on_tier(Some("flex".to_owned())));
		assert_eq!(tiered.units.requests, 1);
	}

	#[test]
	fn a_completion_without_a_maximum_reserves_the_models_and_is_sent_as_it_is() {
		let mut capped = GatewayInference { max_output_tokens: Some(64), ..no_model() };
		let mut limited = GatewayRatePolicy::default();
		limited.key_rules.push(rule(1, GatewayRuleMetric::Tokens, 1_000_000, 60));
		let mut output = |body: serde_json::Value| capped.completion_estimate(&limited, &fields(body), &mut None).tokens().output;
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a"})), 64);
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a", "max_tokens": 1, "n_predict": 500})), 500);
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a", "max_tokens": 1, "n_predict": -1})), 64);
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a", "max_tokens": 0})), 64);
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a", "max_tokens": 1, "max_token\u{17f}": 500})), 500);
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a", "max_tokens": 1, "max_length": 500})), 500);
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a", "max_length": 1})), 64, "a server may not know the name");
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a", "MAX_TOKENS": 1})), 64);
		assert_eq!(output(serde_json::json!({"model": "m", "prompt": "a", "max_tokens": 0, "n_predict": 1})), 64);

		let mut unknown = no_model();
		let body = fields(serde_json::json!({"model": "m", "prompt": ["a", "b"]}));
		unknown.estimate = unknown.completion_estimate(&GatewayRatePolicy::default(), &body, &mut None).tokens();
		let fallback = unknown.estimate_for(Some(100));
		assert_eq!(fallback.output, 200);
		let body = fields(serde_json::json!({"model": "m", "prompt": "a", "n_predict": 5000}));
		unknown.estimate = unknown.completion_estimate(&GatewayRatePolicy::default(), &body, &mut None).tokens();
		assert_eq!(unknown.estimate_for(Some(64)).output, 5000);
		let body = fields(serde_json::json!({"model": "m", "prompt": "a", "max_tokens": 100_000, "n_predict": -1}));
		assert_eq!(unknown.completion_estimate(&GatewayRatePolicy::default(), &body, &mut None).tokens().output, 100_000);
		assert!(fallback.input > 0);
	}

	#[test]
	fn a_video_whose_length_can_be_read_in_two_ways_is_refused() {
		use crate::types::gateway::estimate::ambiguous_video_field;
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"seconds": "4", "duration": 4, "size": "720p"}))), None);
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"seconds": 4, "duration": 4_000_000_000_u64}))), Some("duration"));
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"resolution": ["480p", "4k"]}))), Some("resolution"));
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"seconds": 4, "duration": "60s"}))), Some("duration"));
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"resolution": 2160}))), Some("resolution"));
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"seconds": 4, "Duration": 60}))), Some("duration"));
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"generate_audio": "maybe"}))), Some("generate_audio"));
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"generate_audio": " N"}))), None);
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"Previous_Job_Id": "video_1"}))), Some("previous_job_id"));
		assert_eq!(ambiguous_video_field(&fields(serde_json::json!({"seconds": "", "size": null, "n": 1}))), None);
	}

	#[test]
	fn a_video_that_costs_more_than_is_counted_is_refused() {
		use crate::types::gateway::estimate::uncounted_video_field;
		let uncounted = |body| uncounted_video_field(&fields(body));
		for (field, body) in [
			("num_frames", serde_json::json!({"num_frames": 2400})),
			("width", serde_json::json!({"width": 3840})),
			("n", serde_json::json!({"n": 10})),
			("durationSeconds", serde_json::json!({"provider": {"options": {"google-vertex": {"parameters": {"durationSeconds": 8}}}}})),
			("duration", serde_json::json!({"extra_params": r#"{"duration": 60}"#})),
			("extra_params", serde_json::json!({"extra_params": r#"{"num_frames": 2400, "x": NaN}"#})),
			("num_outputs_per_prompt", serde_json::json!({"num_outputs_per_prompt": 10})),
			("extra_params[num_frames]", serde_json::json!({"extra_params[num_frames]": "2400"})),
			("seconds[]", serde_json::json!({"seconds[]": "60"})),
			("previous_job_id", serde_json::json!({"extra_body": {"previous_job_id": "video_1"}})),
			("previousJobId", serde_json::json!({"previousJobId": "video_1"})),
		] {
			assert_eq!(uncounted(body).as_deref(), Some(field));
		}
		assert_eq!(uncounted(serde_json::json!({"prompt": r#"{"scene": "a gear", "duration": "8s"}"#, "negative_prompt": "[blurry"})), None);
		assert_eq!(uncounted(serde_json::json!({"input_reference[image_url]": "https://example.com/cat.png"})), None);
		let mut spelled = fields(serde_json::json!({"generate_audio": "False"}));
		crate::types::gateway::estimate::read_audio_flag(&mut spelled, false);
		assert_eq!(spelled["generate_audio"], false);
		crate::types::gateway::estimate::read_audio_flag(&mut spelled, true);
		assert_eq!(spelled["generate_audio"], "false");
		assert_eq!(uncounted(serde_json::json!({"n": 1, "seconds": 8, "size": "720p", "fps": 24, "width": null, "provider": {"only": ["x"]}})), None);
	}

	#[test]
	fn a_video_nobody_names_the_length_of_is_billed_as_reserved() {
		use crate::routes::gateway::videos::{Assumed, fill_unnamed};
		let filled = |requested: serde_json::Value, provider_cost, cost| {
			let mut job = omniference::types::VideoJob { id: "v".to_owned(), raw: serde_json::json!({}), provider_cost, requested: fields(requested) };
			fill_unnamed(&mut job, &Assumed { seconds: 8, cost });
			(job.requested.get("seconds").cloned(), job.provider_cost)
		};
		assert_eq!(filled(serde_json::json!({}), None, None), (Some(serde_json::json!(8)), None));
		assert_eq!(filled(serde_json::json!({"seconds": ""}), Some(0.0), Some(2.0)), (Some(serde_json::json!(8)), Some(2.0)));
		assert_eq!(filled(serde_json::json!({"seconds": "4"}), Some(1.0), Some(2.0)), (Some(serde_json::json!("4")), Some(1.0)));
		assert_eq!(filled(serde_json::json!({"duration": 4}), None, None), (None, None));
	}

	#[test]
	fn a_video_priced_in_tokens_is_read_under_every_name_of_theirs() {
		use crate::types::provider_objects::with_token_usage;
		for usage in [serde_json::json!({"output_tokens": 9}), serde_json::json!({"completion_tokens": 9, "total_tokens": 9}), serde_json::json!({"prompt_tokens": 1, "total_tokens": 10})] {
			let read = with_token_usage(&serde_json::json!({"status": "completed", "usage": usage}));
			assert_eq!(read.map(|video| video["usage"]["output_tokens"].clone()), Some(serde_json::json!(9)));
		}
		assert_eq!(with_token_usage(&serde_json::json!({"status": "completed", "usage": {"duration_seconds": 8}})), None);
		assert_eq!(with_token_usage(&serde_json::json!({"status": "completed"})), None);
	}

	#[tokio::test]
	async fn a_video_whose_client_left_is_held_before_the_provider_answers() {
		use crate::routes::gateway::videos::created_or_held;
		use tokio::sync::oneshot;
		let (waiting, client_left) = oneshot::channel();
		assert_eq!(created_or_held(async { 1 }, async { 2 }, client_left).await, (1, None));
		drop(waiting);
		let (waiting, client_left) = oneshot::channel();
		let (held, is_held) = oneshot::channel();
		drop(waiting);
		assert_eq!(created_or_held(is_held, async { held.send(3) }, client_left).await, (Ok(3), Some(Ok(()))));
	}

	#[test]
	fn a_video_is_tried_again_only_when_no_job_can_have_started() {
		use crate::routes::gateway::videos::may_have_started;
		use omniference::adapters::{AdapterError, InferenceError};
		let provider = |status| InferenceError::Provider { code: "x".to_owned(), message: String::new(), http_status: Some(status), error_type: None, param: None, hints: Box::default() };
		for (error, started) in [
			(InferenceError::from(AdapterError::Http("Failed to send request: closed".to_owned())), true),
			(InferenceError::from(AdapterError::Http("Failed to parse response: eof".to_owned())), true),
			(InferenceError::Timeout, true),
			(provider(429), false),
			(provider(503), false),
			(provider(500), true),
			(provider(504), true),
		] {
			assert_eq!(may_have_started(&error), started, "{error}");
		}
	}

	#[test]
	fn every_prompt_of_a_video_is_read() {
		use crate::types::PromptFields;
		let messages = |body: serde_json::Value| PromptFields::of(MediaKind::Video, &fields(body)).filter(|prompt| !prompt.unreadable).map(|prompt| prompt.messages.len());
		assert_eq!(messages(serde_json::json!({"prompt": "a", "negative_prompt": "b"})), Some(2));
		assert_eq!(messages(serde_json::json!({"prompt": "a", "negative_prompt": null})), Some(1));
		assert_eq!(messages(serde_json::json!({"prompt": "a", "negative_prompt": ["b", "c"]})), Some(3));
		let options = serde_json::json!({"options": {"google-vertex": {"parameters": {"negativePrompt": "b", "enhancePrompt": true}}}});
		assert_eq!(messages(serde_json::json!({"prompt": "a", "provider": options.clone()})), Some(2));
		assert_eq!(messages(serde_json::json!({"prompt": "a", "provider": options.to_string()})), Some(2));
		assert_eq!(messages(serde_json::json!({"prompt": "a", "extra_params": [r#"{"negative_prompt": "b"}"#, "[1]", "x"]})), Some(2));
		assert_eq!(messages(serde_json::json!({"prompt": "a", "extra_params": r#"{"negative_prompt": "b", "x": NaN}"#})), None);
	}

	#[test]
	fn completion_prompts_a_rule_cannot_read_are_told_apart() {
		use crate::types::PromptFields;
		let readable = |body: serde_json::Value| PromptFields::of(MediaKind::Completion, &fields(body)).is_some_and(|prompt| !prompt.unreadable);
		assert!(readable(serde_json::json!({"prompt": ["a", "b"], "suffix": "c"})));
		for body in [serde_json::json!({"Prompt": "a"}), serde_json::json!({"prompt": "a", "Prompt": "b"}), serde_json::json!({"prompt": "a", "\u{17f}uffix": "b"}), serde_json::json!({"prompt": [1, 2]}), serde_json::json!({"prompt": "a", "messages": []}), serde_json::json!({"prompt": "a", "input_ids": [1]}), serde_json::json!({"prompt": "a", "Input_IDs": [1]}), serde_json::json!({})] {
			assert!(!readable(body.clone()), "{body}");
		}
		let body = serde_json::json!({"model": "m", "prompt": "a", "stop": "b", "temperature": 1, "memory": "c", "extra": {"system": ["d"]}});
		let texts = PromptFields::of(MediaKind::Completion, &fields(body)).map(|prompt| prompt.messages.len());
		assert_eq!(texts, Some(3), "text in a field of the server's own is checked, settings are not");
		let mixed = PromptFields::of(MediaKind::Completion, &fields(serde_json::json!({"prompt": ["a", [1]], "messages": []}))).map(|prompt| (prompt.messages.len(), prompt.unreadable));
		assert_eq!(mixed, Some((1, true)), "what can be read is checked next to what cannot");
	}

	#[tokio::test]
	async fn only_a_refusal_of_the_engine_itself_leaves_the_walk_going() {
		use crate::routes::gateway::media::own_refusal;
		use ::axum::http::StatusCode;
		use omniference::adapters::{AdapterError, InferenceError};
		use omniference::skins::{OpenAIErrorHandler, SkinErrorHandler};
		let local = OpenAIErrorHandler.handle_inference_error(&InferenceError::from(AdapterError::Invalid("ignores `suffix`".to_owned())));
		assert!(own_refusal(local).await.is_err_and(|response| response.status() == StatusCode::BAD_REQUEST));
		let upstream = crate::types::error_response(StatusCode::BAD_REQUEST, "no", "invalid_request_error", "invalid_request");
		assert!(own_refusal(upstream).await.is_ok());
	}

	fn speech_input_tokens() -> u64 {
		let body = serde_json::to_vec(&serde_json::json!({"model": "m", "input": "hi"})).unwrap_or_default();
		TokenEstimate::input_for_bytes(body.len() as u64)
	}

	#[test]
	fn every_inference_route_is_found_by_its_path() {
		for route in GatewayRoute::INFERENCE {
			assert_eq!(GatewayRoute::for_path(&format!("/openai/v1{}", route.path)).usage_type, route.usage_type);
		}
		assert_eq!(GatewayRoute::for_path("/openai/v1/audio/translations").usage_type, "gateway.translations");
		assert_eq!(GatewayRoute::for_path("/openai/v1/unknown").usage_type, GatewayRoute::CHAT.usage_type);
		assert!(GatewayRoute::CHAT.accepts_presets() && GatewayRoute::RESPONSES.accepts_presets());
		assert!(GatewayRoute::INFERENCE[2..].iter().all(|route| !route.accepts_presets()));
		assert_eq!(GatewayRoute::for_path("/openai/v1/responses/input_tokens").usage_type, "gateway.input_tokens");
		for (path, usage_type) in [
			("/openai/v1/responses", "gateway.responses"),
			("/openai/v1/responses/resp_1", "gateway.stored_responses"),
			("/openai/v1/responses/resp_1/cancel", "gateway.stored_responses"),
			("/openai/v1/conversations", "gateway.conversations"),
			("/openai/v1/videos", "gateway.videos"),
			("/openai/v1/videos/video_1/content", "gateway.video_jobs"),
			("/openai/v1/conversations/conv_1/items", "gateway.conversations"),
		] {
			assert_eq!(GatewayRoute::for_path(path).usage_type, usage_type);
		}
		assert_eq!(GatewayRoute::for_path("/openai/v1/responses/input_tokens").class, GatewayRouteClass::Utility);
		assert_eq!(GatewayRoute::for_path("/anthropic/v1/messages/count_tokens").class, GatewayRouteClass::Utility);
		assert!(GatewayRoute::INPUT_TOKENS.accepts_presets() && !GatewayRoute::COUNT_TOKENS.accepts_presets());
	}
}

#[cfg(test)]
mod forms {
	use super::support::TestResult;
	use crate::types::GatewayForm;
	use ::axum::Router;
	use ::axum::body::{Body, to_bytes};
	use ::axum::extract::{DefaultBodyLimit, Request};
	use ::axum::routing::post;
	use serde_json::json;
	use tower::ServiceExt;

	const BOUNDARY: &str = "test-boundary";

	fn form_body(audio: &[u8]) -> Vec<u8> {
		let text = |name: &str, value: &str| format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n");
		let mut body = [text("model", "Whisper"), text("include[]", "logprobs"), text("include[]", "segments")].concat().into_bytes();
		body.extend_from_slice(format!("--{BOUNDARY}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"speech.mp3\"\r\nContent-Type: audio/mpeg\r\n\r\n").as_bytes());
		body.extend_from_slice(audio);
		body.extend_from_slice(format!("\r\n--{BOUNDARY}--\r\n").as_bytes());
		body
	}

	fn form_request(audio: &[u8]) -> TestResult<Request> {
		Ok(::axum::http::Request::builder()
			.method("POST")
			.uri("/")
			.header("content-type", format!("multipart/form-data; boundary={BOUNDARY}"))
			.body(Body::from(form_body(audio)))?)
	}

	#[tokio::test]
	async fn a_form_keeps_its_files_and_gets_the_resolved_model() -> TestResult {
		let mut form = GatewayForm::read(form_request(b"AUDIO")?).await?;
		assert_eq!(form.text("model").as_deref(), Some("Whisper"));
		assert_eq!(form.files(&["file"]), (1, 5));
		let fields = form.fields(&["file"]);
		assert_eq!(fields.get("include[]"), Some(&json!(["logprobs", "segments"])));
		assert!(!fields.contains_key("file"));

		form.set_text("model", "openai/whisper-1");
		let mut multipart = form.multipart().await?;
		let mut parts = Vec::new();
		while let Some(field) = multipart.next_field().await? {
			let name = field.name().unwrap_or_default().to_owned();
			let file_name = field.file_name().map(str::to_owned);
			let content_type = field.content_type().map(str::to_owned);
			parts.push((name, file_name, content_type, String::from_utf8_lossy(&field.bytes().await?).into_owned()));
		}
		let text = |name: &str, value: &str| (name.to_owned(), None, None, value.to_owned());
		assert_eq!(
			parts,
			[
				text("include[]", "logprobs"),
				text("include[]", "segments"),
				("file".to_owned(), Some("speech.mp3".to_owned()), Some("audio/mpeg".to_owned()), "AUDIO".to_owned()),
				text("model", "openai/whisper-1"),
			]
		);
		Ok(())
	}

	#[tokio::test]
	async fn a_rebuilt_form_keeps_the_routes_body_limit() -> TestResult {
		let handler = |request: Request| async move {
			let Ok(form) = GatewayForm::read(request).await else {
				return "read failed".to_owned();
			};
			let Ok(mut multipart) = form.multipart().await else {
				return "rebuild failed".to_owned();
			};
			let mut audio = 0;
			while let Ok(Some(field)) = multipart.next_field().await {
				let is_file = field.name() == Some("file");
				match field.bytes().await {
					Ok(bytes) if is_file => audio = bytes.len(),
					Ok(_) => {}
					Err(_) => return "too large".to_owned(),
				}
			}
			audio.to_string()
		};
		let router = Router::new().route("/", post(handler)).layer(DefaultBodyLimit::max(8 * 1024 * 1024));
		let audio = vec![7_u8; 3 * 1024 * 1024];
		let response = router.oneshot(form_request(&audio)?).await?;
		let body = to_bytes(response.into_body(), 100).await?;
		assert_eq!(String::from_utf8_lossy(&body), audio.len().to_string());
		Ok(())
	}

	#[tokio::test]
	async fn a_request_that_is_not_a_form_is_refused() -> TestResult {
		let request = ::axum::http::Request::builder().method("POST").uri("/").header("content-type", "application/json").body(Body::from("{}"))?;
		let refused = GatewayForm::read(request).await.err().ok_or("a JSON body is not a form")?;
		assert!(refused.status.is_client_error());
		Ok(())
	}
}

#[cfg(test)]
mod opening_errors {
	use crate::routes::gateway::media::opening_error;
	use axum::body::{Body, to_bytes};
	use axum::http::{StatusCode, header::CONTENT_TYPE};
	use axum::response::Response;

	fn stream(chunks: &[&'static str]) -> Result<Response, axum::http::Error> {
		let chunks: Vec<Result<&'static str, std::io::Error>> = chunks.iter().map(|chunk| Ok(*chunk)).collect();
		Response::builder().header(CONTENT_TYPE, "text/event-stream").body(Body::from_stream(futures_util::stream::iter(chunks)))
	}

	#[tokio::test]
	async fn a_stream_that_opens_with_an_error_is_a_failed_attempt() -> Result<(), Box<dyn std::error::Error>> {
		for (error, status) in [(r#"{"code": 429}"#, 429), (r#"{"code": "503"}"#, 503), (r#"{"message": "x"}"#, 502), (r#"{"code": 200}"#, 502)] {
			let event: &'static str = Box::leak(format!("\"error\": {error}}}\r\n\r\n").into_boxed_str());
			let response = opening_error(stream(&[": wait\n\nda", "ta: {", event])?).await;
			assert_eq!(response.status().as_u16(), status);
			let body: serde_json::Value = serde_json::from_slice(&to_bytes(response.into_body(), 1024).await?)?;
			assert!(body["error"].is_object());
		}
		Ok(())
	}

	#[tokio::test]
	async fn any_other_stream_is_relayed_unchanged() -> Result<(), Box<dyn std::error::Error>> {
		for chunks in [&["data: {\"choices\": []", "}\n\n", "data: {\"error\": {\"code\": 429}}\n\n"][..], &["data: [DONE]\n\n"], &["data: {\"error\": null}\n\n"], &["no event"], &[]] {
			let response = opening_error(stream(chunks)?).await;
			assert_eq!(response.status(), StatusCode::OK);
			assert_eq!(to_bytes(response.into_body(), 1024).await?, chunks.concat().as_bytes());
		}
		Ok(())
	}
}

#[cfg(test)]
mod authentication {
	use super::support::*;
	use crate::types::*;
	use serde_json::json;
	use sqlx::PgPool;

	#[sqlx::test(migrations = "./migrations")]
	async fn bearer_key_authenticates_and_updates_last_used(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (key_id, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read", "inference:write"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		assert_eq!(context.key_id, key_id);
		assert_eq!(context.user_id, Some(user_id));
		assert!(context.allows("inference:write"));
		let last_used: Option<chrono::DateTime<chrono::Utc>> = sqlx::query_scalar("SELECT last_used_at FROM gateway_api_keys WHERE id = $1")
			.bind(key_id)
			.fetch_one(&pool)
			.await?;
		assert!(last_used.is_some());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_wrong_secret_does_not_cache_the_key_or_skip_its_first_use(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (key_id, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read", "inference:write"])).await?;
		let cache = GatewayCache::with_ttl(std::time::Duration::from_secs(60));
		let mut wrong = token.clone();
		let last = wrong.pop().ok_or("empty token")?;
		wrong.push(if last == 'a' { 'b' } else { 'a' });
		assert!(GatewayCredential::authenticate_with_owner_cached(&pool, &cache, &wrong).await.is_err());
		assert!(cache.get_credential(&key_id).is_none());
		GatewayCredential::authenticate_with_owner_cached(&pool, &cache, &token).await.map_err(|failure| failure.error)?;
		let last_used: Option<chrono::DateTime<chrono::Utc>> = sqlx::query_scalar("SELECT last_used_at FROM gateway_api_keys WHERE id = $1")
			.bind(key_id)
			.fetch_one(&pool)
			.await?;
		assert!(last_used.is_some());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn disabled_keys_fail_authentication(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (key_id, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		sqlx::query("UPDATE gateway_api_keys SET is_enabled = false WHERE id = $1")
			.bind(key_id)
			.execute(&pool)
			.await?;
		assert!(matches!(GatewayCredential::authenticate(&pool, &token).await, Err(GatewayAuthError::Invalid)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn key_whose_user_left_the_team_is_rejected(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Leaving Team", false).await?;
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:read"])).await?;
		assert!(GatewayCredential::authenticate(&pool, &token).await.is_ok());
		sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2")
			.bind(team_id)
			.bind(user_id)
			.execute(&pool)
			.await?;
		assert!(matches!(GatewayCredential::authenticate(&pool, &token).await, Err(GatewayAuthError::Invalid)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn key_without_user_authenticates_as_a_service_account(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Service Team", false).await?;
		let (_, token) = insert_key(&pool, None, team_id, json!(["inference:read"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		assert_eq!(context.user_id, None);
		assert_eq!(context.team_id, team_id);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn team_rules_are_shared_by_keys_of_the_same_team_only(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Limited Team", false).await?;
		let other_team_id = create_team(&pool, user_id, "Unlimited Team", false).await?;
		let (_, first_token) = create_key(&pool, user_id, team_id, json!(["inference:read"])).await?;
		let (_, second_token) = create_key(&pool, user_id, team_id, json!(["inference:read"])).await?;
		let (_, other_token) = create_key(&pool, user_id, other_team_id, json!(["inference:read"])).await?;
		sqlx::query("INSERT INTO gateway_rate_limit_rules (team_id, route_class, metric, capacity, refill_period_seconds) VALUES ($1, 'inference', 'requests', 5, 60)")
			.bind(team_id)
			.execute(&pool)
			.await?;
		let first = GatewayCredential::authenticate(&pool, &first_token).await?;
		let second = GatewayCredential::authenticate(&pool, &second_token).await?;
		let other = GatewayCredential::authenticate(&pool, &other_token).await?;
		assert_eq!(first.team_id, second.team_id);
		assert_eq!(first.policy.team_rules.len(), 1);
		assert_eq!(second.policy.team_rules.len(), 1);
		assert_eq!(first.policy.team_rules[0].id, second.policy.team_rules[0].id);
		assert_ne!(first.team_id, other.team_id);
		assert!(other.policy.team_rules.is_empty());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn invalid_revoked_and_expired_keys_are_rejected(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (key_id, token) = create_key_in_new_team(&pool, user_id, json!(["inference:write"])).await?;
		assert!(matches!(
			GatewayCredential::authenticate(&pool, "oxc_00000000000000000000000000000000_abcdefghijklmnopqrstuvwxyz012345").await,
			Err(GatewayAuthError::Invalid)
		));
		sqlx::query("UPDATE gateway_api_keys SET revoked_at = NOW() WHERE id = $1")
			.bind(key_id)
			.execute(&pool)
			.await?;
		assert!(matches!(GatewayCredential::authenticate(&pool, &token).await, Err(GatewayAuthError::Invalid)));
		sqlx::query("UPDATE gateway_api_keys SET revoked_at = NULL, expires_at = NOW() - INTERVAL '1 second' WHERE id = $1")
			.bind(key_id)
			.execute(&pool)
			.await?;
		assert!(matches!(GatewayCredential::authenticate(&pool, &token).await, Err(GatewayAuthError::Invalid)));
		Ok(())
	}
}

#[cfg(test)]
mod models {
	use super::support::*;
	use crate::types::*;
	use serde_json::json;
	use sqlx::PgPool;

	#[sqlx::test(migrations = "./migrations")]
	async fn model_listing_respects_team_policy(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Gateway Team", false).await?;
		let (provider_id, visible_id) = create_provider_model(&pool, "Gateway Provider", "visible").await?;
		sqlx::query("INSERT INTO models (provider_id, model_id, display_name, is_enabled) VALUES ($1, 'hidden', 'Hidden', true)")
			.bind(provider_id)
			.execute(&pool)
			.await?;
		sqlx::query("INSERT INTO team_model_access (team_id, model_id) VALUES ($1, $2)")
			.bind(team_id)
			.bind(visible_id)
			.execute(&pool)
			.await?;
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:read"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		let models = GatewayProviderModel::list_for_context(&pool, &context).await?;
		assert_eq!(models.len(), 1);
		assert_eq!(models[0].id, "gateway provider/visible");
		assert!(GatewayProviderModel::resolve_accessible(&pool, &context, "gateway provider/visible").await?.is_some());
		assert!(GatewayProviderModel::resolve_accessible(&pool, &context, "gateway provider/hidden").await?.is_none());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn provider_prefixed_stored_ids_are_listed_once_and_resolve_in_both_forms(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Prefixed Team", true).await?;
		let (_, model_id) = create_provider_model(&pool, "OpenAI", "openai/gpt-4.1-nano").await?;
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:read"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		let models = GatewayProviderModel::list_for_context(&pool, &context).await?;
		assert_eq!(models.len(), 1);
		assert_eq!(models[0].id, "openai/gpt-4.1-nano");
		for requested in ["openai/gpt-4.1-nano", "OpenAI/openai/gpt-4.1-nano", "openai/openai/gpt-4.1-nano"] {
			assert_eq!(GatewayProviderModel::resolve_accessible(&pool, &context, requested).await?, Some(model_id), "{requested}");
		}
		let inference = GatewayProviderModel::resolve_inference(&pool, &context, "openai/openai/gpt-4.1-nano").await?;
		assert_eq!(inference.engine_model_id, "openai/gpt-4.1-nano");
		assert!(GatewayProviderModel::resolve_accessible(&pool, &context, "gpt-4.1-nano").await?.is_none());
		let teams = GatewayTeamResponse::list_for_user(&pool, &user_id).await?;
		assert_eq!(teams[0].models, vec!["openai/gpt-4.1-nano".to_string()]);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_moderation_without_a_model_runs_on_the_default_of_a_usable_provider(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Moderation Team", true).await?;
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:write"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		assert!(GatewayProviderModel::default_moderations(&pool, &context).await?.is_empty());
		let (compatible, _) = create_provider_model(&pool, "Azure", "azure/omni-moderation-latest").await?;
		sqlx::query("UPDATE providers SET kind = 'OPENAI_COMPAT' WHERE id = $1").bind(compatible).execute(&pool).await?;
		let (_, own) = create_provider_model(&pool, "OpenAI", "openai/omni-moderation-latest").await?;
		let models = GatewayProviderModel::default_moderations(&pool, &context).await?;
		assert_eq!(models.iter().map(|(provider, _)| provider.as_str()).collect::<Vec<_>>(), ["OpenAI", "Azure"]);
		assert_eq!(GatewayProviderModel::resolve_accessible(&pool, &context, &models[0].1).await?, Some(own));
		assert_eq!(models[0].1, "openai/omni-moderation-latest", "a gateway model of that ID wins");
		create_provider_model(&pool, "Aggregator", "aggregator/openai/omni-moderation-latest").await?;
		create_provider_model(&pool, "Bare", "omni-moderation-latest").await?;
		sqlx::query("UPDATE providers SET kind = 'OPENAI', base_url = CASE name WHEN 'OpenAI' THEN 'https://eu.api.openai.com/v1' WHEN 'Aggregator' THEN 'https://api.openai.com.example.net' ELSE base_url END").execute(&pool).await?;
		let models = GatewayProviderModel::default_moderations(&pool, &context).await?;
		assert_eq!(models.iter().map(|(provider, _)| provider.as_str()).collect::<Vec<_>>(), ["OpenAI", "Aggregator", "Azure", "Bare"]);
		for (_, model) in &models {
			assert!(GatewayProviderModel::resolve_accessible(&pool, &context, model).await?.is_some(), "{model}");
		}
		Ok(())
	}

	#[test]
	fn free_standing_model_types_come_from_their_capability() {
		for (capability, output, expected) in [("MODERATION", "TEXT", "moderation"), ("OCR", "TEXT", "ocr"), ("VIDEO_GENERATION", "VIDEO", "video")] {
			assert_eq!(model_type(&[capability.to_owned()], &[output.to_owned()]), expected);
		}
	}

	#[test]
	fn listed_models_carry_their_omniference_type() {
		let codes = |codes: &[&str]| codes.iter().map(ToString::to_string).collect::<Vec<String>>();
		assert_eq!(model_type(&codes(&["TOOLS"]), &codes(&["TEXT"])), "chat");
		assert_eq!(model_type(&[], &[]), "chat");
		assert_eq!(model_type(&codes(&["EMBEDDINGS"]), &codes(&["EMBEDDINGS"])), "embedding");
		assert_eq!(model_type(&codes(&["SPEECH_TO_TEXT"]), &codes(&["TEXT"])), "transcription");
		assert_eq!(model_type(&codes(&["TEXT_TO_SPEECH"]), &codes(&["AUDIO"])), "speech");
		assert_eq!(model_type(&codes(&["IMAGE_GENERATION"]), &codes(&["IMAGE"])), "image");
		assert_eq!(model_type(&[], &codes(&["EMBEDDINGS"])), "embedding");
		assert_eq!(model_type(&[], &codes(&["IMAGE"])), "image");
		assert_eq!(model_type(&codes(&["TOOLS"]), &codes(&["TEXT", "IMAGE"])), "image");
		assert_eq!(model_type(&codes(&["IMAGE_GENERATION", "REASONING", "TOOLS"]), &codes(&["TEXT", "IMAGE"])), "image");
		assert_eq!(model_type(&codes(&["IMAGE_GENERATION", "REASONING", "TOOLS"]), &codes(&["TEXT"])), "chat");
		let listed = omniference::types::providers::OpenAIModel::from(GatewayProviderModel {
			provider_name: "OpenAI".to_string(),
			model_id: "text-embedding-3-small".to_string(),
			created_at: chrono::Utc::now(),
			capabilities: sqlx::types::Json(codes(&["EMBEDDINGS"])),
			output_modalities: sqlx::types::Json(codes(&["EMBEDDINGS"])),
		});
		assert_eq!(listed.model_type.as_deref(), Some("embedding"));
		assert_eq!(listed.capabilities, codes(&["EMBEDDINGS"]));
	}

	#[test]
	fn public_model_ids_add_the_provider_only_when_missing() {
		assert_eq!(public_model_id("OpenAI", "openai/gpt-4.1-nano"), "openai/gpt-4.1-nano");
		assert_eq!(public_model_id("Gateway Provider", "visible"), "gateway provider/visible");
		assert_eq!(public_model_id("OpenRouter", "openai/gpt-4o"), "openrouter/openai/gpt-4o");
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn key_only_sees_models_of_its_pinned_team(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let first_team = create_team(&pool, user_id, "First Gateway Team", false).await?;
		let second_team = create_team(&pool, user_id, "Second Gateway Team", false).await?;
		let (provider_id, shared_id) = create_provider_model(&pool, "Shared Provider", "shared").await?;
		let other_id: uuid::Uuid = sqlx::query_scalar("INSERT INTO models (provider_id, model_id, display_name, is_enabled) VALUES ($1, 'other', 'Other', true) RETURNING id")
			.bind(provider_id)
			.fetch_one(&pool)
			.await?;
		for (team_id, model_id) in [(first_team, shared_id), (second_team, shared_id), (second_team, other_id)] {
			sqlx::query("INSERT INTO team_model_access (team_id, model_id) VALUES ($1, $2)")
				.bind(team_id)
				.bind(model_id)
				.execute(&pool)
				.await?;
		}
		let (_, token) = create_key(&pool, user_id, first_team, json!(["inference:read"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		let models = GatewayProviderModel::list_for_context(&pool, &context).await?;
		assert_eq!(models.len(), 1);
		assert_eq!(GatewayProviderModel::resolve_accessible(&pool, &context, "shared provider/shared").await?, Some(shared_id));
		assert!(GatewayProviderModel::resolve_accessible(&pool, &context, "shared provider/other").await?.is_none());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn paid_inference_allows_concurrent_admission(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Postpaid Team", true).await?;
		let (_, model_id) = create_provider_model(&pool, "Postpaid Provider", "paid").await?;
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:write"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		let ledger = BudgetLedger::spawn();
		let first = GatewayProviderModel::resolve_inference(&pool, &context, "postpaid provider/paid").await?;
		let first = GatewayProviderModel::authorize_inference(&pool, &ledger, &context, first, TokenEstimate::default()).await?;
		let second = GatewayProviderModel::resolve_inference(&pool, &context, "postpaid provider/paid").await?;
		let second = GatewayProviderModel::authorize_inference(&pool, &ledger, &context, second, TokenEstimate::default()).await?;
		assert_eq!(first.model_id, model_id);
		assert_eq!(second.model_id, model_id);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn key_only_uses_its_pinned_team_policy(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let pinned_team_id = create_team(&pool, user_id, "Pinned Team", false).await?;
		create_team(&pool, user_id, "Other Team", true).await?;
		create_provider_model(&pool, "Scoped Provider", "scoped").await?;
		let (_, token) = create_key(&pool, user_id, pinned_team_id, json!(["inference:read"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;
		assert!(GatewayProviderModel::list_for_context(&pool, &context).await?.is_empty());
		assert!(GatewayProviderModel::resolve_accessible(&pool, &context, "scoped provider/scoped").await?.is_none());
		Ok(())
	}
}

#[cfg(test)]
mod http {
	use super::support::*;
	use crate::types::*;
	use ::axum::Router;
	use ::axum::body::{Body, to_bytes};
	use ::axum::http::Request;
	use ::axum::response::Response;
	use serde_json::{Value, json};
	use sqlx::PgPool;
	use std::sync::Arc;
	use tower::ServiceExt;

	const MODELS_PATH: &str = "/openai/v1/models";

	async fn router(pool: PgPool) -> TestResult<(Router, Arc<JobState>)> {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let state = job_state(pool);
		Ok((crate::routes::build_router(Arc::clone(&state)), state))
	}

	async fn send(router: &Router, method: &str, path: &str, token: Option<&str>) -> TestResult<Response> {
		let mut request = Request::builder().method(method).uri(path);
		if let Some(token) = token {
			request = request.header("authorization", format!("Bearer {token}"));
		}
		Ok(router.clone().oneshot(request.body(Body::empty())?).await?)
	}

	async fn json_body(response: Response) -> TestResult<Value> {
		Ok(serde_json::from_slice(&to_bytes(response.into_body(), 10000).await?)?)
	}

	async fn assert_error(response: Response, status: u16) -> TestResult<Value> {
		assert_eq!(response.status().as_u16(), status);
		assert!(response.headers().contains_key("x-request-id"));
		assert!(!response.headers().contains_key("request-id"));
		let value = json_body(response).await?;
		assert!(value["error"]["message"].is_string());
		Ok(value)
	}

	fn assert_request_limit_headers(response: &Response) {
		for header in ["x-ratelimit-limit-requests", "x-ratelimit-remaining-requests", "x-ratelimit-reset-requests"] {
			assert!(response.headers().contains_key(header));
		}
		assert!(!response.headers().contains_key("x-ratelimit-limit-tokens"));
		assert!(!response.headers().contains_key("x-oxide-concurrent-limit"));
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn missing_credentials_return_unauthorized(pool: PgPool) -> TestResult {
		let (router, _) = router(pool).await?;
		let response = send(&router, "GET", MODELS_PATH, None).await?;
		assert_error(response, 401).await?;
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn missing_scope_returns_forbidden(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (_, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let (router, _) = router(pool).await?;
		let response = send(&router, "POST", "/openai/v1/chat/completions", Some(&token)).await?;
		assert_error(response, 403).await?;
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn unknown_route_returns_not_found(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (_, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let (router, _) = router(pool).await?;
		let response = send(&router, "GET", "/openai/v1/absent", Some(&token)).await?;
		assert_error(response, 404).await?;
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn utility_request_limit_reports_headers_then_rejects(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (key_id, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		sqlx::query("INSERT INTO gateway_rate_limit_rules (api_key_id, route_class, metric, capacity, refill_period_seconds) VALUES ($1, 'utility', 'requests', 1, 60)")
			.bind(key_id)
			.execute(&pool)
			.await?;
		let (router, _) = router(pool).await?;
		let allowed = send(&router, "GET", MODELS_PATH, Some(&token)).await?;
		assert_eq!(allowed.status().as_u16(), 200);
		assert!(allowed.headers().contains_key("x-request-id"));
		assert_request_limit_headers(&allowed);
		let limited = send(&router, "GET", MODELS_PATH, Some(&token)).await?;
		assert_request_limit_headers(&limited);
		assert!(limited.headers().contains_key("retry-after"));
		let value = assert_error(limited, 429).await?;
		assert_eq!(value["error"]["type"], "rate_limit_error");
		assert_eq!(value["error"]["code"], "requests_limit_exceeded");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn unavailable_database_returns_server_error(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (_, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let (router, state) = router(pool).await?;
		state.db.close().await;
		let response = send(&router, "GET", MODELS_PATH, Some(&token)).await?;
		assert_error(response, 500).await?;
		Ok(())
	}

	async fn post(router: &Router, path: &str, token: &str, (content_type, body): (&str, Vec<u8>)) -> TestResult<Response> {
		let request = Request::builder()
			.method("POST")
			.uri(path)
			.header("authorization", format!("Bearer {token}"))
			.header("content-type", content_type)
			.body(Body::from(body))?;
		Ok(router.clone().oneshot(request).await?)
	}

	fn json_request(body: &Value) -> (&'static str, Vec<u8>) {
		("application/json", body.to_string().into_bytes())
	}

	fn audio_form(model: &str, audio_bytes: usize) -> (&'static str, Vec<u8>) {
		let mut body = format!("--b\r\nContent-Disposition: form-data; name=\"model\"\r\n\r\n{model}\r\n--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.mp3\"\r\nContent-Type: audio/mpeg\r\n\r\n").into_bytes();
		body.resize(body.len() + audio_bytes, 0);
		body.extend_from_slice(b"\r\n--b--\r\n");
		("multipart/form-data; boundary=b", body)
	}

	async fn logged(pool: &PgPool) -> TestResult<Vec<(String, Option<i32>, String)>> {
		Ok(sqlx::query_as("SELECT request_type, status_code, public_model_id FROM gateway_request_logs ORDER BY request_type").fetch_all(pool).await?)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn models_can_be_filtered_by_type(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Typed Team", true).await?;
		let (provider_id, _) = create_provider_model(&pool, "Typed", "chatty").await?;
		sqlx::query("INSERT INTO models (provider_id, model_id, display_name, capabilities, output_modalities, is_enabled) VALUES ($1, 'embedder', 'Embedder', '[\"EMBEDDINGS\"]', '[\"EMBEDDINGS\"]', true)")
			.bind(provider_id)
			.execute(&pool)
			.await?;
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:read"])).await?;
		let (router, _) = router(pool).await?;
		let ids = |value: Value| value["data"].as_array().map(|models| models.iter().map(|model| model["id"].to_string()).collect::<Vec<String>>()).unwrap_or_default();

		let embeddings = send(&router, "GET", "/openai/v1/models?type=embedding", Some(&token)).await?;
		assert_eq!(embeddings.status().as_u16(), 200);
		assert_eq!(ids(json_body(embeddings).await?), ["\"typed/embedder\""]);
		let chat = send(&router, "GET", "/openai/v1/models?type=chat", Some(&token)).await?;
		assert_eq!(ids(json_body(chat).await?), ["\"typed/chatty\""]);
		let all = send(&router, "GET", MODELS_PATH, Some(&token)).await?;
		assert_eq!(ids(json_body(all).await?).len(), 2);
		let unknown = send(&router, "GET", "/openai/v1/models?type=hologram", Some(&token)).await?;
		let unknown = assert_error(unknown, 400).await?;
		assert_eq!(unknown["error"]["code"], "invalid_type");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn non_chat_routes_check_the_model_before_calling_the_provider(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (_, token) = create_key_in_new_team(&pool, user_id, json!(["inference:write"])).await?;
		let (router, _) = router(pool.clone()).await?;

		let missing = post(&router, "/openai/v1/embeddings", &token, json_request(&json!({"input": "hello"}))).await?;
		assert_eq!(assert_error(missing, 400).await?["error"]["code"], "missing_required_parameter");
		let not_a_form = post(&router, "/openai/v1/audio/transcriptions", &token, json_request(&json!({"model": "absent/model"}))).await?;
		assert_eq!(assert_error(not_a_form, 400).await?["error"]["code"], "invalid_request_body");
		assert!(logged(&pool).await?.is_empty());

		let requests = [
			("/openai/v1/embeddings", json_request(&json!({"model": "absent/model", "input": "hello"}))),
			("/openai/v1/rerank", json_request(&json!({"model": "absent/model", "query": "q", "documents": ["a"]}))),
			("/openai/v1/ocr", json_request(&json!({"model": "absent/model", "document": {"type": "document_url", "document_url": "data:application/pdf;base64,JVBE"}}))),
			("/openai/v1/completions", json_request(&json!({"model": "absent/model", "prompt": "def add("}))),
			("/openai/v1/fim/completions", json_request(&json!({"model": "absent/model", "prompt": "def add(", "suffix": "return a + b"}))),
			("/openai/v1/moderations", json_request(&json!({"input": "hello"}))),
			("/openai/v1/chat/moderations", json_request(&json!({"model": "absent/model", "input": [{"role": "user", "content": "hello"}]}))),
			("/openai/v1/videos", json_request(&json!({"model": "absent/model", "prompt": "a cat"}))),
			("/openai/v1/decisions", json_request(&json!({"model": "absent/model", "input": "hi", "questions": []}))),
			("/openai/v1/systemone", json_request(&json!({"model": "absent/model", "state": "hi", "questions": {}}))),
			("/openai/v1/images/generations", json_request(&json!({"model": "absent/model", "prompt": "a cat"}))),
			("/openai/v1/audio/speech", json_request(&json!({"model": "absent/model", "input": "hi", "voice": "alloy"}))),
			("/openai/v1/audio/transcriptions", audio_form("absent/model", 16)),
			("/openai/v1/audio/translations", audio_form("absent/model", 3 * 1024 * 1024)),
		];
		for (path, body) in requests {
			let response = post(&router, path, &token, body).await?;
			assert_eq!(assert_error(response, 404).await?["error"]["code"], "model_not_found", "{path}");
		}
		let types: Vec<String> = logged(&pool).await?.into_iter().map(|(request_type, status, model)| format!("{request_type} {status:?} {model}")).collect();
		assert_eq!(
			types,
			[
				"gateway.chat_moderations Some(404) absent/model",
				"gateway.completions Some(404) absent/model",
				"gateway.decisions Some(404) absent/model",
				"gateway.embeddings Some(404) absent/model",
				"gateway.fim Some(404) absent/model",
				"gateway.image_generations Some(404) absent/model",
				"gateway.moderations Some(404) omni-moderation-latest",
				"gateway.ocr Some(404) absent/model",
				"gateway.rerank Some(404) absent/model",
				"gateway.speech Some(404) absent/model",
				"gateway.systemone Some(404) absent/model",
				"gateway.transcriptions Some(404) absent/model",
				"gateway.translations Some(404) absent/model",
				"gateway.videos Some(404) absent/model",
			]
		);
		Ok(())
	}

	async fn anthropic(router: &Router, method: &str, path: &str, api_key: Option<&str>, body: Option<&Value>) -> TestResult<(u16, Value)> {
		let mut request = Request::builder().method(method).uri(path).header("content-type", "application/json").header("anthropic-version", "2023-06-01");
		if let Some(api_key) = api_key {
			request = request.header("x-api-key", api_key);
		}
		let response = router.clone().oneshot(request.body(body.map_or_else(Body::empty, |body| Body::from(body.to_string())))?).await?;
		let status = response.status().as_u16();
		assert!(response.headers().contains_key("x-request-id"));
		Ok((status, json_body(response).await?))
	}

	fn anthropic_error(body: &Value) -> &str {
		assert_eq!(body["type"], "error", "{body}");
		assert!(body["error"]["message"].is_string(), "{body}");
		body["error"]["type"].as_str().unwrap_or_default()
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn anthropic_messages_take_x_api_key_and_answer_anthropic_errors(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (_, reader) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let (_, writer) = create_key_in_new_team(&pool, user_id, json!(["inference:write"])).await?;
		let (router, _) = router(pool.clone()).await?;
		let message = json!({"model": "absent/model", "max_tokens": 16, "messages": [{"role": "user", "content": "hi"}]});

		let (status, body) = anthropic(&router, "POST", "/anthropic/v1/messages", None, Some(&message)).await?;
		assert_eq!((status, anthropic_error(&body)), (401, "authentication_error"));
		let (status, body) = anthropic(&router, "POST", "/anthropic/v1/messages", Some(&reader), Some(&message)).await?;
		assert_eq!((status, anthropic_error(&body)), (403, "permission_error"));
		let (status, body) = anthropic(&router, "POST", "/anthropic/v1/messages", Some(&writer), Some(&json!({"max_tokens": 16, "messages": []}))).await?;
		assert_eq!((status, anthropic_error(&body)), (400, "invalid_request_error"));
		let (status, body) = anthropic(&router, "POST", "/anthropic/v1/messages", Some(&writer), Some(&message)).await?;
		assert_eq!((status, anthropic_error(&body)), (404, "not_found_error"));
		let (status, body) = anthropic(&router, "GET", "/anthropic/v1/absent", Some(&reader), None).await?;
		assert_eq!((status, anthropic_error(&body)), (404, "not_found_error"));

		let (status, body) = anthropic(&router, "GET", "/anthropic/v1/models", Some(&reader), None).await?;
		assert_eq!(status, 200);
		assert_eq!((body["data"].as_array().map(Vec::len), &body["has_more"]), (Some(0), &json!(false)));
		let logged: Vec<_> = logged(&pool).await?.into_iter().map(|(request_type, status, _)| (request_type, status)).collect();
		assert_eq!(logged, [("gateway.messages".to_owned(), Some(403)), ("gateway.messages".to_owned(), Some(404))]);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn token_counting_checks_the_key_and_model_and_is_never_logged(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (_, reader) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let (_, writer) = create_key_in_new_team(&pool, user_id, json!(["inference:write"])).await?;
		let (router, _) = router(pool.clone()).await?;
		let (path, body) = ("/openai/v1/responses/input_tokens", json!({"model": "absent/model", "input": "hi"}));
		let forbidden = post(&router, path, &reader, json_request(&body)).await?;
		assert_error(forbidden, 403).await?;
		let missing = post(&router, path, &writer, json_request(&json!({"input": "hi"}))).await?;
		assert_eq!(assert_error(missing, 400).await?["error"]["code"], "missing_required_parameter");
		let absent = post(&router, path, &writer, json_request(&body)).await?;
		assert_eq!(assert_error(absent, 404).await?["error"]["code"], "model_not_found");

		let (path, body) = ("/anthropic/v1/messages/count_tokens", json!({"model": "absent/model", "messages": [{"role": "user", "content": "hi"}]}));
		let (status, answer) = anthropic(&router, "POST", path, Some(&writer), Some(&body)).await?;
		assert_eq!((status, anthropic_error(&answer)), (404, "not_found_error"));
		assert!(logged(&pool).await?.is_empty());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn stored_objects_of_others_do_not_exist_for_a_key(pool: PgPool) -> TestResult {
		let owner = create_user(&pool).await?;
		let other = insert_user(&pool, "other").await?;
		let (key_id, _) = create_key_in_new_team(&pool, owner, json!(["inference:write"])).await?;
		let (_, token) = create_key_in_new_team(&pool, other, json!(["inference:write"])).await?;
		let (provider_id, _) = create_provider_model(&pool, "Keeper", "m").await?;
		for (kind, id) in [(ObjectKind::Response, "resp_1"), (ObjectKind::Conversation, "conv_1"), (ObjectKind::Video, "video_1")] {
			ProviderObject::insert(&pool, (kind, id), &provider_id, &key_id, None).await?;
		}
		let (router, _) = router(pool.clone()).await?;
		for (method, path) in [
			("GET", "/openai/v1/responses/resp_1"),
			("DELETE", "/openai/v1/responses/resp_1"),
			("POST", "/openai/v1/responses/resp_1/cancel"),
			("GET", "/openai/v1/responses/resp_1/input_items"),
			("GET", "/openai/v1/conversations/conv_1"),
			("DELETE", "/openai/v1/conversations/conv_1/items/msg_1"),
			("GET", "/openai/v1/responses/resp_unknown"),
			("GET", "/openai/v1/videos/video_1"),
			("GET", "/openai/v1/videos/video_1/content"),
		] {
			let response = send(&router, method, path, Some(&token)).await?;
			assert_eq!(assert_error(response, 404).await?["error"]["code"], "not_found", "{method} {path}");
		}
		for body in [json!({"model": "keeper/m", "input": "hi", "previous_response_id": "resp_1"}), json!({"model": "keeper/m", "input": "hi", "conversation": "conv_1"})] {
			let response = post(&router, "/openai/v1/responses", &token, json_request(&body)).await?;
			assert_eq!(assert_error(response, 404).await?["error"]["code"], "not_found");
		}
		let created = post(&router, "/openai/v1/conversations", &token, json_request(&json!({}))).await?;
		assert_eq!(assert_error(created, 400).await?["error"]["code"], "provider_required");
		let broken = post(&router, "/openai/v1/conversations", &token, ("application/json", b"{".to_vec())).await?;
		assert_eq!(assert_error(broken, 400).await?["error"]["code"], "invalid_request_body");
		assert!(logged(&pool).await?.is_empty());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_conversation_is_not_continued_by_a_model_of_another_provider(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Everything", true).await?;
		let (key_id, token) = create_key(&pool, user_id, team_id, json!(["inference:write"])).await?;
		let (provider_id, _) = create_provider_model(&pool, "Keeper", "m").await?;
		create_provider_model(&pool, "Other", "n").await?;
		ProviderObject::insert(&pool, (ObjectKind::Conversation, "conv_1"), &provider_id, &key_id, None).await?;
		let (router, _) = router(pool.clone()).await?;
		let body = json!({"model": "other/n", "input": "hi", "conversation": "conv_1"});
		for path in ["/openai/v1/responses", "/openai/v1/responses/input_tokens"] {
			let response = post(&router, path, &token, json_request(&body)).await?;
			assert_eq!(assert_error(response, 400).await?["error"]["code"], "object_at_other_provider", "{path}");
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_rejected_key_is_logged_under_the_route_it_called(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let (_, token) = create_key_in_new_team(&pool, user_id, json!(["inference:read"])).await?;
		let (router, _) = router(pool.clone()).await?;
		let response = post(&router, "/openai/v1/audio/speech", &token, json_request(&json!({"model": "any/model", "input": "hi"}))).await?;
		assert_error(response, 403).await?;
		assert_eq!(logged(&pool).await?, [("gateway.speech".to_owned(), Some(403), String::new())]);
		Ok(())
	}

	#[tokio::test(start_paused = true)]
	async fn all_success_headers_are_attached_for_the_binding_rules() -> TestResult {
		let limiter = GatewayLimiter::spawn();
		let mut request = request();
		request.tokens = 10;
		Arc::make_mut(&mut request.policy).team_concurrency = Some(2);
		Arc::make_mut(&mut request.policy).team_rules = vec![
			rule(11, GatewayRuleMetric::Requests, 2, 60),
			rule(10, GatewayRuleMetric::Requests, 2, 120),
			rule(12, GatewayRuleMetric::Tokens, 100, 60),
		];
		let admission = limiter.admit(request).await?;
		assert_eq!(admission.snapshot.requests.as_ref().map(|value| value.rule_id), Some(uuid::Uuid::from_u128(10)));
		let response = crate::utils::gateway_limits::finish(admission, Response::new(Body::from("ok")));
		for header in [
			"x-ratelimit-limit-requests",
			"x-ratelimit-remaining-requests",
			"x-ratelimit-reset-requests",
			"x-ratelimit-limit-tokens",
			"x-ratelimit-remaining-tokens",
			"x-ratelimit-reset-tokens",
			"x-oxide-concurrent-limit",
			"x-oxide-concurrent-remaining",
		] {
			assert!(response.headers().contains_key(header));
		}
		assert_eq!(response.headers()["x-ratelimit-remaining-tokens"], "90");
		assert_eq!(response.headers()["x-oxide-concurrent-remaining"], "1");
		assert!(!response.headers().contains_key("retry-after"));
		Ok(())
	}
}

#[cfg(test)]
mod skins {
	use super::support::*;
	use omniference::skins::{OpenAIChatSkin, OpenAIResponsesSkin, Skin};
	use omniference::types::providers::openai::{OpenAIChatRequest, OpenAIResponsesRequestPayload};
	use serde_json::json;

	#[test]
	fn chat_skin_converts_streaming_and_non_streaming_requests() -> TestResult {
		for stream in [false, true] {
			let request: OpenAIChatRequest = serde_json::from_value(json!({
				"model": "test-model",
				"messages": [{"role": "user", "content": "hello"}],
				"stream": stream
			}))?;
			let ir = OpenAIChatSkin::external_to_ir(request, model_ref())?;
			assert_eq!(ir.stream, stream);
			assert_eq!(ir.messages.len(), 1);
			assert!(ir.openai_chat_request.is_some());
		}
		Ok(())
	}

	#[test]
	fn responses_skin_converts_streaming_and_non_streaming_requests() -> TestResult {
		for stream in [false, true] {
			let request: OpenAIResponsesRequestPayload = serde_json::from_value(json!({
				"model": "test-model",
				"input": "hello",
				"stream": stream
			}))?;
			let ir = OpenAIResponsesSkin::external_to_ir(request, model_ref())?;
			assert_eq!(ir.stream, stream);
			                        assert_eq!(ir.messages.len(), 1);
			                }
			                Ok(())
			        }
			}

			#[cfg(test)]
			mod pre_auth_limit {
				use crate::types::bearer_token_prefix;
				use axum::body::Body;
				use axum::http::Request;

				fn request_with_authorization(value: &str) -> Request<Body> {
					Request::builder().header("authorization", value).body(Body::empty()).unwrap()
				}

				#[test]
				fn extracts_key_prefix_from_oxc_bearer_token() {
					let key_id = uuid::Uuid::new_v4().simple().to_string();
					let request = request_with_authorization(&format!("Bearer oxc_{key_id}_abcdefghijklmnopqrstuvwxyz0123456789"));
					assert_eq!(bearer_token_prefix(&request), Some(format!("oxc_{key_id}")));
				}

				#[test]
				fn ignores_non_oxc_bearer_tokens() {
					let request = request_with_authorization("Bearer sk-abcdefghijklmnopqrstuvwxyz0123456789");
					assert_eq!(bearer_token_prefix(&request), None);
				}

				#[test]
				fn ignores_missing_authorization_header() {
					let request: Request<Body> = Request::builder().body(Body::empty()).unwrap();
					assert_eq!(bearer_token_prefix(&request), None);
				}
			}

			#[cfg(test)]
			mod zero_alloc_estimate_parity {
				use crate::types::gateway::estimate::{inspect_map, inspect_serializable};
				use serde_json::{Value, json};

				fn reference_has_external(value: &Value) -> bool {
					match value {
						Value::Object(map) => map.iter().any(|(key, val)| {
							if matches!(key.as_str(), "previous_response_id" | "conversation" | "prompt" | "file_id" | "image_url" | "file_data" | "file_url") {
								!val.is_null()
							} else {
								reference_has_external(val)
							}
						}),
						Value::Array(items) => items.iter().any(reference_has_external),
						_ => false,
					}
				}

				#[test]
				fn inspect_serializable_and_map_match_serde_json_to_vec_and_external_scan() {
					let cases = [
						json!({"model": "gpt-4o", "messages": [{"role": "user", "content": "Hello \"world\"\n\t\\🚀\u{0007}"}]}),
						json!({"model": "gpt-4o", "messages": [{"role": "user", "content": "mentions \"prompt\" and \"conversation\" inside string"}], "previous_response_id": null}),
						json!({"model": "gpt-4o", "input": [{"type": "input_image", "image_url": "https://example.com/a.png"}], "nested": [1, true, false, null, -42, 3.5]}),
						json!({"model": "claude", "messages": [{"role": "user", "content": [{"type": "document", "source": {"file_id": "file_123"}}]}]}),
						json!({"model": "gpt-4o", "prompt": {"id": "p_1"}, "empty_obj": {}, "empty_arr": []}),
					];
					for case in cases {
						let bytes = serde_json::to_vec(&case).unwrap();
						let expected_external = reference_has_external(&case);
						let from_ser = inspect_serializable(&case).unwrap();
						assert_eq!(from_ser.bytes as usize, bytes.len(), "byte count mismatch for {case}");
						assert_eq!(from_ser.has_external_input, expected_external, "external mismatch for {case}");
						let from_map = inspect_map(case.as_object().unwrap());
						assert_eq!(from_map.bytes as usize, bytes.len(), "map byte count mismatch for {case}");
						assert_eq!(from_map.has_external_input, expected_external, "map external mismatch for {case}");
					}
				}
			}

#[cfg(test)]
mod playground_completions {
	use super::support::*;
	use crate::routes::build_router;
	use crate::types::*;
	use ::axum::body::{Body, to_bytes};
	use ::axum::extract::ConnectInfo;
	use ::axum::http::{Request, StatusCode};
	use chrono::{Duration, Utc};
	use serde_json::json;
	use sqlx::PgPool;
	use sqlx::types::Json;
	use std::net::SocketAddr;
	use tower::ServiceExt;
	use uuid::Uuid;

	fn sample_credential(user_id: Option<Uuid>) -> GatewayCredential {
		GatewayCredential {
			key_id: Uuid::new_v4(),
			user_id,
			team_id: Uuid::new_v4(),
			secret_hash: String::new(),
			scopes: Json(vec![INFERENCE_WRITE_SCOPE.to_string()]),
			key_enabled: true,
			expires_at: None,
			revoked_at: None,
			last_used_at: None,
			is_member: true,
			owner_disabled: false,
			team_enabled: true,
			admin_disabled: false,
			team_rules: Json(Vec::new()),
			key_rules: Json(Vec::new()),
			team_concurrency: None,
			key_concurrency: None,
		}
	}

	#[test]
	fn playground_chat_request_deserializes_key_id_and_openai_payload() -> TestResult {
		let key_id = Uuid::new_v4();
		let payload: PlaygroundChatRequest = serde_json::from_value(json!({
			"key_id": key_id,
			"request": {
				"model": "openai/gpt-4o-mini",
				"messages": [{"role": "user", "content": "ping"}],
				"stream": true
			}
		}))?;
		assert_eq!(payload.key_id, key_id);
		assert_eq!(payload.request.model, "openai/gpt-4o-mini");
		assert_eq!(payload.request.stream, Some(true));
		Ok(())
	}

	#[test]
	fn credential_is_active_rejects_inactive_states() {
		let base = sample_credential(Some(Uuid::new_v4()));
		assert!(base.is_active());

		let mut non_member = base.clone();
		non_member.is_member = false;
		assert!(!non_member.is_active());

		let mut owner_disabled = base.clone();
		owner_disabled.owner_disabled = true;
		assert!(!owner_disabled.is_active());

		let mut team_disabled = base.clone();
		team_disabled.team_enabled = false;
		assert!(!team_disabled.is_active());

		let mut admin_disabled = base.clone();
		admin_disabled.admin_disabled = true;
		assert!(!admin_disabled.is_active());

		let mut key_disabled = base.clone();
		key_disabled.key_enabled = false;
		assert!(!key_disabled.is_active());

		let mut revoked = base.clone();
		revoked.revoked_at = Some(Utc::now());
		assert!(!revoked.is_active());

		let mut expired = base.clone();
		expired.expires_at = Some(Utc::now() - Duration::seconds(1));
		assert!(!expired.is_active());

		let mut future_expiry = base;
		future_expiry.expires_at = Some(Utc::now() + Duration::hours(1));
		assert!(future_expiry.is_active());
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn unauthenticated_playground_request_is_rejected_with_unauthorized(pool: PgPool) -> TestResult {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let router = build_router(job_state(pool));
		let body = serde_json::to_vec(&json!({
			"key_id": Uuid::new_v4(),
			"request": {
				"model": "openai/gpt-4o-mini",
				"messages": [{"role": "user", "content": "hi"}]
			}
		}))?;
		let request = Request::builder()
			.method("POST")
			.uri("/api/v1/developer/playground/completions")
			.header("content-type", "application/json")
			.body(Body::from(body))?;
		let response = router.oneshot(request).await?;
		assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
		assert_eq!(response.headers().get_all("x-request-id").iter().count(), 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn playground_request_over_per_ip_limit_returns_429_with_request_id(pool: PgPool) -> TestResult {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let router = build_router(job_state(pool));
		let addr = SocketAddr::from(([203, 0, 113, 77], 4242));
		let body = serde_json::to_vec(&json!({
			"key_id": Uuid::new_v4(),
			"request": {
				"model": "openai/gpt-4o-mini",
				"messages": [{"role": "user", "content": "hi"}]
			}
		}))?;
		for _ in 0..crate::utils::rate_limit::gateway_ip_limit() {
			let mut request = Request::builder()
				.method("POST")
				.uri("/api/v1/developer/playground/completions")
				.header("content-type", "application/json")
				.body(Body::from(body.clone()))?;
			request.extensions_mut().insert(ConnectInfo(addr));
			let response = router.clone().oneshot(request).await?;
			assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
		}
		let mut request = Request::builder()
			.method("POST")
			.uri("/api/v1/developer/playground/completions")
			.header("content-type", "application/json")
			.body(Body::from(body))?;
		request.extensions_mut().insert(ConnectInfo(addr));
		let response = router.oneshot(request).await?;
		assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
		assert_eq!(response.headers().get_all("x-request-id").iter().count(), 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn cached_user_key_lookup_only_caches_the_owner(pool: PgPool) -> TestResult {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let owner_id = insert_user(&pool, "playground-cache-owner").await?;
		let other_user_id = insert_user(&pool, "playground-cache-other").await?;
		let (key_id, _) = create_key_in_new_team(&pool, owner_id, json!(["inference:write"])).await?;
		let cache = GatewayCache::with_ttl(std::time::Duration::from_secs(60));
		let refusal = GatewayCredential::authenticate_for_user_cached(&pool, &cache, &other_user_id, &key_id)
			.await
			.err()
			.ok_or("another user's key must be rejected")?;
		assert!(matches!(refusal.error, GatewayAuthError::Invalid));
		assert!(refusal.owner.is_none());
		assert!(cache.get_credential(&key_id).is_none());
		let context = GatewayCredential::authenticate_for_user_cached(&pool, &cache, &owner_id, &key_id)
			.await
			.map_err(|failure| failure.error)?;
		assert_eq!(context.key_id, key_id);
		assert!(cache.get_credential(&key_id).is_some());
		let refusal = GatewayCredential::authenticate_for_user_cached(&pool, &cache, &other_user_id, &key_id)
			.await
			.err()
			.ok_or("another user's key must still be rejected")?;
		assert!(matches!(refusal.error, GatewayAuthError::Invalid));
		assert!(refusal.owner.is_none());
		sqlx::query("UPDATE gateway_api_keys SET revoked_at = NOW() WHERE id = $1")
			.bind(key_id)
			.execute(&pool)
			.await?;
		crate::types::gateway::cache::invalidate_credentials();
		let refusal = GatewayCredential::authenticate_for_user_cached(&pool, &cache, &owner_id, &key_id)
			.await
			.err()
			.ok_or("revoked key must be rejected")?;
		assert!(matches!(refusal.error, GatewayAuthError::Invalid));
		assert!(refusal.owner.is_some());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn session_key_auth_succeeds_for_owned_active_write_key_and_touches_last_used(pool: PgPool) -> TestResult {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let user_id = insert_user(&pool, "playground-ok").await?;
		let (key_id, _) = create_key_in_new_team(&pool, user_id, json!(["inference:read", "inference:write"])).await?;
		let state = job_state(pool.clone());
		let context = authenticate_playground_owned(&state, &user_id, &key_id).await.map_err(|_| "expected valid session key")?;
		assert_eq!(context.key_id, key_id);
		assert_eq!(context.user_id, Some(user_id));
		assert!(context.allows(INFERENCE_WRITE_SCOPE));
		let last_used: Option<chrono::DateTime<Utc>> = sqlx::query_scalar("SELECT last_used_at FROM gateway_api_keys WHERE id = $1")
			.bind(key_id)
			.fetch_one(&pool)
			.await?;
		assert!(last_used.is_some());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn session_key_auth_rejects_other_users_key_and_service_account_key(pool: PgPool) -> TestResult {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let owner_id = insert_user(&pool, "playground-owner").await?;
		let other_user_id = insert_user(&pool, "playground-other").await?;
		let team_id = create_team(&pool, owner_id, "Playground Team", true).await?;
		let (owner_key_id, _) = create_key(&pool, owner_id, team_id, json!(["inference:write"])).await?;
		let (service_key_id, _) = insert_key(&pool, None, team_id, json!(["inference:write"])).await?;
		let state = job_state(pool);

		let (response, owner) = *authenticate_playground_owned(&state, &other_user_id, &owner_key_id)
			.await
			.err()
			.ok_or("another user's key must be rejected")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);
		assert!(owner.is_none());

		let (response, owner) = *authenticate_playground_owned(&state, &owner_id, &service_key_id)
			.await
			.err()
			.ok_or("service account key must be rejected for session playground")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);
		assert!(owner.is_none());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn session_key_auth_rejects_revoked_expired_disabled_and_readonly_keys(pool: PgPool) -> TestResult {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let user_id = insert_user(&pool, "playground-states").await?;
		let team_id = create_team(&pool, user_id, "Playground States Team", true).await?;
		let (readonly_key_id, _) = create_key(&pool, user_id, team_id, json!(["inference:read"])).await?;
		let (key_id, _) = create_key(&pool, user_id, team_id, json!(["inference:write"])).await?;
		let state = job_state(pool.clone());

		let (response, owner) = *authenticate_playground_owned(&state, &user_id, &readonly_key_id)
			.await
			.err()
			.ok_or("read-only key must be rejected")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);
		assert!(owner.is_some());

		sqlx::query("UPDATE gateway_api_keys SET revoked_at = NOW() WHERE id = $1").bind(key_id).execute(&pool).await?;
		crate::types::gateway::cache::invalidate_credentials();
		let (response, owner) = *authenticate_playground_owned(&state, &user_id, &key_id)
			.await
			.err()
			.ok_or("revoked key must be rejected")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);
		assert!(owner.is_some());
		let body = to_bytes(response.into_body(), 4096).await?;
		let value: serde_json::Value = serde_json::from_slice(&body)?;
		assert_eq!(value["error"]["code"], "api_key_unusable");

		sqlx::query("UPDATE gateway_api_keys SET revoked_at = NULL, expires_at = NOW() - INTERVAL '1 second' WHERE id = $1")
			.bind(key_id)
			.execute(&pool)
			.await?;
		crate::types::gateway::cache::invalidate_credentials();
		let (response, _) = *authenticate_playground_owned(&state, &user_id, &key_id)
			.await
			.err()
			.ok_or("expired key must be rejected")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);

		sqlx::query("UPDATE gateway_api_keys SET expires_at = NULL, admin_disabled_at = NOW() WHERE id = $1")
			.bind(key_id)
			.execute(&pool)
			.await?;
		crate::types::gateway::cache::invalidate_credentials();
		let (response, _) = *authenticate_playground_owned(&state, &user_id, &key_id)
			.await
			.err()
			.ok_or("admin-disabled key must be rejected")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);

		sqlx::query("UPDATE gateway_api_keys SET admin_disabled_at = NULL, is_enabled = false WHERE id = $1")
			.bind(key_id)
			.execute(&pool)
			.await?;
		crate::types::gateway::cache::invalidate_credentials();
		let (response, _) = *authenticate_playground_owned(&state, &user_id, &key_id)
			.await
			.err()
			.ok_or("disabled key must be rejected")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);

		sqlx::query("UPDATE gateway_api_keys SET is_enabled = true WHERE id = $1").bind(key_id).execute(&pool).await?;
		sqlx::query("UPDATE teams SET gateway_enabled = false WHERE id = $1").bind(team_id).execute(&pool).await?;
		crate::types::gateway::cache::invalidate_credentials();
		let (response, _) = *authenticate_playground_owned(&state, &user_id, &key_id)
			.await
			.err()
			.ok_or("disabled team must be rejected")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);

		sqlx::query("UPDATE teams SET gateway_enabled = true WHERE id = $1").bind(team_id).execute(&pool).await?;
		sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2")
			.bind(team_id)
			.bind(user_id)
			.execute(&pool)
			.await?;
		crate::types::gateway::cache::invalidate_credentials();
		let (response, _) = *authenticate_playground_owned(&state, &user_id, &key_id)
			.await
			.err()
			.ok_or("removed team member must be rejected")?;
		assert_eq!(response.status(), StatusCode::FORBIDDEN);
		Ok(())
	}
}
