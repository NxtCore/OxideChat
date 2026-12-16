use super::{
	REQUEST_LOG_SCOPE_TEAM_SERVICE, RequestLogQuery, RequestLogScopeError,
	DEFAULT_REQUEST_LOG_RETENTION_DAYS, REQUEST_LOG_EXPORT_LIMIT, RequestLog, RequestLogAbort, RequestLogErrorCategory, RequestLogFailure, RequestLogFilter, RequestLogRecord, RequestLogResponse, RequestLogStatus,
	RequestLogSummary, RequestLogTrace,
};
use crate::types::{BaseType, Page, PageQuery, Team};
use chrono::Utc;
use rust_decimal::Decimal;
use sqlx::{PgPool, Postgres};
use uuid::Uuid;

impl BaseType for RequestLog {}

struct RequestLogBatchColumns<'a> {
	user_ids: Vec<Option<Uuid>>,
	team_ids: Vec<Option<Uuid>>,
	api_key_ids: Vec<Option<Uuid>>,
	model_ids: Vec<Option<Uuid>>,
	public_model_ids: Vec<&'a str>,
	request_types: Vec<&'a str>,
	statuses: Vec<&'static str>,
	status_codes: Vec<Option<i32>>,
	input_tokens: Vec<i32>,
	output_tokens: Vec<i32>,
	reasoning_tokens: Vec<i32>,
	cost_totals: Vec<Decimal>,
	request_ids: Vec<Option<Uuid>>,
	providers: Vec<Option<&'a str>>,
	error_categories: Vec<Option<&'static str>>,
	streamings: Vec<bool>,
	latencies: Vec<Option<i32>>,
	finish_reasons: Vec<Option<&'a str>>,
	ttfts: Vec<Option<i32>>,
	preset_ids: Vec<Option<Uuid>>,
	gateway_model_ids: Vec<Option<Uuid>>,
}

