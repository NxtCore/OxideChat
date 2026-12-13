use super::Notice;
use crate::types::AppError;
use crate::types::audit::{AuditEntry, AuditLog};
use crate::types::provider_status::sources::source_for;
use crate::types::provider_status::{ProviderStatus, StatusLevel};
use crate::types::providers::{ProviderKind, ProviderPaths};
use crate::utils::response::ErrorCode;
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

fn snapshot_events(status: &ProviderStatus) -> serde_json::Value {
	let mut events = Vec::with_capacity(status.incidents.len() + 1);
	let mut highest = StatusLevel::Operational;
	for incident in &status.incidents {
		highest = highest.max(incident.level);
		events.push(json!({
			"key": format!("event:{}", incident.external_id),
			"level": incident.level.severity(),
			"title": format!("notices.provider_status.{}", incident.level.key()),
			"body": incident.name,
			"link": incident.url.as_deref().unwrap_or(&status.page_url)
		}));
	}
	if status.level > highest {
		events.push(json!({
			"key": "component",
			"level": status.level.severity(),
			"title": format!("notices.provider_status.{}", status.level.key()),
			"link": status.page_url
		}));
	}
	serde_json::Value::Array(events)
}

impl Notice {
	pub(crate) async fn mark_unavailable(pool: &PgPool, ids: &[Uuid]) -> Result<(), sqlx::Error> {
		sqlx::query!(
			"UPDATE providers SET status_impact='unavailable' WHERE id=ANY($1) AND is_enabled AND status_checked_at IS NULL AND status_impact IS NULL",
			ids
		)
		.execute(pool)
		.await?;
		Ok(())
	}

	pub(crate) async fn reconcile(pool: &PgPool, ids: &[Uuid], status: &ProviderStatus) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;
		let providers = sqlx::query!(
			r#"
			SELECT id,base_url,kind AS "kind: ProviderKind",paths AS "paths: sqlx::types::Json<ProviderPaths>" FROM providers WHERE id = ANY($1) AND owner_id IS NULL AND is_enabled
			 AND (status_checked_at IS NULL OR status_checked_at < $2) ORDER BY id FOR UPDATE"#,
			ids,
			status.fetched_at
		)
		.fetch_all(&mut *tx)
		.await?;
		let current: Vec<_> = providers
			.into_iter()
			.filter(|p| source_for(&p.kind, &p.base_url, &p.paths).is_some_and(|source| source.key() == status.source))
			.map(|p| p.id)
			.collect();
		if current.is_empty() {
			return tx.commit().await;
		}
		sqlx::query!(
			"UPDATE providers SET status_checked_at=$2,status_impact=$3 WHERE id=ANY($1)",
			&current,
			status.fetched_at,
			status.level.key()
		)
		.execute(&mut *tx)
		.await?;

		sqlx::query!(
			r#"
			WITH events AS (
				SELECT DISTINCT ON (key) * FROM jsonb_to_recordset($2::jsonb) AS e(key text,level text,title text,body text,link text)
			), closed AS (
				UPDATE notices SET resolved_at=NOW(),updated_at=NOW()
				WHERE provider_id=ANY($1) AND source='provider_status' AND resolved_at IS NULL
				  AND NOT EXISTS (SELECT 1 FROM events WHERE key=external_id)
			)
			INSERT INTO notices (source,provider_id,external_id,level,title,body,link)
			SELECT 'provider_status',provider_id,key,level,title,body,link FROM unnest($1::uuid[]) AS provider_id CROSS JOIN events
			ON CONFLICT (provider_id, external_id) WHERE resolved_at IS NULL DO UPDATE
				SET level=EXCLUDED.level,title=EXCLUDED.title,body=EXCLUDED.body,link=EXCLUDED.link,updated_at=NOW()
				WHERE (notices.level,notices.title,notices.body,notices.link)
					IS DISTINCT FROM (EXCLUDED.level,EXCLUDED.title,EXCLUDED.body,EXCLUDED.link)"#,
			&current,
			snapshot_events(status)
		)
		.execute(&mut *tx)
		.await?;
		tx.commit().await
	}

	pub(crate) async fn set_muted(pool: &PgPool, actor: &Uuid, id: &Uuid, muted: bool, provider: bool) -> Result<(), AppError> {
		let mut tx = pool.begin().await?;
		let (kind, result) = if provider {
			(
				"provider",
				sqlx::query!("UPDATE providers SET status_notices_muted=$2 WHERE id=$1 AND owner_id IS NULL", id, muted)
					.execute(&mut *tx)
					.await?,
			)
		} else {
			(
				"notice",
				sqlx::query!(
					"UPDATE notices SET muted=$2 WHERE id=$1 AND source='provider_status' AND resolved_at IS NULL",
					id,
					muted
				)
				.execute(&mut *tx)
				.await?,
			)
		};
		if result.rows_affected() == 0 {
			return Err(ErrorCode::NotFound.into());
		}
		AuditLog::write(
			&mut tx,
			AuditEntry {
				event: if muted { "notice_muted" } else { "notice_unmuted" },
				actor_id: actor,
				target_type: kind,
				target_id: id,
				metadata: json!({"muted":muted}),
			},
		)
		.await?;
		tx.commit().await?;
		Ok(())
	}
}
