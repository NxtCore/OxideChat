use super::{AnalyticsDayModelRow, AnalyticsRow, ApiKeyAnalyticsRow, UsageEvent, UsageEventRecord, UsageFilter};
use crate::types::StoredUsage;
use chrono::{DateTime, Duration, Utc};
use rust_decimal::Decimal;
use sqlx::{PgPool, Postgres};
use std::collections::HashMap;
use uuid::Uuid;

#[derive(sqlx::FromRow)]
struct ProviderSpendRow {
	provider_id: Uuid,
	spent_amount: Decimal,
}

impl UsageEvent {
	pub async fn current_month_spend_by_provider(pool: &PgPool, provider_ids: &[Uuid]) -> Result<HashMap<Uuid, Decimal>, sqlx::Error> {
		if provider_ids.is_empty() {
			return Ok(HashMap::new());
		}
		let rows = sqlx::query_as::<_, ProviderSpendRow>(
			r#"SELECT provider_id AS provider_id, COALESCE(SUM(cost_total), 0)::numeric AS spent_amount
			   FROM usage_events
			   WHERE provider_id = ANY($1)
			     AND created_at >= date_trunc('month', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
			     AND created_at < (date_trunc('month', NOW() AT TIME ZONE 'UTC') + INTERVAL '1 month') AT TIME ZONE 'UTC'
			   GROUP BY provider_id"#,
		)
		.bind(provider_ids)
		.fetch_all(pool)
		.await?;
		let mut result = HashMap::with_capacity(provider_ids.len());
		result.extend(provider_ids.iter().copied().map(|id| (id, Decimal::ZERO)));
		result.extend(rows.into_iter().map(|row| (row.provider_id, row.spent_amount)));
		Ok(result)
	}

	#[cfg(test)]
	pub async fn record(pool: &PgPool, params: UsageEventRecord<'_>) -> Result<Self, sqlx::Error> {
		Self::insert(pool, params).await
	}

	/// Inserts one usage event in a transaction of its own and returns how its row was stored.
	///
	/// # Errors
	/// Returns a database error when the insert or commit fails.
	pub async fn record_in_transaction(pool: &PgPool, params: UsageEventRecord<'_>) -> Result<StoredUsage, sqlx::Error> {
		let team_id = params.team_id;
		let mut tx = pool.begin().await?;
		Self::insert(&mut *tx, params).await?;
		let stored = Self::stored_in(&mut *tx, team_id).await?;
		tx.commit().await?;
		Ok(stored)
	}

	/// The transaction `executor` runs in and the `created_at` its usage rows get, which budget spend reads are compared against.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn stored_in<'e, E>(executor: E, team_id: Option<Uuid>) -> Result<StoredUsage, sqlx::Error>
	where
		E: sqlx::Executor<'e, Database = Postgres>,
	{
		let (xid, created_at): (i64, DateTime<Utc>) = sqlx::query_as("SELECT pg_current_xact_id()::text::bigint, NOW()").fetch_one(executor).await?;
		Ok(StoredUsage {
			xid: u64::try_from(xid).unwrap_or(u64::MAX),
			created_at,
			team_id,
		})
	}

	/// Inserts a batch of usage events in a single roundtrip using PostgreSQL `UNNEST`.
	///
	/// # Errors
	/// Returns a database error when the batch insert fails.
	#[cfg(test)]
	pub async fn record_batch(pool: &PgPool, records: &[UsageEventRecord<'_>]) -> Result<(), sqlx::Error> {
		Self::record_batch_with_sql(pool, records, true).await
	}

	/// Inserts a batch of usage events inside an existing transaction without per-row existence subqueries.
	///
	/// Callers fall back to single-row safe inserts if a concurrent entity deletion triggers a foreign-key error.
	///
	/// # Errors
	/// Returns a database error when the batch insert fails (including foreign-key violations).
	pub async fn record_batch_fast_in<'e, E>(executor: E, records: &[UsageEventRecord<'_>]) -> Result<(), sqlx::Error>
	where
		E: sqlx::Executor<'e, Database = Postgres>,
	{
		Self::record_batch_with_sql(executor, records, false).await
	}