impl<'a> RequestLogBatchColumns<'a> {
	fn from_records(records: &[RequestLogRecord<'a>]) -> Self {
		let len = records.len();
		let mut cols = Self {
			user_ids: Vec::with_capacity(len),
			team_ids: Vec::with_capacity(len),
			api_key_ids: Vec::with_capacity(len),
			model_ids: Vec::with_capacity(len),
			public_model_ids: Vec::with_capacity(len),
			request_types: Vec::with_capacity(len),
			statuses: Vec::with_capacity(len),
			status_codes: Vec::with_capacity(len),
			input_tokens: Vec::with_capacity(len),
			output_tokens: Vec::with_capacity(len),
			reasoning_tokens: Vec::with_capacity(len),
			cost_totals: Vec::with_capacity(len),
			request_ids: Vec::with_capacity(len),
			providers: Vec::with_capacity(len),
			error_categories: Vec::with_capacity(len),
			streamings: Vec::with_capacity(len),
			latencies: Vec::with_capacity(len),
			finish_reasons: Vec::with_capacity(len),
			ttfts: Vec::with_capacity(len),
			preset_ids: Vec::with_capacity(len),
			gateway_model_ids: Vec::with_capacity(len),
		};
		for params in records {
			cols.user_ids.push(params.user_id);
			cols.team_ids.push(params.team_id);
			cols.api_key_ids.push(params.api_key_id);
			cols.model_ids.push(params.model_id);
			cols.public_model_ids.push(params.public_model_id);
			cols.request_types.push(params.request_type);
			cols.statuses.push(params.status.as_str());
			cols.status_codes.push(params.status_code);
			cols.input_tokens.push(params.input_tokens);
			cols.output_tokens.push(params.output_tokens);
			cols.reasoning_tokens.push(params.reasoning_tokens);
			cols.cost_totals.push(params.cost_total);
			cols.request_ids.push(params.request_id);
			cols.providers.push(params.provider);
			cols.error_categories.push(params.error_category.map(RequestLogErrorCategory::as_str));
			cols.streamings.push(params.streaming);
			cols.latencies.push(params.latency_ms);
			cols.finish_reasons.push(params.finish_reason);
			cols.ttfts.push(params.time_to_first_token_ms);
			cols.preset_ids.push(params.preset_id);
			cols.gateway_model_ids.push(params.gateway_model_id);
		}
		cols
	}
}

impl RequestLog {
	/// Inserts one request log row.
	///
	/// A second row for the same request id is merged into the first, so a
	/// request never shows up twice. A success after a failed or interrupted
	/// attempt (a gateway model fallback) names the target that answered. A
	/// gateway model deleted while the request ran is stored as none.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be stored.
	pub async fn record(pool: &PgPool, params: RequestLogRecord<'_>) -> Result<Self, sqlx::Error> {
		sqlx::query_as::<_, Self>(
			r#"
			INSERT INTO gateway_request_logs (
				user_id, team_id, api_key_id, model_id, public_model_id, request_type, status, status_code,
				input_tokens, output_tokens, reasoning_tokens, cost_total, request_id, provider, error_category,
				streaming, latency_ms, finish_reason, time_to_first_token_ms, preset_id, gateway_model_id
			)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
				(SELECT id FROM gateway_models WHERE id = $21))
			ON CONFLICT (request_id) WHERE request_id IS NOT NULL DO UPDATE SET
				status = CASE
					WHEN gateway_request_logs.error_category IN ('interrupted', 'upstream') AND EXCLUDED.status = 'success' THEN 'success'
					ELSE gateway_request_logs.status
				END,
				status_code = COALESCE(gateway_request_logs.status_code, EXCLUDED.status_code),
				error_category = CASE
					WHEN gateway_request_logs.status = 'success' THEN NULL
					WHEN gateway_request_logs.error_category IN ('interrupted', 'upstream') AND EXCLUDED.status = 'success' THEN NULL
					ELSE COALESCE(gateway_request_logs.error_category, EXCLUDED.error_category)
				END,
				model_id = CASE WHEN EXCLUDED.status = 'success' THEN COALESCE(EXCLUDED.model_id, gateway_request_logs.model_id) ELSE gateway_request_logs.model_id END,
				provider = CASE
					WHEN EXCLUDED.status = 'success' THEN COALESCE(EXCLUDED.provider, gateway_request_logs.provider)
					ELSE COALESCE(gateway_request_logs.provider, EXCLUDED.provider)
				END,
				input_tokens = GREATEST(gateway_request_logs.input_tokens, EXCLUDED.input_tokens),
				output_tokens = GREATEST(gateway_request_logs.output_tokens, EXCLUDED.output_tokens),
				reasoning_tokens = GREATEST(gateway_request_logs.reasoning_tokens, EXCLUDED.reasoning_tokens),
				cost_total = GREATEST(gateway_request_logs.cost_total, EXCLUDED.cost_total),
				latency_ms = GREATEST(gateway_request_logs.latency_ms, EXCLUDED.latency_ms),
				finish_reason = COALESCE(EXCLUDED.finish_reason, gateway_request_logs.finish_reason),
				time_to_first_token_ms = COALESCE(EXCLUDED.time_to_first_token_ms, gateway_request_logs.time_to_first_token_ms),
				preset_id = COALESCE(gateway_request_logs.preset_id, EXCLUDED.preset_id),
				gateway_model_id = COALESCE(gateway_request_logs.gateway_model_id, EXCLUDED.gateway_model_id)
			RETURNING id, user_id, team_id, api_key_id, model_id, public_model_id, request_type, status, status_code,
			          input_tokens, output_tokens, reasoning_tokens, cost_total, created_at, request_id, provider,
			          error_category, streaming, latency_ms, finish_reason, time_to_first_token_ms, routed_from_model_id,
			          gateway_model_id, (SELECT m.model_id FROM models m WHERE m.id = gateway_request_logs.model_id) AS served_model_id
			"#,
		)
		.bind(params.user_id)
		.bind(params.team_id)
		.bind(params.api_key_id)
		.bind(params.model_id)
		.bind(params.public_model_id)
		.bind(params.request_type)
		.bind(params.status.as_str())
		.bind(params.status_code)
		.bind(params.input_tokens)
		.bind(params.output_tokens)
		.bind(params.reasoning_tokens)
		.bind(params.cost_total)
		.bind(params.request_id)
		.bind(params.provider)
		.bind(params.error_category.map(RequestLogErrorCategory::as_str))
		.bind(params.streaming)
		.bind(params.latency_ms)
		.bind(params.finish_reason)
		.bind(params.time_to_first_token_ms)
		.bind(params.preset_id)
		.bind(params.gateway_model_id)
		.fetch_one(pool)
		.await
	}

