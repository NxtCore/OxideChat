use super::rows::OptionRow;
use super::{AssignmentContext, AssignmentKind, AssignmentOptionsPage, AssignmentOptionsQuery};
use crate::types::consts::{
	ADMIN_BUDGETS_EDIT, ADMIN_CONFIG_EDIT, ADMIN_DEVELOPER_MODELS_EDIT, ADMIN_GUARD_EDIT, ADMIN_GUARD_VIEW, ADMIN_NOTICES_EDIT, ADMIN_PRESETS_VIEW, ADMIN_PROVIDERS_VIEW, ADMIN_TEAMS_VIEW,
	ADMIN_USERS_VIEW,
};
use crate::types::models::ProviderTab;
use crate::types::notices::Notice;
use crate::types::{AppError, BaseType, Budget, GuardRule, ImagesPageAccess, InteractiveUiSettings, Page, PageQuery, User};
use crate::utils::response::ErrorCode;
use crate::utils::search::word_patterns;
use sqlx::PgPool;

impl AssignmentContext {
	pub(crate) fn edit_permission(self) -> &'static str {
		match self {
			Self::Notices => ADMIN_NOTICES_EDIT,
			Self::Budgets => ADMIN_BUDGETS_EDIT,
			Self::Guardrails => ADMIN_GUARD_EDIT,
			Self::InteractiveUi | Self::Images => ADMIN_CONFIG_EDIT,
		}
	}

	fn kinds(self, permissions: &[String]) -> Vec<AssignmentKind> {
		let has = |permission| permissions.iter().any(|held| User::permission_matches(held, permission));
		let kinds: &[AssignmentKind] = match self {
			Self::Notices => Notice::ASSIGNMENT_KINDS,
			Self::Budgets => &Budget::ASSIGNMENT_KINDS,
			Self::Guardrails => &GuardRule::ASSIGNMENT_KINDS,
			Self::InteractiveUi => &InteractiveUiSettings::ASSIGNMENT_KINDS,
			Self::Images => &ImagesPageAccess::ASSIGNMENT_KINDS,
		};
		kinds
			.iter()
			.copied()
			.filter(|kind| match kind {
				AssignmentKind::Everyone => true,
				AssignmentKind::Team => has(ADMIN_TEAMS_VIEW),
				AssignmentKind::User => has(ADMIN_USERS_VIEW),
				AssignmentKind::Model => {
					has(ADMIN_PROVIDERS_VIEW)
						|| (self == Self::Guardrails && (has(ADMIN_GUARD_VIEW) || has(ADMIN_DEVELOPER_MODELS_EDIT)))
						|| (self == Self::InteractiveUi && has(ADMIN_CONFIG_EDIT))
				}
				AssignmentKind::Provider => has(ADMIN_PROVIDERS_VIEW) || (self == Self::InteractiveUi && has(ADMIN_CONFIG_EDIT)),
				AssignmentKind::Preset => has(ADMIN_PRESETS_VIEW),
				AssignmentKind::Key | AssignmentKind::Role => false,
			})
			.collect()
	}
}

impl BaseType for AssignmentOptionsQuery {}

impl AssignmentOptionsQuery {
	pub(crate) async fn options(&self, pool: &PgPool, permissions: &[String], query: &PageQuery) -> Result<AssignmentOptionsPage, AppError> {
		let kinds = self.context.kinds(permissions);
		if self.kind.is_some_and(|kind| !kinds.contains(&kind)) || (self.provider_id.is_some() && !kinds.contains(&AssignmentKind::Model)) {
			return Err(ErrorCode::ValidationFailed.into());
		}
		let guard = matches!(self.context, AssignmentContext::Guardrails | AssignmentContext::InteractiveUi);
		let allowed: Vec<_> = kinds
			.iter()
			.copied()
			.filter(|kind| self.kind.is_none_or(|selected| selected == *kind))
			.map(AssignmentKind::as_str)
			.collect();
		let page = Self::pagination(query);
		let rows = sqlx::query_as!(
			OptionRow,
			r#"
			WITH matches AS (
				SELECT kind, id, label, strpos(lower(concat_ws(' ', label, model_id)), lower($7)) > 0 AS phrase FROM assignment_candidates
				WHERE kind = ANY($1::text[]) AND (NOT $2 OR kind = 'provider' OR guard_eligible)
				  AND ($3::uuid IS NULL OR provider_id = $3)
				  AND concat_ws(' ', label, model_id) ILIKE ALL($4::text[])
			)
			SELECT p.kind AS "kind?", p.id AS "id?", p.label AS "label?", counts.total AS "total!"
			FROM (SELECT COUNT(*) AS total FROM matches) counts
			LEFT JOIN (
				SELECT kind, id, label, phrase FROM matches
				ORDER BY (kind = 'model'), kind, phrase DESC, lower(label), id LIMIT $5 OFFSET $6
			) p ON true
			ORDER BY (p.kind = 'model'), p.kind, p.phrase DESC, lower(p.label), p.id"#,
			&allowed as &[&str],
			guard,
			self.provider_id,
			&word_patterns(self.q.as_deref()),
			page.limit,
			page.offset,
			self.q.as_deref().unwrap_or_default().trim()
		)
		.fetch_all(pool)
		.await?;
		let total = rows.first().map_or(0, |row| row.total);
		let has_more = rows.len() > page.page_size;
		let items = rows
			.into_iter()
			.take(page.page_size)
			.filter_map(|row| Some((row.kind?, row.id?, row.label?, false).into()))
			.collect();
		let providers = if self.include_provider_filters && kinds.contains(&AssignmentKind::Model) {
			Some(
				sqlx::query_as!(
					ProviderTab,
					"SELECT id, name FROM providers WHERE id IN (
					SELECT provider_id FROM assignment_candidates WHERE kind='model' AND (NOT $1 OR guard_eligible)
				) ORDER BY lower(name), id",
					guard
				)
				.fetch_all(pool)
				.await?,
			)
		} else {
			None
		};
		Ok(AssignmentOptionsPage {
			page: Page { has_more, items },
			total,
			kinds,
			providers,
		})
	}
}