	async fn record_batch_with_sql<'e, E>(executor: E, records: &[UsageEventRecord<'_>], check_exists: bool) -> Result<(), sqlx::Error>
	where
		E: sqlx::Executor<'e, Database = Postgres>,
	{
		if records.is_empty() {
			return Ok(());
		}
		let len = records.len();
		let mut user_ids = Vec::with_capacity(len);
		let mut team_ids = Vec::with_capacity(len);
		let mut api_key_ids = Vec::with_capacity(len);
		let mut model_ids = Vec::with_capacity(len);
		let mut provider_ids = Vec::with_capacity(len);
		let mut request_types = Vec::with_capacity(len);
		let mut input_tokens = Vec::with_capacity(len);
		let mut output_tokens = Vec::with_capacity(len);
		let mut reasoning_tokens = Vec::with_capacity(len);
		let mut cost_totals = Vec::with_capacity(len);
		let mut preset_ids = Vec::with_capacity(len);
		let mut guard_event_ids = Vec::with_capacity(len);
		for record in records {
			user_ids.push(record.user_id.copied());
			team_ids.push(record.team_id);
			api_key_ids.push(record.api_key_id);
			model_ids.push(*record.model_id);
			provider_ids.push(*record.provider_id);
			request_types.push(record.request_type);
			input_tokens.push(record.input_tokens);
			output_tokens.push(record.output_tokens);
			reasoning_tokens.push(record.reasoning_tokens);
			cost_totals.push(record.cost_total);
			preset_ids.push(record.preset_id);
			guard_event_ids.push(record.guard_event_id);
		}
		let sql = if check_exists {
			r#"
			INSERT INTO usage_events (
				user_id, team_id, api_key_id, model_id, provider_id, request_type,
				input_tokens, output_tokens, reasoning_tokens, cost_total, preset_id, guard_event_id
			)
			SELECT
				(SELECT u.id FROM users u WHERE u.id = r.user_id),
				(SELECT t.id FROM teams t WHERE t.id = r.team_id),
				(SELECT k.id FROM gateway_api_keys k WHERE k.id = r.api_key_id),
				(SELECT m.id FROM models m WHERE m.id = r.model_id),
				(SELECT p.id FROM providers p WHERE p.id = r.provider_id),
				r.request_type, r.input_tokens, r.output_tokens, r.reasoning_tokens, r.cost_total,
				(SELECT mp.id FROM model_presets mp WHERE mp.id = r.preset_id),
				r.guard_event_id
			FROM UNNEST(
				$1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[], $5::uuid[], $6::text[],
				$7::int4[], $8::int4[], $9::int4[], $10::numeric[], $11::uuid[], $12::uuid[]
			) AS r(
				user_id, team_id, api_key_id, model_id, provider_id, request_type,
				input_tokens, output_tokens, reasoning_tokens, cost_total, preset_id, guard_event_id
			)
			"#
		} else {
			r#"
			INSERT INTO usage_events (
				user_id, team_id, api_key_id, model_id, provider_id, request_type,
				input_tokens, output_tokens, reasoning_tokens, cost_total, preset_id, guard_event_id
			)
			SELECT
				r.user_id, r.team_id, r.api_key_id, r.model_id, r.provider_id,
				r.request_type, r.input_tokens, r.output_tokens, r.reasoning_tokens, r.cost_total,
				r.preset_id, r.guard_event_id
			FROM UNNEST(
				$1::uuid[], $2::uuid[], $3::uuid[], $4::uuid[], $5::uuid[], $6::text[],
				$7::int4[], $8::int4[], $9::int4[], $10::numeric[], $11::uuid[], $12::uuid[]
			) AS r(
				user_id, team_id, api_key_id, model_id, provider_id, request_type,
				input_tokens, output_tokens, reasoning_tokens, cost_total, preset_id, guard_event_id
			)
			"#
		};
		sqlx::query(sql)
			.bind(&user_ids)
			.bind(&team_ids)
			.bind(&api_key_ids)
			.bind(&model_ids)
			.bind(&provider_ids)
			.bind(&request_types)
			.bind(&input_tokens)
			.bind(&output_tokens)
			.bind(&reasoning_tokens)
			.bind(&cost_totals)
			.bind(&preset_ids)
			.bind(&guard_event_ids)
			.execute(executor)
			.await?;
		Ok(())
	}

	async fn insert<'e, E>(executor: E, params: UsageEventRecord<'_>) -> Result<Self, sqlx::Error>
	where
		E: sqlx::Executor<'e, Database = Postgres>,
	{
		sqlx::query_as!(
			Self,
			r#"
			INSERT INTO usage_events (
				user_id, team_id, api_key_id, model_id, provider_id, request_type,
				input_tokens, output_tokens, reasoning_tokens, cost_total, preset_id, guard_event_id
			)
			VALUES (
				(SELECT id FROM users WHERE id = $1),
				(SELECT id FROM teams WHERE id = $2),
				(SELECT id FROM gateway_api_keys WHERE id = $3),
				(SELECT id FROM models WHERE id = $4),
				(SELECT id FROM providers WHERE id = $5),
				$6, $7, $8, $9, $10,
				(SELECT id FROM model_presets WHERE id = $11),
				$12
			)
			RETURNING id, user_id, team_id, api_key_id, model_id, provider_id, request_type,
			          input_tokens, output_tokens, reasoning_tokens, cost_total, created_at
			"#,
			params.user_id,
			params.team_id,
			params.api_key_id,
			params.model_id,
			params.provider_id,
			params.request_type,
			params.input_tokens,
			params.output_tokens,
			params.reasoning_tokens,
			params.cost_total,
			params.preset_id,
			params.guard_event_id
		)
		.fetch_one(executor)
		.await
	}

	pub async fn analytics(pool: &PgPool, from: Option<DateTime<Utc>>, to: Option<DateTime<Utc>>, group_by: &str, filter: UsageFilter) -> Result<Vec<AnalyticsRow>, sqlx::Error> {
		let end = to.unwrap_or_else(Utc::now);
		let start = from.unwrap_or(end - Duration::days(30));
		match group_by {
			"user" => Self::by_user(pool, start, end, filter).await,
			"team" => Self::by_team(pool, start, end, filter).await,
			"day" => Self::by_day(pool, start, end, filter).await,
			_ => Self::by_model(pool, start, end, filter).await,
		}
	}

	pub async fn api_key_analytics(pool: &PgPool, from: Option<DateTime<Utc>>, to: Option<DateTime<Utc>>, filter: UsageFilter) -> Result<Vec<ApiKeyAnalyticsRow>, sqlx::Error> {
		let end = to.unwrap_or_else(Utc::now);
		let start = from.unwrap_or(end - Duration::days(30));
		sqlx::query_as::<_, ApiKeyAnalyticsRow>(
			r#"
			SELECT k.id, k.name, k.last_four,
			       COALESCE(SUM(ue.input_tokens), 0)::bigint AS input_tokens,
			       COALESCE(SUM(ue.output_tokens), 0)::bigint AS output_tokens,
			       COALESCE(SUM(ue.reasoning_tokens), 0)::bigint AS reasoning_tokens,
			       COALESCE(SUM(ue.cost_total), 0)::numeric AS cost_total,
			       COUNT(*)::bigint AS request_count
			FROM usage_events ue
			LEFT JOIN gateway_api_keys k ON k.id = ue.api_key_id
			WHERE ue.created_at >= $1 AND ue.created_at <= $2
			  AND ue.api_key_id IS NOT NULL
			  AND ($3::uuid IS NULL OR ue.user_id = $3)
			  AND ($4::uuid IS NULL OR ue.team_id = $4)
			  AND ($5::uuid IS NULL OR ue.api_key_id = $5)
			GROUP BY k.id, k.name, k.last_four
			ORDER BY cost_total DESC
			"#,
		)
		.bind(start)
		.bind(end)
		.bind(filter.user_id)
		.bind(filter.team_id)
		.bind(filter.api_key_id)
		.fetch_all(pool)
		.await
	}

	pub async fn day_model_analytics(pool: &PgPool, from: Option<DateTime<Utc>>, to: Option<DateTime<Utc>>, filter: UsageFilter) -> Result<Vec<AnalyticsDayModelRow>, sqlx::Error> {
		let end = to.unwrap_or_else(Utc::now);
		let start = from.unwrap_or(end - Duration::days(30));
		Self::by_day_by_model(pool, start, end, filter).await
	}

	async fn by_model(pool: &PgPool, start: DateTime<Utc>, end: DateTime<Utc>, filter: UsageFilter) -> Result<Vec<AnalyticsRow>, sqlx::Error> {
		sqlx::query_as::<_, AnalyticsRow>(
			r#"
			SELECT m.id, COALESCE(m.display_name, '[deleted]') AS label, p.name AS provider, m.model_id AS model_key, sys_mc.icon,
			       COALESCE(SUM(ue.input_tokens), 0)::bigint AS input_tokens,
			       COALESCE(SUM(ue.output_tokens), 0)::bigint AS output_tokens,
			       COALESCE(SUM(ue.reasoning_tokens), 0)::bigint AS reasoning_tokens,
			       COALESCE(SUM(ue.cost_total), 0)::numeric AS cost_total,
			       COUNT(*)::bigint AS request_count
			FROM usage_events ue
			LEFT JOIN models m ON m.id = ue.model_id
			LEFT JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs sys_mc ON sys_mc.model_id = m.id AND sys_mc.owner_id IS NULL
			WHERE ue.created_at >= $1 AND ue.created_at <= $2
			  AND ($3::uuid IS NULL OR ue.user_id = $3)
			  AND ($4::uuid IS NULL OR ue.team_id = $4)
			  AND ($5::uuid IS NULL OR ue.api_key_id = $5)
			GROUP BY m.id, m.display_name, p.name, m.model_id, sys_mc.icon
			ORDER BY cost_total DESC
			"#,
		)
		.bind(start)
		.bind(end)
		.bind(filter.user_id)
		.bind(filter.team_id)
		.bind(filter.api_key_id)
		.fetch_all(pool)
		.await
	}

	async fn by_user(pool: &PgPool, start: DateTime<Utc>, end: DateTime<Utc>, filter: UsageFilter) -> Result<Vec<AnalyticsRow>, sqlx::Error> {
		sqlx::query_as::<_, AnalyticsRow>(
			r#"
			SELECT u.id, COALESCE(u.username, u.email, '') AS label,
			       COALESCE(SUM(ue.input_tokens), 0)::bigint AS input_tokens,
			       COALESCE(SUM(ue.output_tokens), 0)::bigint AS output_tokens,
			       COALESCE(SUM(ue.reasoning_tokens), 0)::bigint AS reasoning_tokens,
			       COALESCE(SUM(ue.cost_total), 0)::numeric AS cost_total,
			       COUNT(*)::bigint AS request_count
			FROM usage_events ue
			LEFT JOIN users u ON u.id = ue.user_id
			WHERE ue.created_at >= $1 AND ue.created_at <= $2
			  AND ($3::uuid IS NULL OR ue.user_id = $3)
			  AND ($4::uuid IS NULL OR ue.team_id = $4)
			  AND ($5::uuid IS NULL OR ue.api_key_id = $5)
			GROUP BY u.id, u.username, u.email
			ORDER BY cost_total DESC
			"#,
		)
		.bind(start)
		.bind(end)
		.bind(filter.user_id)
		.bind(filter.team_id)
		.bind(filter.api_key_id)
		.fetch_all(pool)
		.await
	}

	async fn by_team(pool: &PgPool, start: DateTime<Utc>, end: DateTime<Utc>, filter: UsageFilter) -> Result<Vec<AnalyticsRow>, sqlx::Error> {
		sqlx::query_as::<_, AnalyticsRow>(
			r#"
			SELECT t.id, COALESCE(t.name, '') AS label,
			       COALESCE(SUM(ue.input_tokens), 0)::bigint AS input_tokens,
			       COALESCE(SUM(ue.output_tokens), 0)::bigint AS output_tokens,
			       COALESCE(SUM(ue.reasoning_tokens), 0)::bigint AS reasoning_tokens,
			       COALESCE(SUM(ue.cost_total), 0)::numeric AS cost_total,
			       COUNT(*)::bigint AS request_count
			FROM usage_events ue
			LEFT JOIN teams t ON t.id = ue.team_id
			WHERE ue.created_at >= $1 AND ue.created_at <= $2
			  AND ($3::uuid IS NULL OR ue.user_id = $3)
			  AND ($4::uuid IS NULL OR ue.team_id = $4)
			  AND ($5::uuid IS NULL OR ue.api_key_id = $5)
			GROUP BY t.id, t.name
			ORDER BY cost_total DESC
			"#,
		)
		.bind(start)
		.bind(end)
		.bind(filter.user_id)
		.bind(filter.team_id)
		.bind(filter.api_key_id)
		.fetch_all(pool)
		.await
	}

	async fn by_day(pool: &PgPool, start: DateTime<Utc>, end: DateTime<Utc>, filter: UsageFilter) -> Result<Vec<AnalyticsRow>, sqlx::Error> {
		sqlx::query_as::<_, AnalyticsRow>(
			r#"
			SELECT NULL::uuid AS id, to_char(date_trunc('day', ue.created_at), 'YYYY-MM-DD') AS label,
			       COALESCE(SUM(ue.input_tokens), 0)::bigint AS input_tokens,
			       COALESCE(SUM(ue.output_tokens), 0)::bigint AS output_tokens,
			       COALESCE(SUM(ue.reasoning_tokens), 0)::bigint AS reasoning_tokens,
			       COALESCE(SUM(ue.cost_total), 0)::numeric AS cost_total,
			       COUNT(*)::bigint AS request_count
			FROM usage_events ue
			WHERE ue.created_at >= $1 AND ue.created_at <= $2
			  AND ($3::uuid IS NULL OR ue.user_id = $3)
			  AND ($4::uuid IS NULL OR ue.team_id = $4)
			  AND ($5::uuid IS NULL OR ue.api_key_id = $5)
			GROUP BY date_trunc('day', ue.created_at)
			ORDER BY label ASC
			"#,
		)
		.bind(start)
		.bind(end)
		.bind(filter.user_id)
		.bind(filter.team_id)
		.bind(filter.api_key_id)
		.fetch_all(pool)
		.await
	}

	async fn by_day_by_model(pool: &PgPool, start: DateTime<Utc>, end: DateTime<Utc>, filter: UsageFilter) -> Result<Vec<AnalyticsDayModelRow>, sqlx::Error> {
		sqlx::query_as::<_, AnalyticsDayModelRow>(
			r#"
			SELECT to_char(date_trunc('day', ue.created_at), 'YYYY-MM-DD') AS day,
			       m.id AS model_id, COALESCE(m.display_name, '[deleted]') AS model_name,
			       COALESCE(SUM(ue.input_tokens), 0)::bigint AS input_tokens,
			       COALESCE(SUM(ue.output_tokens), 0)::bigint AS output_tokens,
			       COALESCE(SUM(ue.reasoning_tokens), 0)::bigint AS reasoning_tokens,
			       COALESCE(SUM(ue.cost_total), 0)::numeric AS cost_total,
			       COUNT(*)::bigint AS request_count
			FROM usage_events ue
			LEFT JOIN models m ON m.id = ue.model_id
			WHERE ue.created_at >= $1 AND ue.created_at <= $2
			  AND ($3::uuid IS NULL OR ue.user_id = $3)
			  AND ($4::uuid IS NULL OR ue.team_id = $4)
			  AND ($5::uuid IS NULL OR ue.api_key_id = $5)
			GROUP BY date_trunc('day', ue.created_at), m.id, m.display_name
			ORDER BY day ASC, cost_total DESC
			"#,
		)
		.bind(start)
		.bind(end)
		.bind(filter.user_id)
		.bind(filter.team_id)
		.bind(filter.api_key_id)
		.fetch_all(pool)
		.await
	}
}
