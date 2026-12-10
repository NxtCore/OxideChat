use super::{AnalyticsDayModelRow, AnalyticsRow, ApiKeyAnalyticsRow, UsageEvent, UsageEventRecord, UsageFilter};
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

	pub async fn record(pool: &PgPool, params: UsageEventRecord<'_>) -> Result<Self, sqlx::Error> {
		Self::insert(pool, params).await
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
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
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
