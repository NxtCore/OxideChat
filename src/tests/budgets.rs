#[cfg(test)]
pub mod support {
	use crate::tests::gateway::support::*;
	use crate::types::*;
	use rust_decimal::Decimal;
	use sqlx::PgPool;
	use uuid::Uuid;

	pub use crate::tests::gateway::support::{TestResult, create_key, create_team};

	pub fn check(assignment: u128, amount: i64, spent: i64, action: BudgetAction) -> BudgetCheck {
		BudgetCheck {
			scope: BudgetScope {
				assignment_id: Uuid::from_u128(assignment),
				user_id: None,
			},
			amount: Decimal::from(amount),
			spent: Decimal::from(spent),
			action,
		}
	}

	pub struct Fixture {
		pub user_id: Uuid,
		pub team_id: Uuid,
		pub provider_id: Uuid,
		pub model_id: Uuid,
		pub key_id: Uuid,
		pub token: String,
	}

	pub async fn fixture(pool: &PgPool, price: f64) -> TestResult<Fixture> {
		let user_id = create_user(pool).await?;
		let team_id = create_team(pool, user_id, "Budget Team", true).await?;
		let (provider_id, model_id) = create_provider_model(pool, "Budget Provider", "paid").await?;
		sqlx::query("INSERT INTO model_pricing_overrides (model_id, pricing) VALUES ($1, $2)")
			.bind(model_id)
			.bind(serde_json::json!({ "input": price, "output": price }))
			.execute(pool)
			.await?;
		let (key_id, token) = create_key(pool, user_id, team_id, serde_json::json!(["inference:write"])).await?;
		Ok(Fixture {
			user_id,
			team_id,
			provider_id,
			model_id,
			key_id,
			token,
		})
	}

	pub async fn context(pool: &PgPool, token: &str) -> TestResult<GatewayAuthContext> {
		Ok(GatewayCredential::authenticate(pool, token).await?)
	}

	pub async fn create_budget(pool: &PgPool, amount: &str, on_exceed: &str) -> TestResult<Uuid> {
		Ok(sqlx::query_scalar(
			"INSERT INTO budgets (name, amount, kind, interval, on_exceed) VALUES ($1, $2::numeric, 'pooled', 'total', $3::budget_on_exceed) RETURNING id",
		)
		.bind(format!("Budget {}", Uuid::new_v4()))
		.bind(amount)
		.bind(on_exceed)
		.fetch_one(pool)
		.await?)
	}

	pub async fn assign(pool: &PgPool, budget_id: Uuid, user_id: Option<Uuid>, team_id: Option<Uuid>, key_id: Option<Uuid>) -> TestResult<Uuid> {
		Ok(
			sqlx::query_scalar("INSERT INTO budget_assignments (budget_id, user_id, team_id, api_key_id) VALUES ($1, $2, $3, $4) RETURNING id")
				.bind(budget_id)
				.bind(user_id)
				.bind(team_id)
				.bind(key_id)
				.fetch_one(pool)
				.await?,
		)
	}

	pub async fn spend(pool: &PgPool, fixture: &Fixture, key_id: Option<Uuid>, cost: i64) -> TestResult {
		sqlx::query("INSERT INTO usage_events (user_id, team_id, api_key_id, model_id, provider_id, request_type, cost_total) VALUES ($1, $2, $3, $4, $5, 'chat', $6)")
			.bind(fixture.user_id)
			.bind(fixture.team_id)
			.bind(key_id)
			.bind(fixture.model_id)
			.bind(fixture.provider_id)
			.bind(Decimal::from(cost))
			.execute(pool)
			.await?;
		Ok(())
	}

	pub fn tokens(output: u64) -> TokenEstimate {
		TokenEstimate::text(0, output)
	}

	pub async fn authorize(pool: &PgPool, ledger: &BudgetLedger, context: &GatewayAuthContext, estimate: TokenEstimate) -> Result<GatewayInference, GatewayModelAccessError> {
		let inference = GatewayProviderModel::resolve_inference(pool, context, "budget provider/paid").await?;
		GatewayProviderModel::authorize_inference(pool, ledger, context, inference, estimate).await
	}
}

#[cfg(test)]
mod ledger {
	use super::support::*;
	use crate::types::*;
	use rust_decimal::Decimal;
	use std::time::Duration;

	fn reservation_id(admission: &BudgetAdmission) -> TestResult<uuid::Uuid> {
		Ok(admission.reservation.as_ref().map(|reservation| reservation.id).ok_or("missing reservation")?)
	}

	#[tokio::test]
	async fn concurrent_admissions_near_a_hard_limit_overshoot_by_at_most_one_estimate() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let handles = (0..32)
			.map(|_| {
				let ledger = ledger.clone();
				tokio::spawn(async move { ledger.admit_checks(vec![check(1, 10, 0, BudgetAction::Block)], Decimal::from(3)).await })
			})
			.collect::<Vec<_>>();
		let mut admitted = Vec::new();
		for handle in handles {
			if let Ok(admission) = handle.await? {
				admitted.push(admission);
			}
		}
		let reserved = Decimal::from(admitted.len() as u64 * 3);
		assert_eq!(admitted.len(), 4);
		assert!(reserved < Decimal::from(10 + 3));
		Ok(())
	}

	#[tokio::test]
	async fn unfinished_reservation_is_refunded_on_drop() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let blocking = || vec![check(1, 5, 0, BudgetAction::Block)];
		let first = ledger.admit_checks(blocking(), Decimal::from(5)).await?;
		assert!(matches!(ledger.admit_checks(blocking(), Decimal::from(5)).await, Err(BudgetError::Exceeded)));
		drop(first);
		let second = ledger.admit_checks(blocking(), Decimal::from(5)).await?;
		assert!(second.reservation.is_some());
		Ok(())
	}

	#[tokio::test]
	async fn reconcile_replaces_the_estimate_once_and_settle_releases_it() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let blocking = || vec![check(1, 10, 0, BudgetAction::Block)];
		let first = ledger.admit_checks(blocking(), Decimal::from(9)).await?;
		let id = reservation_id(&first)?;
		ledger.reconcile(id, Decimal::from(1));
		ledger.reconcile(id, Decimal::from(9));
		let second = ledger.admit_checks(blocking(), Decimal::from(1)).await?;
		let third = ledger.admit_checks(blocking(), Decimal::from(8)).await?;
		assert!(matches!(ledger.admit_checks(blocking(), Decimal::from(1)).await, Err(BudgetError::Exceeded)));
		drop((second, third));
		ledger.settle(id, None);
		drop(first);
		let counts = ledger.state_counts().await?;
		assert_eq!(counts, BudgetStateCounts { scopes: 0, reservations: 0 });
		Ok(())
	}

	#[tokio::test]
	async fn reported_usage_survives_guard_drop_until_settled() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let admission = ledger.admit_checks(vec![check(1, 5, 0, BudgetAction::Block)], Decimal::from(5)).await?;
		let id = reservation_id(&admission)?;
		ledger.finalize(id);
		drop(admission);
		assert!(matches!(ledger.admit_checks(vec![check(1, 5, 0, BudgetAction::Block)], Decimal::from(1)).await, Err(BudgetError::Exceeded)));
		ledger.settle(id, None);
		assert!(ledger.admit_checks(vec![check(1, 5, 0, BudgetAction::Block)], Decimal::from(1)).await.is_ok());
		Ok(())
	}

	#[tokio::test]
	async fn warning_budgets_warn_and_allow_budgets_are_ignored() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let checks = vec![check(1, 5, 5, BudgetAction::Warn), check(2, 5, 5, BudgetAction::Allow)];
		let admission = ledger.admit_checks(checks, Decimal::from(1)).await?;
		assert!(admission.warn);
		let quiet = ledger.admit_checks(vec![check(3, 5, 0, BudgetAction::Warn)], Decimal::from(1)).await?;
		assert!(!quiet.warn);
		Ok(())
	}

	#[tokio::test]
	async fn usage_settled_after_the_spend_was_read_is_still_counted() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let first = ledger.admit_checks(vec![check(1, 6, 0, BudgetAction::Block)], Decimal::from(3)).await?;
		let id = reservation_id(&first)?;
		let load = ledger.start_load();
		ledger.settle(id, None);
		let stale = || vec![check(1, 6, 0, BudgetAction::Block)];
		let second = ledger.admit_with_guard(stale(), Decimal::from(3), &load).await?;
		assert!(matches!(ledger.admit_with_guard(stale(), Decimal::from(3), &load).await, Err(BudgetError::Exceeded)));
		drop(load);
		let fresh = ledger.start_load();
		assert!(matches!(ledger.admit_with_guard(vec![check(1, 6, 3, BudgetAction::Block)], Decimal::from(1), &fresh).await, Err(BudgetError::Exceeded)));
		drop((fresh, first, second));
		Ok(())
	}

	#[tokio::test]
	async fn stopped_ledger_fails_closed() {
		let ledger = BudgetLedger::unavailable();
		assert!(matches!(ledger.admit_checks(Vec::new(), Decimal::ZERO).await, Err(BudgetError::Unavailable)));
	}

	#[tokio::test(start_paused = true)]
	async fn unsettled_reported_usage_expires() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let admission = ledger.admit_checks(vec![check(1, 5, 0, BudgetAction::Block)], Decimal::from(5)).await?;
		ledger.finalize(reservation_id(&admission)?);
		drop(admission);
		tokio::time::sleep(Duration::from_secs(400)).await;
		assert_eq!(ledger.state_counts().await?, BudgetStateCounts { scopes: 0, reservations: 0 });
		Ok(())
	}
}

