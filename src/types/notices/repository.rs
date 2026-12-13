use super::rows::{NoticeRow, ProviderRow};
use super::{AdminNotice, Notice, NoticeLevel, NoticeProvider, NoticeQuery, NoticeSource, NoticeState};
use crate::types::models::{Model, ModelViewer};
use crate::types::{BaseType, Page, PageQuery, Pagination};
use sqlx::PgPool;
use uuid::Uuid;

impl Notice {
	async fn rows(pool: &PgPool, providers: Option<&[Uuid]>, filters: &NoticeQuery, page: Option<&Pagination>) -> Result<Vec<NoticeRow>, sqlx::Error> {
		sqlx::query_as!(
			NoticeRow,
			r#"
			SELECT id AS "id!", provider_id, provider_name, level AS "level!: NoticeLevel", title AS "title!", body, link,
			       dismissible AS "dismissible!", source AS "source!: NoticeSource", state AS "state!: NoticeState",
			       muted AS "muted!", provider_muted AS "provider_muted!", created_at AS "created_at!",
			       updated_at AS "updated_at!", resolved_at
			FROM notice_details
			WHERE ($1::uuid[] IS NULL OR (resolved_at IS NULL AND state = 'active' AND (provider_id IS NULL OR provider_id = ANY($1))))
			  AND ($2::text IS NULL OR source = $2) AND ($3::text IS NULL OR level = $3) AND ($4::text IS NULL OR state = $4)
			ORDER BY (resolved_at IS NULL) DESC, updated_at DESC, id
			LIMIT $5 OFFSET $6"#,
			providers,
			filters.source,
			filters.level,
			filters.state,
			page.map(|p| p.limit),
			page.map(|p| p.offset)
		)
		.fetch_all(pool)
		.await
	}

	/// Returns active notices visible to the user's providers and global notices.
	///
	/// # Errors
	/// Returns a database error if provider access or notices cannot be read.
	pub async fn list_for_user(pool: &PgPool, user_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		let providers = Model::list_providers_for_user(pool, ModelViewer { user_id }).await?;
		let ids: Vec<_> = providers.iter().map(|provider| provider.id).collect();
		Ok(Self::rows(pool, Some(&ids), &NoticeQuery::default(), None)
			.await?
			.into_iter()
			.map(|row| AdminNotice::from(row).notice)
			.collect())
	}

	pub(crate) async fn list_admin(pool: &PgPool, filters: &NoticeQuery, query: &PageQuery) -> Result<Page<AdminNotice>, sqlx::Error> {
		let page = Self::pagination(query);
		let mut rows = Self::rows(pool, None, filters, Some(&page)).await?;
		let has_more = rows.len() > page.page_size;
		rows.truncate(page.page_size);
		Ok(Page {
			has_more,
			items: rows.into_iter().map(AdminNotice::from).collect(),
		})
	}

	pub(crate) async fn providers(pool: &PgPool) -> Result<Vec<NoticeProvider>, sqlx::Error> {
		let rows = sqlx::query_as!(
			ProviderRow,
			r#"
			SELECT id, name, base_url, is_enabled IS TRUE AS "enabled!", status_checked_at AS checked_at,
				status_notices_muted AS muted, status_impact AS impact,
				COALESCE(status_checked_at <= NOW() - INTERVAL '15 minutes', false) AS "stale!"
			FROM providers WHERE owner_id IS NULL ORDER BY name,id"#
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(NoticeProvider::from).collect())
	}
}
