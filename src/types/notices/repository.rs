use super::rows::{NoticePreset, NoticeRow, ProviderRow};
use super::{AdminNotice, Notice, NoticeLevel, NoticeProvider, NoticeQuery, NoticeSource, NoticeState};
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::types::models::{Model, ModelViewer};
use crate::types::providers::{ProviderKind, ProviderPaths};
use crate::types::{BaseType, Page, PageQuery, Pagination};
use sqlx::PgPool;
use std::collections::HashSet;
use uuid::Uuid;

impl Notice {
	async fn rows(pool: &PgPool, viewer: Option<(&Uuid, &[Uuid])>, filters: &NoticeQuery, page: Option<&Pagination>) -> Result<Vec<NoticeRow>, sqlx::Error> {
		sqlx::query_as!(
			NoticeRow,
			r#"
			SELECT id AS "id!", provider_id, provider_name, level AS "level!: NoticeLevel", title AS "title!", body, link,
			       dismissible AS "dismissible!", source AS "source!: NoticeSource", state AS "state!: NoticeState",
			       muted AS "muted!", provider_muted AS "provider_muted!", created_at AS "created_at!",
			       updated_at AS "updated_at!", resolved_at, starts_at, ends_at, everyone AS "everyone!", model_scoped AS "model_scoped!",
			       ARRAY(SELECT model_id FROM notice_assignments WHERE notice_id=n.id AND model_id IS NOT NULL) AS "model_ids!",
			       ARRAY(SELECT preset_id FROM notice_assignments WHERE notice_id=n.id AND preset_id IS NOT NULL) AS "preset_ids!",
			       ARRAY(SELECT provider_id FROM notice_assignments WHERE notice_id=n.id AND provider_id IS NOT NULL) AS "provider_ids!"
			FROM notice_details n
			WHERE ($1::uuid[] IS NULL OR (resolved_at IS NULL AND state = 'active' AND (provider_id IS NULL OR provider_id = ANY($1))
			    AND (everyone OR EXISTS (
			        SELECT 1 FROM notice_assignments a WHERE a.notice_id=n.id
			        AND (a.user_id=$7 OR a.team_id IN (SELECT team_id FROM team_members WHERE user_id=$7))
			    ))))
			  AND ($2::text IS NULL OR source = $2) AND ($3::text IS NULL OR level = $3) AND ($4::text IS NULL OR state = $4)
			ORDER BY (resolved_at IS NULL) DESC, updated_at DESC, id
			LIMIT $5 OFFSET $6"#,
			viewer.map(|(_, ids)| ids),
			filters.source,
			filters.level,
			filters.state,
			page.map(|p| p.limit),
			page.map(|p| p.offset),
			viewer.map(|(user, _)| user)
		)
		.fetch_all(pool)
		.await
	}

	/// Returns active notices for this audience, with only the targets the user can access.
	///
	/// # Errors
	/// Returns a database error if provider access or notices cannot be read.
	pub async fn list_for_user(pool: &PgPool, user_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		let providers = Model::list_providers_for_user(pool, ModelViewer { user_id }).await?;
		let ids: Vec<_> = providers.iter().map(|provider| provider.id).collect();
		let mut rows = Self::rows(pool, Some((user_id, &ids)), &NoticeQuery::default(), None).await?;
		if rows.iter().any(|row| row.model_scoped) {
			let preset_ids: Vec<_> = rows.iter().flat_map(|row| row.preset_ids.iter().copied()).collect();
			let presets = if preset_ids.is_empty() {
				Vec::new()
			} else {
				sqlx::query_as!(
					NoticePreset,
					r#"SELECT id, mode='arena' AS "arena!", base_model_id, levels AS "levels: _"
					   FROM model_presets WHERE id=ANY($2) AND is_enabled AND NOT disabled_by_admin
					     AND preset_visible_to_user(model_presets, $1)"#,
					user_id,
					&preset_ids
				)
				.fetch_all(pool)
				.await?
			};
			let mut model_ids: Vec<_> = rows
				.iter()
				.flat_map(|row| row.model_ids.iter().copied())
				.chain(presets.iter().flat_map(NoticePreset::model_ids))
				.collect();
			model_ids.sort_unstable();
			model_ids.dedup();
			let allowed: HashSet<_> = Model::list_public_for_user_by_ids(pool, user_id, &model_ids)
				.await?
				.into_iter()
				.filter_map(|(model, allowed)| allowed.then_some(model.id))
				.collect();
			let visible: HashSet<_> = presets
				.iter()
				.filter(|preset| {
					if preset.arena {
						preset.levels.len() >= 2 && preset.levels.iter().all(|level| allowed.contains(&level.model_id))
					} else {
						preset.model_ids().any(|id| allowed.contains(&id))
					}
				})
				.map(|p| p.id)
				.collect();
			rows.retain_mut(|row| {
				if !row.model_scoped {
					return true;
				}
				row.model_ids.retain(|id| allowed.contains(id));
				row.provider_ids.retain(|id| ids.contains(id));
				row.preset_ids.retain(|id| visible.contains(id));
				!(row.model_ids.is_empty() && row.provider_ids.is_empty() && row.preset_ids.is_empty())
			});
		}
		Ok(rows.into_iter().map(|row| AdminNotice::from(row).notice).collect())
	}

	pub(crate) async fn list_admin(pool: &PgPool, filters: &NoticeQuery, query: &PageQuery) -> Result<Page<AdminNotice>, sqlx::Error> {
		let page = Self::pagination(query);
		let mut rows = Self::rows(pool, None, filters, Some(&page)).await?;
		let has_more = rows.len() > page.page_size;
		rows.truncate(page.page_size);
		let managed = ConfigFileEntries::ids(pool, EntityKind::Notice).await?;
		let items = rows.into_iter().map(|row| AdminNotice {
			managed_by_config_file: managed.contains(&row.id),
			..AdminNotice::from(row)
		});
		Ok(Page {
			has_more,
			items: items.collect(),
		})
	}

	pub(crate) async fn providers(pool: &PgPool) -> Result<Vec<NoticeProvider>, sqlx::Error> {
		let rows = sqlx::query_as!(
			ProviderRow,
			r#"
			SELECT id, name, base_url, kind AS "kind: ProviderKind", paths AS "paths: sqlx::types::Json<ProviderPaths>", is_enabled IS TRUE AS "enabled!", status_checked_at AS checked_at,
				status_notices_muted AS muted, status_impact AS impact,
				COALESCE(status_checked_at <= NOW() - INTERVAL '15 minutes', false) AS "stale!"
			FROM providers WHERE owner_id IS NULL ORDER BY name,id"#
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(NoticeProvider::from).collect())
	}
}