#[cfg(test)]
mod scope {
	use super::support::*;
	use crate::types::*;
	use ::axum::response::Response;
	use rust_decimal::Decimal;
	use sqlx::PgPool;

	#[sqlx::test(migrations = "./migrations")]
	async fn exhausted_user_budget_blocks_gateway_requests(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		let ledger = BudgetLedger::spawn();
		let context = context(&pool, &fixture.token).await?;
		assert!(authorize(&pool, &ledger, &context, tokens(1)).await.is_ok());
		spend(&pool, &fixture, Some(fixture.key_id), 10).await?;
		assert!(matches!(authorize(&pool, &ledger, &context, tokens(1)).await, Err(GatewayModelAccessError::BudgetExceeded)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn budget_of_another_team_blocks_a_key_pinned_elsewhere(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let other_team = create_team(&pool, fixture.user_id, "Other Budget Team", false).await?;
		let budget = create_budget(&pool, "5", "block").await?;
		assign(&pool, budget, None, Some(other_team), None).await?;
		let ledger = BudgetLedger::spawn();
		let context = context(&pool, &fixture.token).await?;
		assert!(authorize(&pool, &ledger, &context, tokens(1)).await.is_ok());
		spend(&pool, &fixture, None, 5).await?;
		assert!(authorize(&pool, &ledger, &context, tokens(1)).await.is_ok());
		sqlx::query("INSERT INTO usage_events (user_id, team_id, model_id, provider_id, request_type, cost_total) VALUES ($1, $2, $3, $4, 'chat', 5)")
			.bind(fixture.user_id)
			.bind(other_team)
			.bind(fixture.model_id)
			.bind(fixture.provider_id)
			.execute(&pool)
			.await?;
		assert!(matches!(authorize(&pool, &ledger, &context, tokens(1)).await, Err(GatewayModelAccessError::BudgetExceeded)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn key_budget_blocks_only_its_own_key(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let (other_key, other_token) = create_key(&pool, fixture.user_id, fixture.team_id, serde_json::json!(["inference:write"])).await?;
		let budget = create_budget(&pool, "5", "block").await?;
		assign(&pool, budget, None, None, Some(fixture.key_id)).await?;
		spend(&pool, &fixture, Some(fixture.key_id), 5).await?;
		spend(&pool, &fixture, Some(other_key), 100).await?;
		let ledger = BudgetLedger::spawn();
		let blocked = context(&pool, &fixture.token).await?;
		let allowed = context(&pool, &other_token).await?;
		assert!(matches!(authorize(&pool, &ledger, &blocked, tokens(1)).await, Err(GatewayModelAccessError::BudgetExceeded)));
		assert!(authorize(&pool, &ledger, &allowed, tokens(1)).await.is_ok());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn warning_budget_admits_and_adds_the_warning_header(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "5", "warn").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		let ledger = BudgetLedger::spawn();
		let context = context(&pool, &fixture.token).await?;
		let scope = GatewayRequestScope {
			db: &pool,
			context: &context,
			log: RequestLogContext::start(),
			usage_type: "gateway.chat",
			streaming: false,
			responses: Default::default(),
		};
		let quiet = authorize(&pool, &ledger, &context, tokens(1)).await?;
		assert!(quiet.finish(Response::new(::axum::body::Body::empty()), &scope).headers().get(BUDGET_WARNING_HEADER).is_none());
		spend(&pool, &fixture, None, 5).await?;
		let warned = authorize(&pool, &ledger, &context, tokens(1)).await?;
		assert!(warned.finish(Response::new(::axum::body::Body::empty()), &scope).headers().contains_key(BUDGET_WARNING_HEADER));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn most_restrictive_block_wins_over_a_warning(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let warn = create_budget(&pool, "100", "warn").await?;
		let block = create_budget(&pool, "5", "block").await?;
		assign(&pool, warn, Some(fixture.user_id), None, None).await?;
		assign(&pool, block, None, None, Some(fixture.key_id)).await?;
		spend(&pool, &fixture, Some(fixture.key_id), 5).await?;
		let ledger = BudgetLedger::spawn();
		let context = context(&pool, &fixture.token).await?;
		assert!(matches!(authorize(&pool, &ledger, &context, tokens(1)).await, Err(GatewayModelAccessError::BudgetExceeded)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn free_models_bypass_exhausted_budgets(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 0.0).await?;
		let budget = create_budget(&pool, "5", "block").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		spend(&pool, &fixture, None, 5).await?;
		let ledger = BudgetLedger::spawn();
		let context = context(&pool, &fixture.token).await?;
		let inference = authorize(&pool, &ledger, &context, tokens(1000)).await?;
		assert!(inference.budget.reservation.is_none());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn gateway_and_web_chat_share_spend_and_reservations(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		spend(&pool, &fixture, Some(fixture.key_id), 4).await?;
		spend(&pool, &fixture, None, 3).await?;
		let status = Budget::status_for(&pool, BudgetSubject::user(fixture.user_id)).await?;
		assert_eq!(status.budgets.len(), 1);
		assert_eq!(status.budgets[0].spent, Decimal::from(7));
		let ledger = BudgetLedger::spawn();
		let web_chat = ledger.reserve_for_model(&pool, BudgetSubject::user(fixture.user_id), &fixture.model_id, tokens(3)).await?;
		let context = context(&pool, &fixture.token).await?;
		assert!(matches!(authorize(&pool, &ledger, &context, tokens(1)).await, Err(GatewayModelAccessError::BudgetExceeded)));
		drop(web_chat);
		assert!(authorize(&pool, &ledger, &context, tokens(1)).await.is_ok());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn concurrent_gateway_requests_near_the_limit_overshoot_by_at_most_one_estimate(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		spend(&pool, &fixture, None, 2).await?;
		let ledger = BudgetLedger::spawn();
		let context = context(&pool, &fixture.token).await?;
		let handles = (0..16)
			.map(|_| {
				let (pool, ledger, context) = (pool.clone(), ledger.clone(), context.clone());
				tokio::spawn(async move { authorize(&pool, &ledger, &context, tokens(3)).await.ok() })
			})
			.collect::<Vec<_>>();
		let mut admitted = Vec::new();
		for handle in handles {
			if let Some(inference) = handle.await? {
				admitted.push(inference);
			}
		}
		assert_eq!(admitted.len(), 3);
		assert!(Decimal::from(2 + admitted.len() as u64 * 3) < Decimal::from(10 + 3));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn requests_settling_during_admission_never_exceed_the_limit_by_more_than_one_estimate(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		let ledger = BudgetLedger::spawn();
		let subject = BudgetSubject::user(fixture.user_id);
		let handles = (0..24)
			.map(|_| {
				let (pool, ledger) = (pool.clone(), ledger.clone());
				let (user_id, team_id, provider_id, model_id) = (fixture.user_id, fixture.team_id, fixture.provider_id, fixture.model_id);
				tokio::spawn(async move {
					let request = BudgetRequest { subject, estimated_cost: Decimal::from(3), within: None };
					let admission = ledger.reserve(&pool, request).await.ok()?;
					let id = admission.reservation.as_ref()?.id;
					ledger.finalize(id);
					sqlx::query("INSERT INTO usage_events (user_id, team_id, model_id, provider_id, request_type, cost_total) VALUES ($1, $2, $3, $4, 'chat', 3)")
						.bind(user_id)
						.bind(team_id)
						.bind(model_id)
						.bind(provider_id)
						.execute(&pool)
						.await
						.ok()?;
					ledger.reconcile(id, Decimal::from(3));
					ledger.settle(id, None);
					Some(admission)
				})
			})
			.collect::<Vec<_>>();
		let mut admitted = 0_u64;
		for handle in handles {
			admitted += u64::from(handle.await?.is_some());
		}
		let stored: Decimal = sqlx::query_scalar("SELECT COALESCE(SUM(cost_total), 0) FROM usage_events").fetch_one(&pool).await?;
		assert_eq!(stored, Decimal::from(admitted * 3));
		assert!(stored < Decimal::from(10 + 3));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_request_made_within_an_admitted_one_does_not_count_its_reservation(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		spend(&pool, &fixture, None, 1).await?;
		let ledger = BudgetLedger::spawn();
		let subject = BudgetSubject::user(fixture.user_id);
		let request = |within| BudgetRequest { subject, estimated_cost: Decimal::new(5, 2), within };
		let turn = ledger.reserve(&pool, BudgetRequest { subject, estimated_cost: Decimal::new(95, 1), within: None }).await?;
		let turn_id = turn.reservation.as_ref().map(|reservation| reservation.id);
		assert!(matches!(ledger.reserve(&pool, request(None)).await, Err(BudgetError::Exceeded)));
		assert!(ledger.reserve(&pool, request(turn_id)).await.is_ok());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn reset_keeps_usage_history_and_reopens_the_budget(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "5", "block").await?;
		let assignment = assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		spend(&pool, &fixture, None, 5).await?;
		let ledger = BudgetLedger::spawn();
		let context = context(&pool, &fixture.token).await?;
		assert!(authorize(&pool, &ledger, &context, tokens(1)).await.is_err());
		sqlx::query("INSERT INTO budget_reset_events (assignment_id) VALUES ($1)").bind(assignment).execute(&pool).await?;
		assert!(authorize(&pool, &ledger, &context, tokens(1)).await.is_ok());
		let events: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM usage_events WHERE user_id = $1").bind(fixture.user_id).fetch_one(&pool).await?;
		assert_eq!(events, 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn stopped_ledger_rejects_paid_requests(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let context = context(&pool, &fixture.token).await?;
		let result = authorize(&pool, &BudgetLedger::unavailable(), &context, tokens(1)).await;
		assert!(matches!(result, Err(GatewayModelAccessError::BudgetUnavailable)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn budget_errors_render_as_openai_errors(pool: PgPool) -> TestResult {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let response = crate::types::model_access_error_response(GatewayModelAccessError::BudgetExceeded, "budget provider/paid");
		assert_eq!(response.status().as_u16(), 429);
		let body: serde_json::Value = serde_json::from_slice(&::axum::body::to_bytes(response.into_body(), 10000).await?)?;
		assert_eq!(body["error"]["type"], "insufficient_quota");
		assert_eq!(body["error"]["code"], "budget_exceeded");
		let response = crate::types::model_access_error_response(GatewayModelAccessError::BudgetUnavailable, "budget provider/paid");
		assert_eq!(response.status().as_u16(), 503);
		Ok(())
	}
}

#[cfg(test)]
mod image_tool {
	use super::support::*;
	use crate::types::*;
	use crate::utils::tools::builtin::imagegen::reserve_budget;
	use crate::utils::tools::{ToolContext, ToolError};
	use sqlx::PgPool;
	use std::sync::Arc;

	fn ctx(pool: &PgPool, fixture: &Fixture, ledger: Option<BudgetLedger>) -> ToolContext {
		ToolContext {
			user_id: Some(fixture.user_id),
			db: Some(Arc::new(pool.clone())),
			budget_ledger: ledger,
			..ToolContext::default()
		}
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_exhausted_budget_refuses_the_image_and_a_reservation_is_made_otherwise(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		let ctx = ctx(&pool, &fixture, Some(BudgetLedger::spawn()));
		let estimate = image_estimate(100, 0, 1);

		let admission = reserve_budget(&ctx, &fixture.model_id, estimate.clone()).await.map_err(|error| error.to_string())?;
		assert!(admission.reservation.is_some());
		drop(admission);

		spend(&pool, &fixture, None, 10).await?;
		assert!(matches!(reserve_budget(&ctx, &fixture.model_id, estimate).await, Err(ToolError::ExecutionFailed(_))));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_user_request_without_a_ledger_fails_closed(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let ctx = ctx(&pool, &fixture, None);
		assert!(matches!(reserve_budget(&ctx, &fixture.model_id, image_estimate(100, 0, 1)).await, Err(ToolError::Internal(_))));
		Ok(())
	}
}

#[cfg(test)]
mod keys {
	use crate::tests::support::paged;
	use super::support::*;
	use crate::types::*;
	use rust_decimal::Decimal;
	use sqlx::PgPool;

	fn budget_request(amount: i64, interval: &str, on_exceed: &str) -> SetGatewayKeyBudgetRequest {
		SetGatewayKeyBudgetRequest {
			amount: Decimal::from(amount),
			interval: interval.to_owned(),
			on_exceed: on_exceed.to_owned(),
		}
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn key_budget_is_set_replaced_audited_and_cleared(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		assert!(GatewayApiKey::budget(&pool, &fixture.user_id, &fixture.key_id).await?.is_none());
		let created = GatewayApiKey::replace_budget(&pool, &fixture.user_id, &fixture.key_id, &budget_request(5, "monthly", "block")).await?;
		assert_eq!((created.amount, created.interval.as_str(), created.on_exceed.as_str()), (Decimal::from(5), "monthly", "block"));
		let replaced = GatewayApiKey::replace_budget(&pool, &fixture.user_id, &fixture.key_id, &budget_request(7, "daily", "warn")).await?;
		assert_eq!((replaced.amount, replaced.interval.as_str()), (Decimal::from(7), "daily"));
		let budgets: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM budgets").fetch_one(&pool).await?;
		assert_eq!(budgets, 1);
		assert_eq!(Budget::list(&pool, &paged(1, 50), None).await?.items.len(), 0);
		GatewayApiKey::clear_budget(&pool, &fixture.user_id, &fixture.key_id).await?;
		assert!(GatewayApiKey::budget(&pool, &fixture.user_id, &fixture.key_id).await?.is_none());
		let remaining: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM budgets").fetch_one(&pool).await?;
		assert_eq!(remaining, 0);
		let events: Vec<String> = sqlx::query_scalar("SELECT event FROM audit_logs WHERE target_id = $1 AND event LIKE 'gateway_api_key_budget_%'")
			.bind(fixture.key_id)
			.fetch_all(&pool)
			.await?;
		assert_eq!(events.len(), 3);
		assert!(events.iter().any(|event| event == "gateway_api_key_budget_cleared"));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn invalid_key_budgets_are_rejected(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		for request in [budget_request(0, "daily", "block"), budget_request(-1, "daily", "block"), budget_request(5, "yearly", "block"), budget_request(5, "daily", "allow")] {
			let result = GatewayApiKey::replace_budget(&pool, &fixture.user_id, &fixture.key_id, &request).await;
			assert!(matches!(result, Err(GatewayKeyError::InvalidBudget)));
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn only_the_owner_can_manage_a_key_budget(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let stranger = uuid::Uuid::new_v4();
		let result = GatewayApiKey::replace_budget(&pool, &stranger, &fixture.key_id, &budget_request(5, "daily", "block")).await;
		assert!(matches!(result, Err(GatewayKeyError::NotFound)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn rotation_keeps_one_shared_allowance_and_past_spend(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		GatewayApiKey::replace_budget(&pool, &fixture.user_id, &fixture.key_id, &budget_request(5, "total", "block")).await?;
		spend(&pool, &fixture, Some(fixture.key_id), 5).await?;
		let (replacement, _, token) = GatewayApiKey::rotate(&pool, &fixture.user_id, &fixture.key_id, Some(60)).await?;
		let shared: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM budgets").fetch_one(&pool).await?;
		assert_eq!(shared, 1);
		let copied = GatewayApiKey::budget(&pool, &fixture.user_id, &replacement.id).await?.ok_or("missing shared budget")?;
		assert_eq!((copied.amount, copied.spent, copied.exhausted), (Decimal::from(5), Decimal::from(5), true));
		let ledger = BudgetLedger::spawn();
		let new_context = context(&pool, &token).await?;
		assert!(matches!(authorize(&pool, &ledger, &new_context, tokens(1)).await, Err(GatewayModelAccessError::BudgetExceeded)));
		let old_context = context(&pool, &fixture.token).await?;
		assert!(matches!(authorize(&pool, &ledger, &old_context, tokens(1)).await, Err(GatewayModelAccessError::BudgetExceeded)));
		GatewayApiKey::clear_budget(&pool, &fixture.user_id, &replacement.id).await?;
		assert!(GatewayApiKey::budget(&pool, &fixture.user_id, &fixture.key_id).await?.is_none());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn overlapping_keys_share_in_flight_reservations(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		GatewayApiKey::replace_budget(&pool, &fixture.user_id, &fixture.key_id, &budget_request(5, "total", "block")).await?;
		let (_, _, token) = GatewayApiKey::rotate(&pool, &fixture.user_id, &fixture.key_id, Some(60)).await?;
		let ledger = BudgetLedger::spawn();
		let old_context = context(&pool, &fixture.token).await?;
		let new_context = context(&pool, &token).await?;
		let held = authorize(&pool, &ledger, &old_context, tokens(5)).await?;
		assert!(matches!(authorize(&pool, &ledger, &new_context, tokens(1)).await, Err(GatewayModelAccessError::BudgetExceeded)));
		drop(held);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn budget_assignments_need_exactly_one_target(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_budget(&pool, "5", "block").await?;
		assert!(assign(&pool, budget, Some(fixture.user_id), None, Some(fixture.key_id)).await.is_err());
		assert!(assign(&pool, budget, None, None, None).await.is_err());
		assert!(assign(&pool, budget, None, None, Some(fixture.key_id)).await.is_ok());
		Ok(())
	}
}

#[cfg(test)]
mod team_budget_audit {
	use super::support::*;
	use crate::tests::gateway::support::create_user;
	use crate::types::*;
	use sqlx::PgPool;
	use uuid::Uuid;

	async fn team_events(pool: &PgPool, team_id: Uuid) -> TestResult<Vec<(String, Option<Uuid>, serde_json::Value)>> {
		Ok(sqlx::query_as("SELECT event, actor_id, metadata FROM audit_logs WHERE target_id = $1 ORDER BY xmin::text::bigint, id")
			.bind(team_id)
			.fetch_all(pool)
			.await?)
	}

	async fn admin_and_team(pool: &PgPool) -> TestResult<(Uuid, Team)> {
		let admin = create_user(pool).await?;
		let team_id = create_team(pool, admin, "Audited Team", false).await?;
		let team = Team::find_by_id(pool, &team_id).await?.ok_or("team")?;
		Ok((admin, team))
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn team_budget_change_writes_audit_row(pool: PgPool) -> TestResult {
		let (admin, team) = admin_and_team(&pool).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		let updated = team.update_budget(&pool, &admin, &UpdateTeamBudgetRequest { budget_id: Some(budget) }).await?;
		assert_eq!(updated.budget_id, Some(budget));
		let events = team_events(&pool, team.id).await?;
		assert_eq!(events.len(), 1);
		assert_eq!(events[0].0, "team_budget_updated");
		assert_eq!(events[0].1, Some(admin));
		assert_eq!(events[0].2["after"]["budget_ids"], serde_json::json!([budget]));
		team.update_budget(&pool, &admin, &UpdateTeamBudgetRequest { budget_id: None }).await?;
		let events = team_events(&pool, team.id).await?;
		assert_eq!(events.len(), 2);
		assert_eq!(events[1].2["before"]["budget_ids"], serde_json::json!([budget]));
		assert_eq!(events[1].2["after"]["budget_ids"], serde_json::json!([]));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn unknown_budget_changes_nothing(pool: PgPool) -> TestResult {
		let (admin, team) = admin_and_team(&pool).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		team.update_budget(&pool, &admin, &UpdateTeamBudgetRequest { budget_id: Some(budget) }).await?;
		let result = team.update_budget(&pool, &admin, &UpdateTeamBudgetRequest { budget_id: Some(Uuid::new_v4()) }).await;
		assert!(result.is_err());
		let stored: Option<Uuid> = sqlx::query_scalar("SELECT budget_id FROM teams WHERE id = $1").bind(team.id).fetch_one(&pool).await?;
		assert_eq!(stored, Some(budget));
		assert_eq!(Budget::assignments(&pool, &budget).await?.targets.len(), 1);
		assert_eq!(team_events(&pool, team.id).await?.len(), 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn failed_audit_write_rolls_back_the_change(pool: PgPool) -> TestResult {
		let (admin, team) = admin_and_team(&pool).await?;
		sqlx::query("ALTER TABLE audit_logs ADD CONSTRAINT audit_always_fails CHECK (event <> 'team_budget_updated')").execute(&pool).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		let result = team.update_budget(&pool, &admin, &UpdateTeamBudgetRequest { budget_id: Some(budget) }).await;
		assert!(result.is_err());
		let stored: Option<Uuid> = sqlx::query_scalar("SELECT budget_id FROM teams WHERE id = $1").bind(team.id).fetch_one(&pool).await?;
		assert_eq!(stored, None);
		assert!(Budget::assignments(&pool, &budget).await?.targets.is_empty());
		assert!(team_events(&pool, team.id).await?.is_empty());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn assigning_a_budget_to_a_team_is_audited(pool: PgPool) -> TestResult {
		let (admin, team) = admin_and_team(&pool).await?;
		let budget_id = create_budget(&pool, "10", "block").await?;
		let budget = Budget::find_by_id(&pool, &budget_id).await?.ok_or("budget")?;
		budget.replace_assignments(&pool, &admin, &[team.id], &[]).await?;
		let events = team_events(&pool, team.id).await?;
		assert_eq!(events.len(), 1);
		assert_eq!(events[0].0, "team_budget_updated");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn deleting_a_team_assignment_is_audited(pool: PgPool) -> TestResult {
		let (admin, team) = admin_and_team(&pool).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		assign(&pool, budget, None, Some(team.id), None).await?;
		Budget::find_by_id(&pool, &budget).await?.ok_or("budget")?.replace_assignments(&pool, &admin, &[], &[]).await?;
		assert!(Budget::assignments(&pool, &budget).await?.targets.is_empty());
		let events = team_events(&pool, team.id).await?;
		assert_eq!(events.len(), 1);
		assert_eq!(events[0].1, Some(admin));
		assert_eq!(events[0].2["before"]["budget_ids"], serde_json::json!([budget]));
		assert_eq!(events[0].2["after"]["budget_ids"], serde_json::json!([]));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn failed_audit_keeps_the_team_assignment(pool: PgPool) -> TestResult {
		let (admin, team) = admin_and_team(&pool).await?;
		let budget = create_budget(&pool, "10", "block").await?;
		assign(&pool, budget, None, Some(team.id), None).await?;
		sqlx::query("ALTER TABLE audit_logs ADD CONSTRAINT audit_always_fails CHECK (event <> 'team_budget_updated')").execute(&pool).await?;
		let stored = Budget::find_by_id(&pool, &budget).await?.ok_or("budget")?;
		assert!(stored.replace_assignments(&pool, &admin, &[], &[]).await.is_err());
		assert_eq!(Budget::assignments(&pool, &budget).await?.targets.len(), 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn missing_team_gets_no_audit_row(pool: PgPool) -> TestResult {
		let (admin, _) = admin_and_team(&pool).await?;
		let missing = Uuid::new_v4();
		let result = Budget::replace_team_budget_from_legacy(&pool, &admin, &missing, None).await;
		assert!(matches!(result, Err(crate::types::BudgetChangeError::Database(sqlx::Error::RowNotFound))));
		assert!(team_events(&pool, missing).await?.is_empty());
		Ok(())
	}
}

#[cfg(test)]
mod pool_spend {
	use super::support::*;
	use crate::tests::support::insert_user;
	use crate::types::*;
	use rust_decimal::Decimal;
	use sqlx::PgPool;
	use uuid::Uuid;

	async fn spend_for(pool: &PgPool, fixture: &Fixture, user_id: Uuid, team_id: Uuid, cost: i64) -> TestResult {
		sqlx::query("INSERT INTO usage_events (user_id, team_id, model_id, provider_id, request_type, cost_total) VALUES ($1, $2, $3, $4, 'chat', $5)")
			.bind(user_id)
			.bind(team_id)
			.bind(fixture.model_id)
			.bind(fixture.provider_id)
			.bind(Decimal::from(cost))
			.execute(pool)
			.await?;
		Ok(())
	}

	async fn spent(pool: &PgPool, user_id: Uuid, budget_id: Uuid) -> TestResult<Decimal> {
		let status = Budget::status_for(pool, BudgetSubject::user(user_id)).await?;
		Ok(status.budgets.iter().find(|budget| budget.budget.id == budget_id).ok_or("missing budget")?.spent)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_team_pool_only_counts_usage_recorded_for_that_team(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let other_team = create_team(&pool, fixture.user_id, "Other Team", true).await?;
		let own_budget = create_budget(&pool, "100", "block").await?;
		let other_budget = create_budget(&pool, "100", "block").await?;
		assign(&pool, own_budget, None, Some(fixture.team_id), None).await?;
		assign(&pool, other_budget, None, Some(other_team), None).await?;

		spend_for(&pool, &fixture, fixture.user_id, fixture.team_id, 3).await?;
		spend_for(&pool, &fixture, fixture.user_id, other_team, 4).await?;

		assert_eq!(spent(&pool, fixture.user_id, own_budget).await?, Decimal::from(3));
		assert_eq!(spent(&pool, fixture.user_id, other_budget).await?, Decimal::from(4));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn removing_a_member_keeps_their_spend_in_the_pool(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let leaver = insert_user(&pool, "leaver").await?;
		sqlx::query("INSERT INTO team_members (team_id, user_id) VALUES ($1, $2)").bind(fixture.team_id).bind(leaver).execute(&pool).await?;
		let budget = create_budget(&pool, "100", "block").await?;
		assign(&pool, budget, None, Some(fixture.team_id), None).await?;
		spend_for(&pool, &fixture, leaver, fixture.team_id, 5).await?;
		assert_eq!(spent(&pool, fixture.user_id, budget).await?, Decimal::from(5));

		sqlx::query("DELETE FROM team_members WHERE team_id = $1 AND user_id = $2").bind(fixture.team_id).bind(leaver).execute(&pool).await?;
		assert_eq!(spent(&pool, fixture.user_id, budget).await?, Decimal::from(5));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn rolling_budgets_have_no_reset_date_and_calendar_budgets_do(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		for (name, strategy) in [("Rolling", "rolling"), ("Calendar", "calendar")] {
			let budget: Uuid = sqlx::query_scalar("INSERT INTO budgets (name, amount, kind, interval, reset_strategy) VALUES ($1, 10, 'per_user', 'monthly', $2::budget_reset_strategy) RETURNING id")
				.bind(name)
				.bind(strategy)
				.fetch_one(&pool)
				.await?;
			assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		}
		let status = Budget::status_for(&pool, BudgetSubject::user(fixture.user_id)).await?;
		let resets = |name: &str| status.budgets.iter().find(|budget| budget.budget.name == name).map(|budget| budget.resets_at.is_some());
		assert_eq!(resets("Rolling"), Some(false));
		assert_eq!(resets("Calendar"), Some(true));
		Ok(())
	}
}

#[cfg(test)]
mod budget_audit {
	use super::support::*;
	use crate::tests::gateway::support::{create_user, insert_user};
	use crate::types::*;
	use rust_decimal::Decimal;
	use sqlx::PgPool;
	use uuid::Uuid;

	fn create_request() -> CreateBudgetRequest {
		CreateBudgetRequest {
			name: "Audited".to_owned(),
			description: None,
			amount: Decimal::from(10),
			kind: "pooled".to_owned(),
			interval: "monthly".to_owned(),
			reset_strategy: "calendar".to_owned(),
			on_exceed: "block".to_owned(),
			is_enabled: None,
		}
	}

	fn raise_to(amount: i64) -> UpdateBudgetRequest {
		UpdateBudgetRequest {
			name: None,
			description: None,
			amount: Some(Decimal::from(amount)),
			kind: None,
			interval: None,
			reset_strategy: None,
			on_exceed: None,
			is_enabled: None,
		}
	}

	async fn events(pool: &PgPool, target_id: Uuid) -> TestResult<Vec<(String, Option<Uuid>, String, serde_json::Value)>> {
		Ok(sqlx::query_as("SELECT event, actor_id, target_type, metadata FROM audit_logs WHERE target_id = $1 ORDER BY xmin::text::bigint, id")
			.bind(target_id)
			.fetch_all(pool)
			.await?)
	}

	fn amount(value: &serde_json::Value) -> TestResult<Decimal> {
		Ok(serde_json::from_value(value["amount"].clone())?)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn creating_changing_and_deleting_a_budget_is_audited(pool: PgPool) -> TestResult {
		let admin = create_user(&pool).await?;
		let team = create_team(&pool, admin, "Audited Team", false).await?;
		let budget = Budget::create(&pool, &admin, &create_request()).await?;
		let updated = budget.update(&pool, &admin, &raise_to(25)).await?;
		assign(&pool, updated.id, None, Some(team), None).await?;
		updated.delete(&pool, &admin).await?;

		let rows = events(&pool, budget.id).await?;
		assert_eq!(rows.iter().map(|row| row.0.as_str()).collect::<Vec<_>>(), vec!["budget_created", "budget_updated", "budget_deleted"]);
		assert!(rows.iter().all(|row| row.1 == Some(admin) && row.2 == "budget"));
		assert_eq!(rows[0].3["after"]["name"], "Audited");
		assert_eq!(amount(&rows[1].3["before"])?, Decimal::from(10));
		assert_eq!(amount(&rows[1].3["after"])?, Decimal::from(25));
		assert_eq!(rows[2].3["team_ids"], serde_json::json!([team]));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_failed_audit_write_rolls_back_the_budget_change(pool: PgPool) -> TestResult {
		let admin = create_user(&pool).await?;
		let budget = Budget::create(&pool, &admin, &create_request()).await?;
		sqlx::query("ALTER TABLE audit_logs ADD CONSTRAINT audit_always_fails CHECK (event NOT LIKE 'budget_%') NOT VALID").execute(&pool).await?;
		assert!(budget.update(&pool, &admin, &raise_to(25)).await.is_err());
		assert!(budget.delete(&pool, &admin).await.is_err());
		assert!(Budget::create(&pool, &admin, &create_request()).await.is_err());
		let stored = Budget::find_by_id(&pool, &budget.id).await?.ok_or("budget")?;
		assert_eq!(stored.amount, Decimal::from(10));
		let budgets: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM budgets").fetch_one(&pool).await?;
		assert_eq!(budgets, 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn replacing_assignments_swaps_targets_and_keeps_one_budget_per_kind(pool: PgPool) -> TestResult {
		let admin = create_user(&pool).await?;
		let user = insert_user(&pool, "budget-user").await?;
		let other = insert_user(&pool, "other-user").await?;
		let first = Budget::create(&pool, &admin, &create_request()).await?;
		let second = Budget::create(&pool, &admin, &create_request()).await?;
		first.replace_assignments(&pool, &admin, &[], &[user, other]).await?;
		first.replace_assignments(&pool, &admin, &[], &[other]).await?;
		let response = Budget::assignments(&pool, &first.id).await?;
		assert_eq!(response.kinds, vec![AssignmentKind::User, AssignmentKind::Team]);
		assert_eq!(response.targets.iter().map(|target| (target.kind, target.id)).collect::<Vec<_>>(), vec![(AssignmentKind::User, Some(other))]);

		second.replace_assignments(&pool, &admin, &[], &[other]).await?;
		assert!(Budget::assignments(&pool, &first.id).await?.targets.is_empty());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_unknown_target_changes_nothing(pool: PgPool) -> TestResult {
		let admin = create_user(&pool).await?;
		let user = insert_user(&pool, "budget-user").await?;
		let budget = Budget::create(&pool, &admin, &create_request()).await?;
		budget.replace_assignments(&pool, &admin, &[], &[user]).await?;
		assert!(budget.replace_assignments(&pool, &admin, &[Uuid::new_v4()], &[]).await.is_err());
		assert_eq!(Budget::assignments(&pool, &budget.id).await?.targets.len(), 1);
		Ok(())
	}

	#[test]
	fn a_replace_request_only_takes_allowed_kinds_with_ids() {
		let request = |kind, id| ReplaceAssignmentsRequest { targets: vec![AssignmentRef { kind, id, role: None }] };
		let id = Some(Uuid::new_v4());
		assert!(request(AssignmentKind::Team, id).is_valid_for(&Budget::ASSIGNMENT_KINDS));
		assert!(!request(AssignmentKind::Role, id).is_valid_for(&Budget::ASSIGNMENT_KINDS));
		assert!(!request(AssignmentKind::Team, None).is_valid_for(&Budget::ASSIGNMENT_KINDS));
		assert!(!request(AssignmentKind::Everyone, id).is_valid_for(&[AssignmentKind::Everyone]));
		assert!(request(AssignmentKind::Everyone, None).is_valid_for(&[AssignmentKind::Everyone]));
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn assigning_and_removing_a_user_budget_is_audited(pool: PgPool) -> TestResult {
		let admin = create_user(&pool).await?;
		let user = insert_user(&pool, "budget-user").await?;
		let budget = Budget::create(&pool, &admin, &create_request()).await?;
		budget.replace_assignments(&pool, &admin, &[], &[user]).await?;
		budget.replace_assignments(&pool, &admin, &[], &[]).await?;

		let rows = events(&pool, user).await?;
		assert_eq!(rows.len(), 2);
		assert!(rows.iter().all(|row| row.0 == "user_budget_updated" && row.1 == Some(admin) && row.2 == "user"));
		assert_eq!(rows[0].3["after"]["budget_ids"], serde_json::json!([budget.id]));
		assert_eq!(rows[1].3["before"]["budget_ids"], serde_json::json!([budget.id]));
		assert_eq!(rows[1].3["after"]["budget_ids"], serde_json::json!([]));
		Ok(())
	}
}

#[cfg(test)]
mod spend_rollup_and_cache {
	use super::support::*;
	use crate::tests::gateway::support::job_state;
	use crate::types::*;
	use chrono::{Duration, Utc};
	use rust_decimal::Decimal;
	use sqlx::PgPool;
	use std::sync::Arc;
	use uuid::Uuid;

	async fn insert_usage_at(
		pool: &PgPool,
		(user_id, team_id, key_id): (Option<Uuid>, Option<Uuid>, Option<Uuid>),
		fixture: &Fixture,
		cost: Decimal,
		created_at: chrono::DateTime<Utc>,
	) -> TestResult {
		sqlx::query(
			"INSERT INTO usage_events (user_id, team_id, api_key_id, model_id, provider_id, request_type, cost_total, created_at)
			 VALUES ($1, $2, $3, $4, $5, 'gateway', $6, $7)",
		)
		.bind(user_id)
		.bind(team_id)
		.bind(key_id)
		.bind(fixture.model_id)
		.bind(fixture.provider_id)
		.bind(cost)
		.bind(created_at)
		.execute(pool)
		.await?;
		Ok(())
	}

	async fn create_typed_budget(pool: &PgPool, amount: &str, kind: &str, interval: &str, reset_strategy: &str) -> TestResult<Uuid> {
		Ok(sqlx::query_scalar(
			"INSERT INTO budgets (name, amount, kind, interval, reset_strategy, on_exceed)
			 VALUES ($1, $2::numeric, $3::budget_kind, $4::budget_interval, $5::budget_reset_strategy, 'block')
			 RETURNING id",
		)
		.bind(format!("Budget {}", Uuid::new_v4()))
		.bind(amount)
		.bind(kind)
		.bind(interval)
		.bind(reset_strategy)
		.fetch_one(pool)
		.await?)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn rollup_matches_calendar_rolling_anchored_and_mid_hour_resets(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let now = Utc::now();
		let rolling = create_typed_budget(&pool, "100", "pooled", "daily", "rolling").await?;
		let anchored = create_typed_budget(&pool, "100", "pooled", "weekly", "anchored").await?;
		let calendar = create_typed_budget(&pool, "100", "pooled", "monthly", "calendar").await?;

		let rolling_assign = assign(&pool, rolling, Some(fixture.user_id), None, None).await?;
		let anchored_assign = assign(&pool, anchored, None, Some(fixture.team_id), None).await?;
		let calendar_assign = assign(&pool, calendar, None, None, Some(fixture.key_id)).await?;

		sqlx::query("UPDATE budget_assignments SET assigned_at = $1 WHERE id = $2")
			.bind(now - Duration::days(10) - Duration::minutes(15))
			.bind(anchored_assign)
			.execute(&pool)
			.await?;

		let ids = (Some(fixture.user_id), Some(fixture.team_id), Some(fixture.key_id));
		insert_usage_at(&pool, ids, &fixture, Decimal::new(111, 2), now - Duration::days(2)).await?;
		insert_usage_at(&pool, ids, &fixture, Decimal::new(222, 2), now - Duration::hours(24) - Duration::minutes(5)).await?;
		insert_usage_at(&pool, ids, &fixture, Decimal::new(333, 2), now - Duration::hours(23) - Duration::minutes(40)).await?;
		insert_usage_at(&pool, ids, &fixture, Decimal::new(444, 2), now - Duration::minutes(10)).await?;

		let evaluated = Budget::evaluate(&pool, BudgetSubject::user_key(fixture.user_id, fixture.key_id)).await?;
		let by_assign = |id: Uuid| evaluated.iter().find(|row| row.assignment_id == id).map(|row| row.spent);
		assert_eq!(by_assign(rolling_assign), Some(Decimal::new(777, 2)));
		assert_eq!(by_assign(anchored_assign), Some(Decimal::new(1110, 2)));

		let raw_month_key: Decimal = sqlx::query_scalar(
			"SELECT COALESCE(SUM(cost_total), 0) FROM usage_events WHERE api_key_id = $1 AND created_at >= date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",
		)
		.bind(fixture.key_id)
		.fetch_one(&pool)
		.await?;
		assert_eq!(by_assign(calendar_assign), Some(raw_month_key));

		let reset_at = now - Duration::minutes(20);
		sqlx::query("INSERT INTO budget_reset_events (assignment_id, reset_at) VALUES ($1, $2)")
			.bind(calendar_assign)
			.bind(reset_at)
			.execute(&pool)
			.await?;
		let after_reset = Budget::evaluate(&pool, BudgetSubject::key(fixture.key_id)).await?;
		assert_eq!(after_reset[0].spent, Decimal::new(444, 2));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn rollup_handles_rotated_keys_service_keys_and_mutations(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let (rotated_key, _) = create_key(&pool, fixture.user_id, fixture.team_id, serde_json::json!(["inference:write"])).await?;
		let key_budget = create_typed_budget(&pool, "50", "pooled", "total", "calendar").await?;
		assign(&pool, key_budget, None, None, Some(fixture.key_id)).await?;
		assign(&pool, key_budget, None, None, Some(rotated_key)).await?;

		let now = Utc::now();
		insert_usage_at(&pool, (Some(fixture.user_id), Some(fixture.team_id), Some(fixture.key_id)), &fixture, Decimal::from(4), now).await?;
		insert_usage_at(&pool, (Some(fixture.user_id), Some(fixture.team_id), Some(rotated_key)), &fixture, Decimal::from(6), now).await?;
		let key_eval = Budget::evaluate(&pool, BudgetSubject::key(rotated_key)).await?;
		assert_eq!(key_eval[0].spent, Decimal::from(10));

		sqlx::query("UPDATE usage_events SET cost_total = 9 WHERE api_key_id = $1").bind(rotated_key).execute(&pool).await?;
		assert_eq!(Budget::evaluate(&pool, BudgetSubject::key(rotated_key)).await?[0].spent, Decimal::from(13));

		sqlx::query("DELETE FROM usage_events WHERE api_key_id = $1").bind(fixture.key_id).execute(&pool).await?;
		assert_eq!(Budget::evaluate(&pool, BudgetSubject::key(rotated_key)).await?[0].spent, Decimal::from(9));

		let svc_key = Uuid::new_v4();
		sqlx::query(
			"INSERT INTO gateway_api_keys (id, user_id, team_id, name, key_prefix, last_four, secret_hash, scopes)
			 VALUES ($1, NULL, $2, 'svc', 'oxc_svc', '0000', 'hash', '[\"inference:write\"]'::jsonb)",
		)
		.bind(svc_key)
		.bind(fixture.team_id)
		.execute(&pool)
		.await?;
		let team_budget = create_typed_budget(&pool, "20", "pooled", "daily", "calendar").await?;
		assign(&pool, team_budget, None, Some(fixture.team_id), None).await?;
		insert_usage_at(&pool, (None, Some(fixture.team_id), Some(svc_key)), &fixture, Decimal::from(5), now).await?;
		let svc_eval = Budget::evaluate(&pool, BudgetSubject::service_key(fixture.team_id, svc_key)).await?;
		assert_eq!(svc_eval.len(), 1);
		assert_eq!(svc_eval[0].spent, Decimal::from(14));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn cached_budget_admission_shares_ledger_with_web_chat_handles_resets_and_restarts(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget_id = create_typed_budget(&pool, "10", "pooled", "daily", "calendar").await?;
		let assignment_id = assign(&pool, budget_id, Some(fixture.user_id), None, None).await?;

		let mut state_val = (*job_state(pool.clone())).clone();
		state_val.gateway_cache = Arc::new(GatewayCache::with_ttl(std::time::Duration::from_secs(5)));
		let state = Arc::new(state_val);

		let context = context(&pool, &fixture.token).await?;
		let mut inf1 = GatewayProviderModel::resolve_inference_with_pin_cached(&pool, &state.gateway_cache, &context, "budget provider/paid", None).await?;
		GatewayProviderModel::reserve_budget_cached(&state, &context, &mut inf1, tokens(4)).await?;
		let id1 = inf1.budget_reservation_id().ok_or("missing reservation")?;
		state.budget_ledger.finalize(id1);
		state.budget_ledger.reconcile(id1, Decimal::from(4));
		spend(&pool, &fixture, Some(fixture.key_id), 4).await?;
		state.budget_ledger.settle(id1, None);
		drop(inf1);

		let web_chat = state
			.budget_ledger
			.reserve_for_model(&pool, BudgetSubject::user(fixture.user_id), &fixture.model_id, tokens(6))
			.await?;
		let web_id = web_chat.reservation.as_ref().ok_or("missing web reservation")?.id;
		state.budget_ledger.finalize(web_id);
		state.budget_ledger.reconcile(web_id, Decimal::from(6));
		spend(&pool, &fixture, None, 6).await?;
		state.budget_ledger.settle(web_id, None);
		drop(web_chat);

		let mut inf2 = GatewayProviderModel::resolve_inference_with_pin_cached(&pool, &state.gateway_cache, &context, "budget provider/paid", None).await?;
		assert!(matches!(
			GatewayProviderModel::reserve_budget_cached(&state, &context, &mut inf2, tokens(1)).await,
			Err(GatewayModelAccessError::BudgetExceeded)
		));

		Budget::reset(
			&pool,
			&BudgetResetRequest {
				assignment_id: Some(assignment_id),
				budget_id: None,
				team_id: None,
				user_id: None,
				kind: None,
				reason: Some("test reset".to_string()),
			},
			&fixture.user_id,
		)
		.await?;
		let mut inf3 = GatewayProviderModel::resolve_inference_with_pin_cached(&pool, &state.gateway_cache, &context, "budget provider/paid", None).await?;
		GatewayProviderModel::reserve_budget_cached(&state, &context, &mut inf3, tokens(2)).await?;
		drop(inf3);

		let restarted_ledger = BudgetLedger::spawn();
		let mut restarted_state = (*job_state(pool.clone())).clone();
		restarted_state.budget_ledger = restarted_ledger;
		restarted_state.gateway_cache = Arc::new(GatewayCache::with_ttl(std::time::Duration::from_secs(5)));
		let restarted = Arc::new(restarted_state);
		let mut inf4 = GatewayProviderModel::resolve_inference_with_pin_cached(&pool, &restarted.gateway_cache, &context, "budget provider/paid", None).await?;
		GatewayProviderModel::reserve_budget_cached(&restarted, &context, &mut inf4, tokens(9)).await?;
		Ok(())
	}

	#[test]
	fn gateway_cache_single_flight_and_touch_claim_prevent_stampede() {
		let cache = GatewayCache::with_ttl_isolated(std::time::Duration::from_millis(200));
		let key_id = Uuid::new_v4();
		assert!(cache.claim_key_touch(key_id));
		assert!(!cache.claim_key_touch(key_id));

		let subj = BudgetSubject::user(Uuid::new_v4());
		let now = std::time::Instant::now();
		cache.set_budgets_empty_at(subj, 1, now);
		assert!(cache.get_budgets_at(subj, now).is_some());

		let soft_expired = now + std::time::Duration::from_millis(120);
		let first = cache.get_budgets_at(subj, soft_expired);
		let second = cache.get_budgets_at(subj, soft_expired);
		assert!(first.is_none());
		assert!(second.is_some());

		let hard_expired = now + std::time::Duration::from_millis(220);
		assert!(cache.get_budgets_at(subj, hard_expired).is_none(), "nothing is served past the TTL");
	}

	async fn insert_usage_in(tx: &mut sqlx::PgConnection, fixture: &Fixture, team_id: Uuid, cost: i64) -> TestResult<StoredUsage> {
		sqlx::query(
			"INSERT INTO usage_events (user_id, team_id, api_key_id, model_id, provider_id, request_type, cost_total)
			 VALUES ($1, $2, $3, $4, $5, 'gateway', $6)",
		)
		.bind(fixture.user_id)
		.bind(team_id)
		.bind(fixture.key_id)
		.bind(fixture.model_id)
		.bind(fixture.provider_id)
		.bind(Decimal::from(cost))
		.execute(&mut *tx)
		.await?;
		Ok(UsageEvent::stored_in(&mut *tx, Some(team_id)).await?)
	}

	fn cached_request(cost: i64) -> CachedAdmitRequest {
		CachedAdmitRequest {
			estimated_cost: Decimal::from(cost),
			budget_epoch: 1,
			spend_ttl: std::time::Duration::from_secs(60),
			within: None,
		}
	}

	fn seed_request(cost: i64, epoch: u64, snapshot: SpendSnapshot) -> SeedAdmitRequest {
		SeedAdmitRequest {
			estimated_cost: Decimal::from(cost),
			epoch,
			budget_epoch: 1,
			within: None,
			snapshot,
		}
	}

	async fn cached_room(ledger: &BudgetLedger, specs: &[BudgetCachedSpec]) -> TestResult<usize> {
		let mut admitted = Vec::new();
		while admitted.len() < 50 {
			match ledger.try_admit_cached(specs.to_vec(), cached_request(1)).await {
				Ok(Some(admission)) => admitted.push(admission),
				Ok(None) => return Err("spend was not cached".into()),
				Err(BudgetError::Exceeded) => return Ok(admitted.len()),
				Err(error) => return Err(error.into()),
			}
		}
		Err("the budget never refused".into())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn reload_counts_each_settle_once_whether_or_not_it_read_the_row(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let budget = create_typed_budget(&pool, "20", "pooled", "daily", "calendar").await?;
		assign(&pool, budget, Some(fixture.user_id), None, None).await?;
		let subject = context(&pool, &fixture.token).await?.budget_subject();
		let ledger = BudgetLedger::spawn();
		let defs = Budget::cached_defs(&pool, subject).await?;
		let specs = Budget::specs_from_defs(subject.user_id, &defs);

		let load = ledger.start_load();
		let (seeds, snapshot) = Budget::seeds_from_defs(&pool, subject.user_id, &defs).await?;
		let first = ledger.admit_and_seed(seeds, seed_request(6, load.epoch(), snapshot)).await?;
		drop(load);
		let first_id = first.reservation.as_ref().ok_or("missing reservation")?.id;
		let reload = ledger.start_load();
		let mut tx = pool.begin().await?;
		let stored = insert_usage_in(&mut tx, &fixture, fixture.team_id, 6).await?;
		tx.commit().await?;
		ledger.reconcile(first_id, Decimal::from(6));
		ledger.settle(first_id, Some(stored));
		drop(first);
		let (seeds, snapshot) = Budget::seeds_from_defs(&pool, subject.user_id, &defs).await?;
		assert!(snapshot.counted(stored.xid));
		drop(ledger.admit_and_seed(seeds, seed_request(0, reload.epoch(), snapshot)).await?);
		drop(reload);
		assert_eq!(cached_room(&ledger, &specs).await?, 14, "a settle the reload already read counts once");

		let second = ledger.try_admit_cached(specs.clone(), cached_request(3)).await?.ok_or("spend was not cached")?;
		let second_id = second.reservation.as_ref().ok_or("missing reservation")?.id;
		let reload = ledger.start_load();
		let mut tx = pool.begin().await?;
		let stored = insert_usage_in(&mut tx, &fixture, fixture.team_id, 3).await?;
		let (seeds, snapshot) = Budget::seeds_from_defs(&pool, subject.user_id, &defs).await?;
		assert!(!snapshot.counted(stored.xid));
		tx.commit().await?;
		ledger.reconcile(second_id, Decimal::from(3));
		ledger.settle(second_id, Some(stored));
		drop(second);
		drop(ledger.admit_and_seed(seeds, seed_request(0, reload.epoch(), snapshot)).await?);
		drop(reload);
		assert_eq!(cached_room(&ledger, &specs).await?, 11, "a settle the reload did not read still counts");

		let third = ledger.try_admit_cached(specs.clone(), cached_request(1)).await?.ok_or("spend was not cached")?;
		let third_id = third.reservation.as_ref().ok_or("missing reservation")?.id;
		let reload = ledger.start_load();
		let mut tx = pool.begin().await?;
		let stored = insert_usage_in(&mut tx, &fixture, fixture.team_id, 1).await?;
		tx.commit().await?;
		let (seeds, snapshot) = Budget::seeds_from_defs(&pool, subject.user_id, &defs).await?;
		drop(ledger.admit_and_seed(seeds, seed_request(0, reload.epoch(), snapshot)).await?);
		drop(reload);
		ledger.reconcile(third_id, Decimal::ONE);
		ledger.settle(third_id, Some(stored));
		drop(third);
		assert_eq!(cached_room(&ledger, &specs).await?, 10, "a late settle of a row the reload read adds nothing");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn settled_usage_only_counts_for_the_pooled_budget_of_its_own_team(pool: PgPool) -> TestResult {
		let fixture = fixture(&pool, 1_000_000.0).await?;
		let other_team = crate::tests::gateway::support::create_team(&pool, fixture.user_id, "Other team", true).await?;
		let budget = create_typed_budget(&pool, "4", "pooled", "daily", "calendar").await?;
		assign(&pool, budget, None, Some(other_team), None).await?;
		let subject = context(&pool, &fixture.token).await?.budget_subject();
		let ledger = BudgetLedger::spawn();
		let defs = Budget::cached_defs(&pool, subject).await?;
		let specs = Budget::specs_from_defs(subject.user_id, &defs);

		let load = ledger.start_load();
		let (seeds, snapshot) = Budget::seeds_from_defs(&pool, subject.user_id, &defs).await?;
		let own_team = ledger.admit_and_seed(seeds, seed_request(4, load.epoch(), snapshot)).await?;
		drop(load);
		let own_id = own_team.reservation.as_ref().ok_or("missing reservation")?.id;
		let mut tx = pool.begin().await?;
		let stored = insert_usage_in(&mut tx, &fixture, fixture.team_id, 4).await?;
		tx.commit().await?;
		ledger.reconcile(own_id, Decimal::from(4));
		ledger.settle(own_id, Some(stored));
		drop(own_team);
		assert_eq!(cached_room(&ledger, &specs).await?, 4, "the other team's pool is untouched");
		let evaluated = Budget::evaluate(&pool, subject).await?;
		assert_eq!(evaluated[0].spent, Decimal::ZERO);

		let pooled = ledger.try_admit_cached(specs.clone(), cached_request(1)).await?.ok_or("spend was not cached")?;
		let pooled_id = pooled.reservation.as_ref().ok_or("missing reservation")?.id;
		let mut tx = pool.begin().await?;
		let stored = insert_usage_in(&mut tx, &fixture, other_team, 1).await?;
		tx.commit().await?;
		ledger.reconcile(pooled_id, Decimal::ONE);
		ledger.settle(pooled_id, Some(stored));
		drop(pooled);
		assert_eq!(cached_room(&ledger, &specs).await?, 3, "usage stored for the other team counts there");
		Ok(())
	}

	async fn seed_spend(ledger: &BudgetLedger, spec: BudgetCachedSpec) -> TestResult {
		let load = ledger.start_load();
		let seed = crate::types::BudgetSeed {
			check: BudgetCheck {
				scope: spec.scope,
				amount: spec.amount,
				spent: Decimal::ZERO,
				action: spec.action,
			},
			window_start: spec.window_start,
			rolling: spec.rolling,
			reset_cutoff: spec.reset_cutoff,
			pooled_team: None,
		};
		drop(ledger.admit_and_seed(vec![seed], seed_request(0, load.epoch(), SpendSnapshot::default())).await?);
		Ok(())
	}

	fn ledger_spec(window_start: chrono::DateTime<Utc>, rolling: bool, reset_cutoff: Option<chrono::DateTime<Utc>>) -> BudgetCachedSpec {
		BudgetCachedSpec {
			scope: BudgetScope {
				assignment_id: Uuid::nil(),
				user_id: None,
			},
			amount: Decimal::from(10),
			action: BudgetAction::Block,
			window_start,
			rolling,
			reset_cutoff,
		}
	}

	#[tokio::test]
	async fn settled_usage_from_before_the_window_adds_nothing() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let window_start = Utc::now();
		let spec = ledger_spec(window_start, false, None);
		seed_spend(&ledger, spec).await?;
		for (created_at, room) in [(window_start - chrono::Duration::hours(1), 10), (window_start, 8)] {
			let admission = ledger.try_admit_cached(vec![spec], cached_request(2)).await?.ok_or("spend was not cached")?;
			let id = admission.reservation.as_ref().ok_or("missing reservation")?.id;
			ledger.reconcile(id, Decimal::from(2));
			ledger.settle(
				id,
				Some(StoredUsage {
					xid: 1,
					created_at,
					team_id: None,
				}),
			);
			drop(admission);
			assert_eq!(cached_room(&ledger, &[spec]).await?, room);
		}
		Ok(())
	}

	#[tokio::test]
	async fn rolling_spend_is_not_shared_between_reset_cutoffs() -> TestResult {
		let ledger = BudgetLedger::spawn();
		let now = Utc::now();
		let reset = ledger_spec(now - chrono::Duration::minutes(5), true, Some(now - chrono::Duration::minutes(5)));
		let unreset = ledger_spec(now - chrono::Duration::days(1), true, None);
		seed_spend(&ledger, reset).await?;
		assert!(
			ledger.try_admit_cached(vec![unreset], cached_request(1)).await?.is_none(),
			"a member without the reset reads its own spend"
		);
		seed_spend(&ledger, unreset).await?;
		assert!(
			ledger.try_admit_cached(vec![reset], cached_request(1)).await?.is_none(),
			"the reset member reads its own spend"
		);
		assert!(ledger.try_admit_cached(vec![unreset], cached_request(1)).await?.is_some());
		Ok(())
	}

	#[tokio::test]
	async fn ledger_settled_stays_empty_without_in_flight_loads() -> Result<(), Box<dyn std::error::Error>> {
		let ledger = BudgetLedger::spawn();
		let now = Utc::now();
		let scope = BudgetScope {
			assignment_id: Uuid::new_v4(),
			user_id: Some(Uuid::new_v4()),
		};
		let seed_load = ledger.start_load();
		let seed = crate::types::BudgetSeed {
			check: BudgetCheck {
				scope,
				amount: Decimal::from(10_000),
				spent: Decimal::ZERO,
				action: BudgetAction::Block,
			},
			window_start: now,
			rolling: false,
			reset_cutoff: None,
			pooled_team: None,
		};
		let seed_req = crate::types::SeedAdmitRequest {
			estimated_cost: Decimal::ONE,
			epoch: seed_load.epoch(),
			budget_epoch: 1,
			within: None,
			snapshot: crate::types::SpendSnapshot::default(),
		};
		let seeded = ledger.admit_and_seed(vec![seed], seed_req).await?;
		drop(seed_load);
		let first_id = seeded.reservation.as_ref().ok_or("missing seed reservation")?.id;
		ledger.reconcile(first_id, Decimal::ONE);
		ledger.settle(first_id, None);
		drop(seeded);

		let spec = crate::types::BudgetCachedSpec {
			scope,
			amount: Decimal::from(10_000),
			action: BudgetAction::Block,
			window_start: now,
			rolling: false,
			reset_cutoff: None,
		};
		let req = crate::types::CachedAdmitRequest {
			estimated_cost: Decimal::ONE,
			budget_epoch: 1,
			spend_ttl: std::time::Duration::from_secs(60),
			within: None,
		};
		for _ in 0..500 {
			let admission = ledger.try_admit_cached(vec![spec], req).await?.ok_or("expected cached admission")?;
			let id = admission.reservation.as_ref().ok_or("missing reservation")?.id;
			ledger.reconcile(id, Decimal::ONE);
			ledger.settle(id, None);
		}
		let idle_counts = ledger.memory_counts().await?;
		assert_eq!(idle_counts.settled_entries, 0, "no settled entries should accumulate without in-flight DB loads");
		assert_eq!(idle_counts.cached_spend, 1);

		let in_flight = ledger.start_load();
		let during = ledger.try_admit_cached(vec![spec], req).await?.ok_or("expected cached admission")?;
		let during_id = during.reservation.as_ref().ok_or("missing reservation")?.id;
		ledger.reconcile(during_id, Decimal::from(5));
		ledger.settle(during_id, None);
		assert_eq!(ledger.memory_counts().await?.settled_entries, 1);
		drop(in_flight);
		Ok(())
	}

	#[tokio::test]
	async fn ledger_cached_spend_stays_capped_under_high_cardinality() -> Result<(), Box<dyn std::error::Error>> {
		let ledger = BudgetLedger::spawn();
		let now = Utc::now();
		for _ in 0..5_000 {
			let s = BudgetScope {
				assignment_id: Uuid::new_v4(),
				user_id: None,
			};
			let g = ledger.start_load();
			let seed = crate::types::BudgetSeed {
				check: BudgetCheck {
					scope: s,
					amount: Decimal::from(100),
					spent: Decimal::ZERO,
					action: BudgetAction::Block,
				},
				window_start: now,
				rolling: false,
				reset_cutoff: None,
				pooled_team: None,
			};
			let req = crate::types::SeedAdmitRequest {
				estimated_cost: Decimal::ONE,
				epoch: g.epoch(),
				budget_epoch: 1,
				within: None,
				snapshot: crate::types::SpendSnapshot::default(),
			};
			let a = ledger.admit_and_seed(vec![seed], req).await?;
			drop(g);
			drop(a);
		}
		let capped = ledger.memory_counts().await?;
		assert!(capped.cached_spend <= 4_096, "cached_spend must stay capped: got {}", capped.cached_spend);
		Ok(())
	}

	#[test]
	fn sharded_gateway_cache_stays_bounded_under_high_cardinality() {
		let cache = GatewayCache::with_ttl(std::time::Duration::from_secs(60));
		let cred_epoch = crate::types::gateway::cache::credentials_epoch();
		let budget_epoch = crate::types::gateway::cache::budgets_epoch();
		for _ in 0..10_000 {
			let key_id = Uuid::new_v4();
			cache.put_credential(key_id, None, cred_epoch);
			cache.set_budgets_empty(BudgetSubject::key(key_id), budget_epoch);
			let _ = cache.claim_key_touch(key_id);
		}
		let (creds, _models, _guards, budgets, touched) = cache.entry_counts();
		assert!(creds <= 4_096, "credentials exceeded cap: {creds}");
		assert!(budgets <= 4_096, "budgets exceeded cap: {budgets}");
		assert!(touched <= 4_096, "last_touched exceeded cap: {touched}");
		assert!(creds >= 2_048, "partial shard eviction should preserve at least half the cache, not wipe it: {creds}");
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn batched_user_overview_matches_evaluate_and_paginates(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		use super::support::{assign, create_budget, fixture, spend};
		let f1 = fixture(&pool, 1_000_000.0).await?;
		let _user2: Uuid = sqlx::query_scalar("INSERT INTO users (email, username, password_hash) VALUES ('second@example.com', 'second', 'x') RETURNING id")
			.fetch_one(&pool)
			.await?;
		let b_user = create_budget(&pool, "100", "block").await?;
		let b_team = create_budget(&pool, "50", "warn").await?;
		assign(&pool, b_user, Some(f1.user_id), None, None).await?;
		assign(&pool, b_team, None, Some(f1.team_id), None).await?;
		spend(&pool, &f1, Some(f1.key_id), 25).await?;

		let page1 = Budget::user_overview(&pool, &PageQuery { page: Some(1), size: Some(1) }, None).await?;
		assert_eq!(page1.items.len(), 1);
		assert!(page1.has_more);

		let all = Budget::user_overview(&pool, &PageQuery { page: Some(1), size: Some(50) }, None).await?;
		let row1 = all.items.iter().find(|r| r.user_id == f1.user_id).ok_or("missing f1")?;
		let direct = Budget::evaluate(&pool, BudgetSubject::user(f1.user_id)).await?;
		assert_eq!(row1.budgets.len(), direct.len());
		let direct_spent: Decimal = direct.iter().map(|b| b.spent).sum();
		assert_eq!(row1.spent, direct_spent);
		assert_eq!(row1.spent, Decimal::from(50));

		// Searching by team name matches team members before pagination.
		sqlx::query("UPDATE teams SET name = 'Platform Alpha' WHERE id = $1").bind(f1.team_id).execute(&pool).await?;
		let by_team = Budget::user_overview(&pool, &PageQuery { page: Some(1), size: Some(1) }, Some("Platform Alpha")).await?;
		assert_eq!(by_team.items.len(), 1);
		assert_eq!(by_team.items[0].user_id, f1.user_id);
		assert!(!by_team.has_more);

		let key_budget = create_budget(&pool, "20", "block").await?;
		assign(&pool, key_budget, None, None, Some(f1.key_id)).await?;
		let key_evals = Budget::evaluate_active_key_budgets(&pool, 100).await?;
		let key_eval = key_evals.iter().find(|k| k.key_id == f1.key_id).ok_or("missing key eval")?;
		let direct_key = Budget::evaluate(&pool, BudgetSubject::key(f1.key_id)).await?;
		assert_eq!(key_eval.budgets.len(), direct_key.len());
		assert_eq!(key_eval.budgets[0].spent, direct_key[0].spent);
		Ok(())
	}
}