	/// Inserts a batch of gateway request logs using an existing pool or transaction.
	///
	/// # Errors
	/// Returns a database error when the batch insert fails (for example if two rows in the same batch share a `request_id`).
	pub async fn record_batch_in<'e, E>(executor: E, records: &[RequestLogRecord<'_>]) -> Result<(), sqlx::Error>
	where
		E: sqlx::Executor<'e, Database = Postgres>,
	{
		if records.is_empty() {
			return Ok(());
		}
		let cols = RequestLogBatchColumns::from_records(records);
		sqlx::query(
			r#"
			INSERT INTO gateway_request_logs (
				user_id, team_id, api_key_id, model_id, public_model_id, request_type, status, status_code,
				input_tokens, output_tokens, reasoning_tokens, cost_total, request_id, provider, error_category,
				streaming, latency_ms, finish_reason, time_to_first_token_ms, preset_id, gateway_model_id
			)
			SELECT
				r.user_id, r.team_id, r.api_key_id, r.model_id, r.public_model_id, r.request_type, r.status, r.status_code,
				r.input_tokens, r.output_tokens, r.reasoning_tokens, r.cost_total, r.request_id, r.provider, r.error_category,
				r.streaming, r.latency_ms, r.finish_reason, r.time_to_first_token_ms, r.preset_id,
				CASE WHEN r.gateway_model_id IS NOT NULL THEN (SELECT gm.id FROM gateway_models gm WHERE gm.id = r.gateway_model_id) END
			FROM UNNEST(
				$1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::text[], $7::text[], $8::int4[],
				$9::int4[], $10::int4[], $11::int4[], $12::numeric[], $13::uuid[], $14::text[], $15::text[],
				$16::bool[], $17::int4[], $18::text[], $19::int4[], $20::uuid[], $21::uuid[]
			) AS r(
				user_id, team_id, api_key_id, model_id, public_model_id, request_type, status, status_code,
				input_tokens, output_tokens, reasoning_tokens, cost_total, request_id, provider, error_category,
				streaming, latency_ms, finish_reason, time_to_first_token_ms, preset_id, gateway_model_id
			)
			ON CONFLICT (request_id) WHERE request_id IS NOT NULL DO UPDATE SET
				status = CASE
					WHEN gateway_request_logs.error_category IN ('interrupted', 'upstream') AND EXCLUDED.status = 'success' THEN 'success'
					ELSE gateway_request_logs.status
				END,
				status_code = COALESCE(gateway_request_logs.status_code, EXCLUDED.status_code),
				error_category = CASE
					WHEN gateway_request_logs.status = 'success' THEN NULL
					WHEN gateway_request_logs.error_category IN ('interrupted', 'upstream') AND EXCLUDED.status = 'success' THEN NULL
					ELSE COALESCE(gateway_request_logs.error_category, EXCLUDED.error_category)
				END,
				model_id = CASE WHEN EXCLUDED.status = 'success' THEN COALESCE(EXCLUDED.model_id, gateway_request_logs.model_id) ELSE gateway_request_logs.model_id END,
				provider = CASE
					WHEN EXCLUDED.status = 'success' THEN COALESCE(EXCLUDED.provider, gateway_request_logs.provider)
					ELSE COALESCE(gateway_request_logs.provider, EXCLUDED.provider)
				END,
				input_tokens = GREATEST(gateway_request_logs.input_tokens, EXCLUDED.input_tokens),
				output_tokens = GREATEST(gateway_request_logs.output_tokens, EXCLUDED.output_tokens),
				reasoning_tokens = GREATEST(gateway_request_logs.reasoning_tokens, EXCLUDED.reasoning_tokens),
				cost_total = GREATEST(gateway_request_logs.cost_total, EXCLUDED.cost_total),
				latency_ms = GREATEST(gateway_request_logs.latency_ms, EXCLUDED.latency_ms),
				finish_reason = COALESCE(EXCLUDED.finish_reason, gateway_request_logs.finish_reason),
				time_to_first_token_ms = COALESCE(EXCLUDED.time_to_first_token_ms, gateway_request_logs.time_to_first_token_ms),
				preset_id = COALESCE(gateway_request_logs.preset_id, EXCLUDED.preset_id),
				gateway_model_id = COALESCE(gateway_request_logs.gateway_model_id, EXCLUDED.gateway_model_id)
			"#,
		)
		.bind(&cols.user_ids)
		.bind(&cols.team_ids)
		.bind(&cols.api_key_ids)
		.bind(&cols.model_ids)
		.bind(&cols.public_model_ids)
		.bind(&cols.request_types)
		.bind(&cols.statuses)
		.bind(&cols.status_codes)
		.bind(&cols.input_tokens)
		.bind(&cols.output_tokens)
		.bind(&cols.reasoning_tokens)
		.bind(&cols.cost_totals)
		.bind(&cols.request_ids)
		.bind(&cols.providers)
		.bind(&cols.error_categories)
		.bind(&cols.streamings)
		.bind(&cols.latencies)
		.bind(&cols.finish_reasons)
		.bind(&cols.ttfts)
		.bind(&cols.preset_ids)
		.bind(&cols.gateway_model_ids)
		.execute(executor)
		.await?;
		Ok(())
	}

	/// Inserts an error row for a request that never produced a completion.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be stored.
	pub async fn record_failure(pool: &PgPool, trace: &RequestLogTrace<'_>, failure: RequestLogFailure) -> Result<Self, sqlx::Error> {
		Self::record(
			pool,
			RequestLogRecord {
				user_id: trace.owner.user_id,
				team_id: Some(trace.owner.team_id),
				api_key_id: Some(trace.owner.api_key_id),
				model_id: trace.model_id,
				public_model_id: trace.public_model_id,
				request_type: trace.request_type,
				status: RequestLogStatus::Error,
				status_code: failure.status_code,
				input_tokens: 0,
				output_tokens: 0,
				reasoning_tokens: 0,
				cost_total: Decimal::ZERO,
				request_id: Some(trace.context.request_id),
				provider: trace.provider,
				error_category: Some(failure.category),
				streaming: trace.streaming,
				latency_ms: Some(trace.context.latency_ms(Utc::now())),
				finish_reason: None,
				time_to_first_token_ms: None,
				preset_id: trace.preset_id,
				gateway_model_id: trace.gateway_model_id,
			},
		)
		.await
	}

	/// Notes that a guard rule sent the request to another model than `from`, the one the client asked for.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be updated.
	pub async fn mark_rerouted(pool: &PgPool, request_id: &Uuid, from: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query!("UPDATE gateway_request_logs SET routed_from_model_id = $2 WHERE request_id = $1", request_id, from)
			.execute(pool)
			.await?;
		Ok(())
	}

	/// Stores a failed request's log row; storage problems are logged and never fail the request.
	pub async fn log_failure(pool: &PgPool, trace: &RequestLogTrace<'_>, failure: RequestLogFailure) {
		if let Err(error) = Self::record_failure(pool, trace, failure).await {
			tracing::warn!(%error, category = failure.category.as_str(), "failed to record gateway request failure");
		}
	}

	/// Lists the caller's request logs, newest first, one page at a time.
	///
	/// # Errors
	///
	/// Returns an error when the rows cannot be read.
	pub async fn list(pool: &PgPool, filter: RequestLogFilter, page: &PageQuery) -> Result<Page<RequestLogResponse>, sqlx::Error> {
		let pagination = Self::pagination(page);
		let rows = Self::bind_filter(sqlx::query_as::<_, Self>(Self::SELECT), &filter)
			.bind(pagination.limit)
			.bind(pagination.offset)
			.fetch_all(pool)
			.await?;
		let has_more = rows.len() > pagination.page_size;
		let items = rows.into_iter().take(pagination.page_size).map(|row| row.to_response()).collect();
		Ok(Page { has_more, items })
	}

	/// Lists every request log matching the filter, bounded by the export limit.
	///
	/// # Errors
	///
	/// Returns an error when the rows cannot be read.
	pub async fn list_for_export(pool: &PgPool, filter: RequestLogFilter) -> Result<Vec<RequestLogResponse>, sqlx::Error> {
		let rows = Self::bind_filter(sqlx::query_as::<_, Self>(Self::SELECT), &filter)
			.bind(REQUEST_LOG_EXPORT_LIMIT)
			.bind(0_i64)
			.fetch_all(pool)
			.await?;
		Ok(rows.into_iter().map(|row| row.to_response()).collect())
	}

	/// Summarizes the logged requests matching the filter.
	///
	/// # Errors
	///
	/// Returns an error when the rows cannot be read.
	pub async fn summary(pool: &PgPool, filter: RequestLogFilter) -> Result<RequestLogSummary, sqlx::Error> {
		Self::bind_filter(
			sqlx::query_as::<_, RequestLogSummary>(
			r#"
			SELECT COUNT(*) AS total_requests,
			       COUNT(*) FILTER (WHERE status = 'error') AS error_requests,
			       COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours') AS requests_24h,
			       COALESCE(SUM(input_tokens), 0)::bigint AS input_tokens,
			       COALESCE(SUM(output_tokens), 0)::bigint AS output_tokens,
			       COALESCE(SUM(cost_total), 0) AS cost_total,
			       MAX(created_at) AS last_request_at
			FROM gateway_request_logs
			WHERE ($1::uuid IS NULL OR user_id = $1)
			  AND ($2::uuid IS NULL OR team_id = $2)
			  AND ($3::uuid IS NULL OR api_key_id = $3)
			  AND ($4::text IS NULL OR status = $4)
			  AND ($5::text IS NULL OR error_category = $5)
			  AND ($6::text IS NULL OR POSITION(LOWER($6) IN LOWER(public_model_id)) > 0)
			  AND ($7::text IS NULL OR LOWER(provider) = LOWER($7))
			  AND ($8::timestamptz IS NULL OR created_at >= $8)
			  AND ($9::timestamptz IS NULL OR created_at <= $9)
			  AND (NOT $10::bool OR user_id IS NULL)
			"#,
			),
			&filter,
		)
		.fetch_one(pool)
		.await
	}

	/// Returns the user's retention in days, defaulting when unset.
	///
	/// # Errors
	///
	/// Returns an error when the setting cannot be read.
	pub async fn retention_days(pool: &PgPool, user_id: &Uuid) -> Result<i32, sqlx::Error> {
		let days: Option<i32> = sqlx::query_scalar("SELECT retention_days FROM request_log_retention WHERE user_id = $1")
			.bind(user_id)
			.fetch_optional(pool)
			.await?;
		Ok(days.unwrap_or(DEFAULT_REQUEST_LOG_RETENTION_DAYS))
	}

	/// Stores the user's retention in days.
	///
	/// # Errors
	///
	/// Returns an error when the setting cannot be stored.
	pub async fn set_retention_days(pool: &PgPool, user_id: &Uuid, retention_days: i32) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
			INSERT INTO request_log_retention (user_id, retention_days)
			VALUES ($1, $2)
			ON CONFLICT (user_id) DO UPDATE SET retention_days = $2, updated_at = NOW()
			"#,
		)
		.bind(user_id)
		.bind(retention_days)
		.execute(pool)
		.await?;
		Ok(())
	}

	/// Deletes request logs past each user's retention in bounded batches.
	///
	/// # Errors
	///
	/// Returns an error when the rows cannot be deleted.
	pub async fn prune(pool: &PgPool) -> Result<u64, sqlx::Error> {
		Self::prune_batched(pool, 5_000).await
	}

	pub(crate) async fn prune_batched(pool: &PgPool, batch_size: i64) -> Result<u64, sqlx::Error> {
		let batch_size = batch_size.max(1);
		let min_retention_days: i32 = sqlx::query_scalar(
			r#"
			SELECT LEAST($1::int, COALESCE(MIN(retention_days), $1::int))
			FROM request_log_retention
			"#,
		)
		.bind(DEFAULT_REQUEST_LOG_RETENTION_DAYS)
		.fetch_one(pool)
		.await?;

		let mut total_deleted: u64 = 0;
		loop {
			let result = sqlx::query(
				r#"
				WITH expired AS (
					SELECT r.id
					FROM gateway_request_logs r
					LEFT JOIN request_log_retention rr ON rr.user_id = r.user_id
					WHERE r.created_at < NOW() - make_interval(days => $1)
					  AND r.created_at < NOW() - make_interval(days => COALESCE(rr.retention_days, $2))
					ORDER BY r.created_at ASC
					LIMIT $3
				)
				DELETE FROM gateway_request_logs r
				USING expired
				WHERE r.id = expired.id
				"#,
			)
			.bind(min_retention_days)
			.bind(DEFAULT_REQUEST_LOG_RETENTION_DAYS)
			.bind(batch_size)
			.execute(pool)
			.await?;
			let deleted = result.rows_affected();
			total_deleted = total_deleted.saturating_add(deleted);
			if deleted < u64::try_from(batch_size).unwrap_or(u64::MAX) {
				break;
			}
		}
		Ok(total_deleted)
	}
}

impl RequestLogAbort {
	#[must_use]
	/// Captures what the log row of an interrupted response needs.
	pub fn new(pool: &PgPool, trace: &RequestLogTrace<'_>) -> Self {
		Self {
			pool: pool.clone(),
			context: trace.context,
			owner: trace.owner,
			request_type: trace.request_type.to_owned(),
			public_model_id: trace.public_model_id.to_owned(),
			model_id: trace.model_id,
			provider: trace.provider.map(str::to_owned),
			streaming: trace.streaming,
			preset_id: trace.preset_id,
			gateway_model_id: trace.gateway_model_id,
		}
	}

	/// Stores the interrupted request in the background; does nothing outside a Tokio runtime.
	///
	/// A request that already reported usage keeps its row, because rows merge by request id.
	pub fn record_in_background(self) {
		let Ok(runtime) = tokio::runtime::Handle::try_current() else {
			return;
		};
		runtime.spawn(async move {
			let trace = RequestLogTrace {
				context: self.context,
				owner: self.owner,
				request_type: &self.request_type,
				public_model_id: &self.public_model_id,
				model_id: self.model_id,
				provider: self.provider.as_deref(),
				streaming: self.streaming,
				preset_id: self.preset_id,
				gateway_model_id: self.gateway_model_id,
			};
			let failure = RequestLogFailure {
				category: RequestLogErrorCategory::Interrupted,
				status_code: None,
			};
			if let Err(error) = RequestLog::record_failure(&self.pool, &trace, failure).await {
				tracing::warn!(%error, "failed to record interrupted gateway request");
			}
		});
	}
}

impl RequestLogQuery {
	/// Resolves the filter for the caller, checking team administration for the service scope.
	///
	/// # Errors
	///
	/// Returns `RequestLogScopeError::Forbidden` when the caller is not a member of the requested team,
	/// `RequestLogScopeError::AdminRequired` when the caller is a member but not a team admin,
	/// and `RequestLogScopeError::Database` when membership cannot be checked.
	pub async fn scoped_filter(&self, pool: &PgPool, user_id: &Uuid, installation_admin: bool) -> Result<RequestLogFilter, RequestLogScopeError> {
		if self.scope.as_deref() != Some(REQUEST_LOG_SCOPE_TEAM_SERVICE) {
			return Ok(self.filter(*user_id));
		}
		let team_id = self.team_id.ok_or(RequestLogScopeError::Forbidden)?;
		if !installation_admin && !Team::is_admin(pool, &team_id, user_id).await? {
			return Err(if Team::is_member(pool, &team_id, user_id).await? {
				RequestLogScopeError::AdminRequired
			} else {
				RequestLogScopeError::Forbidden
			});
		}
		let mut filter = self.filter(*user_id);
		filter.user_id = None;
		filter.service_accounts_only = true;
		Ok(filter)
	}
}

impl RequestLog {
	const SELECT: &str = r#"
		SELECT id, user_id, team_id, api_key_id, model_id, public_model_id, request_type, status, status_code,
		       input_tokens, output_tokens, reasoning_tokens, cost_total, created_at, request_id, provider,
		       error_category, streaming, latency_ms, finish_reason, time_to_first_token_ms, routed_from_model_id,
		       gateway_model_id, (SELECT m.model_id FROM models m WHERE m.id = gateway_request_logs.model_id) AS served_model_id
		FROM gateway_request_logs
		WHERE ($1::uuid IS NULL OR user_id = $1)
		  AND ($2::uuid IS NULL OR team_id = $2)
		  AND ($3::uuid IS NULL OR api_key_id = $3)
		  AND ($4::text IS NULL OR status = $4)
		  AND ($5::text IS NULL OR error_category = $5)
		  AND ($6::text IS NULL OR POSITION(LOWER($6) IN LOWER(public_model_id)) > 0)
		  AND ($7::text IS NULL OR LOWER(provider) = LOWER($7))
		  AND ($8::timestamptz IS NULL OR created_at >= $8)
		  AND ($9::timestamptz IS NULL OR created_at <= $9)
		  AND (NOT $10::bool OR user_id IS NULL)
		ORDER BY created_at DESC
		LIMIT $11 OFFSET $12
		"#;

	fn bind_filter<'q, O>(
		query: sqlx::query::QueryAs<'q, sqlx::Postgres, O, sqlx::postgres::PgArguments>,
		filter: &'q RequestLogFilter,
	) -> sqlx::query::QueryAs<'q, sqlx::Postgres, O, sqlx::postgres::PgArguments> {
		query
			.bind(filter.user_id)
			.bind(filter.team_id)
			.bind(filter.api_key_id)
			.bind(filter.status.map(RequestLogStatus::as_str))
			.bind(filter.error_category.map(RequestLogErrorCategory::as_str))
			.bind(filter.model.as_deref())
			.bind(filter.provider.as_deref())
			.bind(filter.from)
			.bind(filter.to)
			.bind(filter.service_accounts_only)
	}
}
