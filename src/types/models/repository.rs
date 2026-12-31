use super::SubagentModel;
use super::rows::{ModelAccessRow, ModelDetailedRow, ModelListAdminRow, ModelListPublicRow, ModelPricingRow};
use super::{PricedModel, Model, ModelDetailed, ModelListAdmin, ModelListParams, ModelListPublic, ModelPricing, ModelSyncInput, ModelSyncSummary, ModelViewer, PriceRange, PricedSheet, PriceSheet, PriceSheetError};
use crate::logging::AuditLog;
use crate::types::{AUDIT_MODEL_TARGET, AuditEntry, EVENT_MODEL_PRICING_DELETED, EVENT_MODEL_PRICING_UPDATED};
use sqlx::{Postgres, Transaction};
use std::time::SystemTime;
use crate::types::BaseType;
use crate::types::config_file::{ConfigFileEntries, ModelField};
use crate::types::PolicyResolver;
use crate::types::{Page, PageQuery};
use crate::types::models::ProviderTab;
use crate::types::presets::is_reserved_model_id;
use crate::types::providers::{ProviderKind, ProviderModelResponse};
use crate::utils::search::word_patterns;
use rust_decimal::{Decimal, prelude::FromPrimitive};
use serde_json::Value;
use sqlx::types::Json;
use std::collections::{BTreeMap, HashMap, HashSet};
use omniference::OmniferenceEngine;
use omniference::catalog::Catalog;
use serde::Deserialize;
use uuid::Uuid;

/// Output tokens of a second of 4K video, the most Gemini Omni bills, for video models without a rate per second.
const VIDEO_TOKENS_PER_SECOND: u64 = 17_376;

impl Model {
	pub async fn list_image_providers_for_admin(pool: &sqlx::PgPool) -> Result<Vec<ProviderTab>, sqlx::Error> {
		sqlx::query_as::<_, ProviderTab>(
			r#"
			SELECT DISTINCT p.id, p.name
			FROM providers p
			JOIN models m ON m.provider_id = p.id
			WHERE p.is_enabled = true
			  AND p.kind IN ('OPENAI', 'OPENROUTER', 'GOOGLE')
			  AND m.is_enabled = true
			  AND EXISTS (
				  SELECT 1
				  FROM jsonb_array_elements_text(COALESCE(m.output_modalities, '[]'::jsonb)) AS modality(value)
				  WHERE LOWER(modality.value) = 'image'
			  )
			ORDER BY p.name
			"#,
		)
		.fetch_all(pool)
		.await
	}

	pub async fn list_image_models_for_admin(
		pool: &sqlx::PgPool,
		page: &PageQuery,
		search_query: Option<String>,
		provider_id: Option<Uuid>,
	) -> Result<Page<ModelListAdmin>, sqlx::Error> {
		let pagination = Self::pagination(page);
		let search = search_query.as_deref().map(str::trim);
		let rows = sqlx::query_as::<_, ModelListAdminRow>(
			r#"
			SELECT m.id, m.model_id, m.display_name,
			       COALESCE(m.capabilities, '[]'::jsonb) AS capabilities,
			       COALESCE(m.input_modalities, '[]'::jsonb) AS input_modalities,
			       COALESCE(m.output_modalities, '[]'::jsonb) AS output_modalities,
			       m.context_length, m.max_tokens, COALESCE(m.is_enabled, false) AS is_enabled,
			       m.created_at, m.updated_at, p.id AS provider_id, p.name AS provider_name,
			       p.kind AS provider_kind, NULL::text AS icon
			FROM models m
			JOIN providers p ON p.id = m.provider_id
			WHERE m.is_enabled = true AND p.is_enabled = true
			  AND EXISTS (
				  SELECT 1
				  FROM jsonb_array_elements_text(COALESCE(m.output_modalities, '[]'::jsonb)) AS modality(value)
				  WHERE LOWER(modality.value) = 'image'
			  )
			  AND concat_ws(' ', m.display_name, m.model_id, p.name) ILIKE ALL($3)
			  AND ($4::uuid IS NULL OR p.id = $4)
			ORDER BY (strpos(lower(concat_ws(' ', m.display_name, m.model_id, p.name)), lower($5)) > 0) DESC, m.display_name, p.name
			LIMIT $1 OFFSET $2
			"#,
		)
		.bind(pagination.limit)
		.bind(pagination.offset)
		.bind(word_patterns(search))
		.bind(provider_id)
		.bind(search)
		.fetch_all(pool)
		.await?;
		let has_more = rows.len() > pagination.page_size;
		let items = rows.into_iter().take(pagination.page_size).map(ModelListAdmin::from).collect();
		Ok(Page { has_more, items })
	}

	pub async fn model_keys_by_ids(pool: &sqlx::PgPool, model_ids: &[Uuid]) -> Result<HashMap<Uuid, String>, sqlx::Error> {
		if model_ids.is_empty() {
			return Ok(HashMap::new());
		}

		let rows: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, model_id FROM models WHERE id = ANY($1)")
			.bind(model_ids)
			.fetch_all(pool)
			.await?;

		Ok(rows.into_iter().collect())
	}

	/// The kind of the provider serving a model, or `None` when the model does not exist.
	///
	/// # Errors
	/// Returns an error when the database query fails.
	pub async fn provider_kind(pool: &sqlx::PgPool, model_id: &Uuid) -> Result<Option<ProviderKind>, sqlx::Error> {
		sqlx::query_scalar("SELECT p.kind FROM models m JOIN providers p ON p.id = m.provider_id WHERE m.id = $1")
			.bind(model_id)
			.fetch_optional(pool)
			.await
	}

	pub async fn find_by_model_id(pool: &sqlx::PgPool, model_id: &str) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Model>(
			r#"
			SELECT id, provider_id, model_id, display_name, capabilities, input_modalities,
			       output_modalities, context_length, max_tokens, is_enabled, created_at, updated_at
			FROM models
			WHERE model_id = $1
			"#,
		)
		.bind(model_id)
		.fetch_optional(pool)
		.await
	}

	#[allow(clippy::too_many_arguments)]
	pub async fn list_for_user(
		pool: &sqlx::PgPool,
		viewer: ModelViewer<'_>,
		page: &PageQuery,
		show_disabled: bool,
		search_query: Option<&str>,
		favorites_only: bool,
		provider_id: Option<&Uuid>,
	) -> Result<Page<ModelListPublic>, sqlx::Error> {
		let pagination = Self::pagination(page);
		let search = search_query.map(str::trim);

		let rows = sqlx::query_as::<_, ModelListPublicRow>(
			r#"
			SELECT
				m.id,
				m.model_id,
				m.display_name,
				COALESCE(user_mc.capabilities, sys_mc.capabilities, m.capabilities, '[]'::jsonb) AS capabilities,
				COALESCE(user_mc.input_modalities, sys_mc.input_modalities, m.input_modalities, '[]'::jsonb) AS input_modalities,
				COALESCE(user_mc.output_modalities, sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) AS output_modalities,
				COALESCE(user_mc.context_length, sys_mc.context_length, m.context_length) AS context_length,
				COALESCE(user_mc.max_output_tokens, sys_mc.max_output_tokens, m.max_tokens) AS max_tokens,
				COALESCE(m.is_enabled, false) AS is_enabled,
				p.id AS provider_id,
				p.name AS provider_name,
				p.kind AS provider_kind,
				COALESCE(user_mc.icon, sys_mc.icon) AS icon,
				sys_mc.description,
				COALESCE(user_mc.is_favorite, false) AS is_favorite
			FROM models m
			JOIN providers p ON m.provider_id = p.id
			LEFT JOIN model_configs sys_mc
				ON sys_mc.model_id = m.id
				AND sys_mc.owner_id IS NULL
			LEFT JOIN model_configs user_mc
				ON user_mc.model_id = m.id
				AND user_mc.owner_id = $1
			WHERE (
				$4 = TRUE
				OR (
					COALESCE(m.is_enabled, false) = TRUE
					AND COALESCE(p.is_enabled, false) = TRUE
				)
			)
			AND (
				concat_ws(' ', m.display_name, m.model_id) ILIKE ALL($5)
				OR m.id::text = $8
			)
			AND (
				$6 = FALSE
				OR COALESCE(user_mc.is_favorite, false) = TRUE
			)
			AND (
				$7::UUID IS NULL
				OR p.id = $7
			)
			AND model_serves_chat(COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb), COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb))
			AND EXISTS (
				SELECT 1
				FROM team_members tm
				INNER JOIN teams t ON t.id = tm.team_id
				LEFT JOIN team_model_access tma_model ON tma_model.team_id = t.id AND tma_model.model_id = m.id
				LEFT JOIN team_model_access tma_provider ON tma_provider.team_id = t.id AND tma_provider.provider_id = p.id
				WHERE tm.user_id = $1
				  AND (t.allow_all_models = true OR tma_model.id IS NOT NULL OR tma_provider.id IS NOT NULL)
			)
			ORDER BY (m.model_id = $8) DESC, (strpos(lower(concat_ws(' ', m.display_name, m.model_id)), lower($8)) > 0) DESC, m.display_name, p.name, m.id
			LIMIT $2 OFFSET $3
			"#,
		)
		.bind(viewer.user_id)
		.bind(pagination.limit)
		.bind(pagination.offset)
		.bind(show_disabled)
		.bind(word_patterns(search))
		.bind(favorites_only)
		.bind(provider_id)
		.bind(search)
		.fetch_all(pool)
		.await?;

		let has_more = rows.len() > pagination.page_size;
		let items = rows.into_iter().take(pagination.page_size).map(ModelListPublic::from).collect();

		Ok(Page { has_more, items })
	}

	/// Enabled models among `ids`, as `user_id` would see them in the picker, each with whether
	/// the user may use it.
	///
	/// # Errors
	/// Returns the database error when the query fails.
	pub async fn list_public_for_user_by_ids(pool: &sqlx::PgPool, user_id: &Uuid, ids: &[Uuid]) -> Result<Vec<(ModelListPublic, bool)>, sqlx::Error> {
		if ids.is_empty() {
			return Ok(Vec::new());
		}
		let rows = sqlx::query_as::<_, ModelAccessRow>(
			r#"
			SELECT
				m.id,
				m.model_id,
				m.display_name,
				COALESCE(user_mc.capabilities, sys_mc.capabilities, m.capabilities, '[]'::jsonb) AS capabilities,
				COALESCE(user_mc.input_modalities, sys_mc.input_modalities, m.input_modalities, '[]'::jsonb) AS input_modalities,
				COALESCE(user_mc.output_modalities, sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) AS output_modalities,
				COALESCE(user_mc.context_length, sys_mc.context_length, m.context_length) AS context_length,
				COALESCE(user_mc.max_output_tokens, sys_mc.max_output_tokens, m.max_tokens) AS max_tokens,
				COALESCE(m.is_enabled, false) AS is_enabled,
				p.id AS provider_id,
				p.name AS provider_name,
				p.kind AS provider_kind,
				COALESCE(user_mc.icon, sys_mc.icon) AS icon,
				sys_mc.description,
				COALESCE(user_mc.is_favorite, false) AS is_favorite,
				EXISTS (
					SELECT 1
					FROM team_members tm
					INNER JOIN teams t ON t.id = tm.team_id
					LEFT JOIN team_model_access tma_model ON tma_model.team_id = t.id AND tma_model.model_id = m.id
					LEFT JOIN team_model_access tma_provider ON tma_provider.team_id = t.id AND tma_provider.provider_id = p.id
					WHERE tm.user_id = $1
					  AND (t.allow_all_models = true OR tma_model.id IS NOT NULL OR tma_provider.id IS NOT NULL)
				) AS allowed
			FROM models m
			JOIN providers p ON m.provider_id = p.id
			LEFT JOIN model_configs sys_mc ON sys_mc.model_id = m.id AND sys_mc.owner_id IS NULL
			LEFT JOIN model_configs user_mc ON user_mc.model_id = m.id AND user_mc.owner_id = $1
			WHERE m.id = ANY($2)
			  AND COALESCE(m.is_enabled, false) = TRUE
			  AND COALESCE(p.is_enabled, false) = TRUE
			"#,
		)
		.bind(user_id)
		.bind(ids)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|row| (ModelListPublic::from(row.model), row.allowed)).collect())
	}

	pub async fn list_providers_for_user(pool: &sqlx::PgPool, viewer: ModelViewer<'_>) -> Result<Vec<ProviderTab>, sqlx::Error> {
		let rows = sqlx::query_as::<_, ProviderTab>(
			r#"
			SELECT DISTINCT p.id, p.name
			FROM providers p
			JOIN models m ON m.provider_id = p.id
			LEFT JOIN model_configs sys_mc ON sys_mc.model_id = m.id AND sys_mc.owner_id IS NULL
			WHERE (
				COALESCE(m.is_enabled, false) = TRUE
				AND COALESCE(p.is_enabled, false) = TRUE
			)
			AND model_serves_chat(COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb), COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb))
			AND EXISTS (
				SELECT 1
				FROM team_members tm
				INNER JOIN teams t ON t.id = tm.team_id
				LEFT JOIN team_model_access tma_model ON tma_model.team_id = t.id AND tma_model.model_id = m.id
				LEFT JOIN team_model_access tma_provider ON tma_provider.team_id = t.id AND tma_provider.provider_id = p.id
				WHERE tm.user_id = $1
				  AND (t.allow_all_models = true OR tma_model.id IS NOT NULL OR tma_provider.id IS NOT NULL)
			)
			ORDER BY p.name
			"#,
		)
		.bind(viewer.user_id)
		.fetch_all(pool)
		.await?;

		Ok(rows)
	}

	/// Enabled chat models `user_id` may use whose ID and name contain every word of `query` (`*` matches anything), those with the whole phrase first, then by name, at most `limit`.
	///
	/// # Errors
	/// Returns the database error when the query fails.
	pub async fn search_for_user(pool: &sqlx::PgPool, user_id: &Uuid, query: &str, limit: i64) -> Result<Vec<SubagentModel>, sqlx::Error> {
		let patterns: Vec<String> = word_patterns(Some(query)).iter().map(|pattern| pattern.replace('*', "%")).collect();
		sqlx::query_as::<_, SubagentModel>(
			r#"
			SELECT m.id, m.model_id, m.display_name, mc.description,
				COALESCE(mc.capabilities, m.capabilities, '[]'::jsonb) AS capabilities,
				COALESCE(mc.context_length, m.context_length) AS context_length
			FROM models m
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs mc ON mc.model_id = m.id AND mc.owner_id IS NULL
			WHERE COALESCE(m.is_enabled, false) AND COALESCE(p.is_enabled, false)
			  AND model_serves_chat(COALESCE(mc.capabilities, m.capabilities, '[]'::jsonb), COALESCE(mc.output_modalities, m.output_modalities, '[]'::jsonb))
			  AND concat_ws(' ', m.display_name, m.model_id) ILIKE ALL($2)
			  AND EXISTS (
				SELECT 1 FROM team_members tm
				JOIN teams t ON t.id = tm.team_id
				LEFT JOIN team_model_access a ON a.team_id = t.id AND (a.model_id = m.id OR a.provider_id = p.id)
				WHERE tm.user_id = $1 AND (t.allow_all_models OR a.id IS NOT NULL)
			  )
			ORDER BY (strpos(lower(concat_ws(' ', m.display_name, m.model_id)), lower($4)) > 0) DESC, lower(m.display_name), m.model_id
			LIMIT $3
			"#,
		)
		.bind(user_id)
		.bind(patterns)
		.bind(limit)
		.bind(query.trim())
		.fetch_all(pool)
		.await
	}

	/// Whether the model answers chat requests, as the chat model lists decide it.
	///
	/// # Errors
	/// Returns the database error when the query fails.
	pub async fn serves_chat(pool: &sqlx::PgPool, model_id: &Uuid) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar(
			"SELECT model_serves_chat(COALESCE(mc.capabilities, m.capabilities, '[]'::jsonb), COALESCE(mc.output_modalities, m.output_modalities, '[]'::jsonb))
			FROM models m LEFT JOIN model_configs mc ON mc.model_id = m.id AND mc.owner_id IS NULL WHERE m.id = $1",
		)
		.bind(model_id)
		.fetch_optional(pool)
		.await
		.map(|serves| serves.unwrap_or(false))
	}

	pub async fn can_user_use_model(pool: &sqlx::PgPool, user_id: &Uuid, model_id: &Uuid) -> Result<bool, sqlx::Error> {
		PolicyResolver::can_use_model(pool, user_id, model_id).await
	}

	/// Lists models for admins, filtered by search text, provider, output modality and model type.
	///
	/// # Errors
	/// Returns the database error when the query fails.
	pub async fn list_for_admin(pool: &sqlx::PgPool, page: &PageQuery, params: &ModelListParams) -> Result<Page<ModelListAdmin>, sqlx::Error> {
		let pagination = Self::pagination(page);
		let search = params.query.as_deref().map(str::trim);

		let rows = sqlx::query_as!(
			ModelListAdminRow,
			r#"
			SELECT
				m.id,
				m.model_id,
				m.display_name,
				COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) AS "capabilities!: Json<Vec<String>>",
				COALESCE(sys_mc.input_modalities, m.input_modalities, '[]'::jsonb) AS "input_modalities!: Json<Vec<String>>",
				COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) AS "output_modalities!: Json<Vec<String>>",
				COALESCE(sys_mc.context_length, m.context_length) AS context_length,
				COALESCE(sys_mc.max_output_tokens, m.max_tokens) AS max_tokens,
				COALESCE(m.is_enabled, false) AS "is_enabled!",
				m.created_at,
				m.updated_at,
				p.id AS provider_id,
				p.name AS provider_name,
				p.kind AS "provider_kind: ProviderKind",
				sys_mc.icon
			FROM models m
			JOIN providers p ON m.provider_id = p.id
			LEFT JOIN model_configs sys_mc
				ON sys_mc.model_id = m.id
				AND sys_mc.owner_id IS NULL
			WHERE concat_ws(' ', m.display_name, p.name) ILIKE ALL($3::TEXT[])
			AND ($4::UUID IS NULL OR p.id = $4)
			AND (
				$5::TEXT IS NULL
				OR (
					jsonb_array_length(COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb)) > 0
					AND NOT EXISTS (
						SELECT 1
						FROM jsonb_array_elements_text(COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb)) AS modality(value)
						WHERE LOWER(modality.value) <> LOWER($5)
					)
				)
			)
			AND (
				$6::TEXT IS NULL
				OR ($6 = 'embedding' AND (COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ? 'EMBEDDINGS' OR COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) ? 'EMBEDDINGS'))
				OR (
					$6 = 'reranking'
					AND COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ? 'RERANK'
					AND NOT (COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ? 'EMBEDDINGS' OR COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) ? 'EMBEDDINGS')
				)
				OR ($6 = 'chat' AND COALESCE(m.is_enabled, false) AND COALESCE(p.is_enabled, false) AND model_serves_chat(COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb), COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb)))
				OR (
					$6 = 'guard'
					AND COALESCE(m.is_enabled, false)
					AND COALESCE(p.is_enabled, false)
					AND NOT COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ?| ARRAY['EMBEDDINGS', 'RERANK', 'SPEECH_TO_TEXT', 'TEXT_TO_SPEECH', 'OCR', 'MODERATION']
					AND NOT model_only_makes_videos(COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb), COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb))
					AND NOT COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) ? 'EMBEDDINGS'
					AND NOT ((COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ? 'IMAGE_GENERATION' OR COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) ? 'IMAGE') AND NOT COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ? 'DECISION' AND NOT (COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) ? 'TEXT' AND NOT COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) ? 'IMAGE' AND COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ?| ARRAY['TOOLS', 'REASONING']))
				)
				OR (
					$6 = 'document_reader'
					AND COALESCE(m.is_enabled, false)
					AND COALESCE(p.is_enabled, false)
					AND (
						COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ? 'OCR'
						OR (
							EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(sys_mc.input_modalities, m.input_modalities, '[]'::jsonb)) AS input(value) WHERE LOWER(input.value) = 'image')
							AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb)) AS output(value) WHERE LOWER(output.value) = 'text')
							AND NOT COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) ?| ARRAY['EMBEDDINGS', 'RERANK', 'SPEECH_TO_TEXT', 'TEXT_TO_SPEECH', 'SYSTEM_ONE', 'MODERATION']
							AND NOT model_only_makes_videos(COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb), COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb))
						)
					)
				)
			)
			ORDER BY (strpos(lower(concat_ws(' ', m.display_name, p.name)), lower($7::TEXT)) > 0) DESC, m.display_name, p.name
			LIMIT $1 OFFSET $2
			"#,
			if params.kind.is_some() { i64::MAX } else { pagination.limit },
			if params.kind.is_some() { 0 } else { pagination.offset },
			&word_patterns(search),
			params.provider_id,
			params.output_only.as_deref(),
			params.model_type.as_deref(),
			search,
		)
		.fetch_all(pool)
		.await?;

		Ok(Self::admin_page(rows, &pagination, params.kind.as_deref()))
	}

	fn admin_page(rows: Vec<ModelListAdminRow>, pagination: &crate::types::Pagination, kind: Option<&str>) -> Page<ModelListAdmin> {
		let models = rows.into_iter().map(ModelListAdmin::from);
		let mut items: Vec<ModelListAdmin> = match kind {
			Some(kind) => models.filter(|model| model.model_type == kind).skip(usize::try_from(pagination.offset).unwrap_or(0)).take(pagination.page_size + 1).collect(),
			None => models.collect(),
		};
		let has_more = items.len() > pagination.page_size;
		items.truncate(pagination.page_size);
		Page { has_more, items }
	}

	pub async fn find_for_admin(pool: &sqlx::PgPool, id: &Uuid) -> Result<Option<ModelDetailed>, sqlx::Error> {
		let row = sqlx::query_as!(
			ModelDetailedRow,
			r#"
			SELECT
				m.id,
				m.created_at,
				m.updated_at,
				m.model_id,
				m.display_name,
				COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) AS "capabilities!: Json<Vec<String>>",
				COALESCE(sys_mc.input_modalities, m.input_modalities, '[]'::jsonb) AS "input_modalities!: Json<Vec<String>>",
				COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) AS "output_modalities!: Json<Vec<String>>",
				COALESCE(sys_mc.context_length, m.context_length) AS context_length,
				COALESCE(sys_mc.max_output_tokens, m.max_tokens) AS max_tokens,
				COALESCE(m.is_enabled, false) AS "is_enabled!",
				p.id AS provider_id,
				p.name AS provider_name,
				p.kind AS "provider_kind: ProviderKind",
				sys_mc.icon,
				sys_mc.description,
				sys_mc.system_prompt,
				sys_mc.sampling AS "sampling: Json<Value>",
				sys_mc.extra_settings AS "extra_settings: Json<Value>",
				COALESCE(sys_mc.is_public, false) AS "is_public!",
				COALESCE(sys_mc.is_featured, false) AS "is_featured!",
				COALESCE(sys_mc.is_default, false) AS "is_default!",
				COALESCE(sys_mc.is_favorite, false) AS "is_favorite!",
				sys_mc.category,
				COALESCE(sys_mc.tags, '[]'::jsonb) AS "tags!: Json<Vec<String>>"
			FROM models m
			JOIN providers p ON m.provider_id = p.id
			LEFT JOIN model_configs sys_mc
				ON sys_mc.model_id = m.id
				AND sys_mc.owner_id IS NULL
			WHERE m.id = $1
			"#,
			id,
		)
		.fetch_optional(pool)
		.await?;

		let Some(row) = row else {
			return Ok(None);
		};
		let mut model = ModelDetailed::from(row);
		model.managed_by_config_file = ConfigFileEntries::model_fields(&mut *pool.acquire().await?, id).await?;
		Ok(Some(model))
	}

	/// [`Self::find_by_id`] with the limits an admin set in place of the discovered ones, as gateway requests are admitted.
	pub async fn find_with_limits(pool: &sqlx::PgPool, id: &Uuid) -> Result<Option<Model>, sqlx::Error> {
		let Some(mut model) = Self::find_by_id(pool, id).await? else { return Ok(None) };
		let limits: Option<(Option<i32>, Option<i32>)> =
			sqlx::query_as("SELECT context_length, max_output_tokens FROM model_configs WHERE model_id = $1 AND owner_id IS NULL").bind(id).fetch_optional(pool).await?;
		if let Some((context_length, max_tokens)) = limits {
			model.context_length = context_length.or(model.context_length);
			model.max_tokens = max_tokens.or(model.max_tokens);
		}
		Ok(Some(model))
	}

	pub async fn find_by_id(pool: &sqlx::PgPool, id: &Uuid) -> Result<Option<Model>, sqlx::Error> {
		sqlx::query_as!(
			Model,
			r#"
			SELECT
				id,
				provider_id,
				model_id,
				display_name,
				COALESCE(capabilities, '[]'::jsonb) AS "capabilities!: Json<Vec<String>>",
				COALESCE(input_modalities, '[]'::jsonb) AS "input_modalities!: Json<Vec<String>>",
				COALESCE(output_modalities, '[]'::jsonb) AS "output_modalities!: Json<Vec<String>>",
				context_length,
				max_tokens,
				COALESCE(is_enabled, false) AS "is_enabled!",
				created_at,
				updated_at
			FROM models
			WHERE id = $1
			"#,
			id,
		)
		.fetch_optional(pool)
		.await
	}

	pub async fn list_by_provider_for_admin(pool: &sqlx::PgPool, provider_id: &Uuid) -> Result<Vec<ProviderModelResponse>, sqlx::Error> {
		let models = sqlx::query_as::<_, Model>(
			r#"
			SELECT
				id,
				provider_id,
				model_id,
				display_name,
				COALESCE(capabilities, '[]'::jsonb) AS capabilities,
				COALESCE(input_modalities, '[]'::jsonb) AS input_modalities,
				COALESCE(output_modalities, '[]'::jsonb) AS output_modalities,
				context_length,
				max_tokens,
				COALESCE(is_enabled, false) AS is_enabled,
				created_at,
				updated_at
			FROM models
			WHERE provider_id = $1
			ORDER BY display_name
			"#,
		)
		.bind(provider_id)
		.fetch_all(pool)
		.await?;

		Ok(models
			.into_iter()
			.map(|model| ProviderModelResponse {
				id: model.id,
				provider_id: model.provider_id,
				model_id: model.model_id,
				display_name: model.display_name,
				capabilities: model.capabilities.0,
				input_modalities: model.input_modalities.0,
				output_modalities: model.output_modalities.0,
				context_length: model.context_length,
				max_tokens: model.max_tokens,
				is_enabled: model.is_enabled,
			})
			.collect())
	}

	pub async fn sync_provider_models(pool: &sqlx::PgPool, provider_id: &Uuid, discovered: &[ModelSyncInput]) -> Result<ModelSyncSummary, sqlx::Error> {
		let discovered = Self::outside_reserved_namespace(discovered);
		let mut transaction = pool.begin().await?;
		let existing = Self::list_raw_by_provider(&mut transaction, provider_id).await?;
		let existing_map: BTreeMap<_, _> = existing.iter().map(|model| (model.model_id.as_str(), model)).collect();
		let discovered_ids: HashSet<_> = discovered.iter().map(|model| model.model_id.as_str()).collect();

		let mut to_insert = Vec::with_capacity(discovered.len());
		let mut to_update = Vec::with_capacity(discovered.len());
		let mut to_disable = Vec::with_capacity(existing.len());

		for &model in &discovered {
			if existing_map.contains_key(model.model_id.as_str()) {
				to_update.push(model);
			} else {
				to_insert.push(model);
			}
		}

		for model in &existing {
			if !discovered_ids.contains(model.model_id.as_str()) {
				to_disable.push(model.id);
			}
		}

		let added = Self::bulk_insert_sync_models(&mut transaction, &to_insert).await?;
		let updated = Self::bulk_update_sync_models(&mut transaction, &to_update).await?;
		let removed = Self::bulk_disable_sync_models(&mut transaction, &to_disable).await?;
		transaction.commit().await?;
		crate::types::gateway::cache::invalidate_models();

		Ok(ModelSyncSummary { added, updated, removed })
	}

	fn outside_reserved_namespace(discovered: &[ModelSyncInput]) -> Vec<&ModelSyncInput> {
		discovered
			.iter()
			.filter(|model| {
				let reserved = is_reserved_model_id(&model.model_id);
				if reserved {
					tracing::warn!(model_id = %model.model_id, "skipping synced model in the reserved preset namespace");
				}
				!reserved
			})
			.collect()
	}

	async fn list_raw_by_provider(connection: &mut sqlx::PgConnection, provider_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Self>(
			r#"
			SELECT
				id,
				provider_id,
				model_id,
				display_name,
				COALESCE(capabilities, '[]'::jsonb) AS capabilities,
				COALESCE(input_modalities, '[]'::jsonb) AS input_modalities,
				COALESCE(output_modalities, '[]'::jsonb) AS output_modalities,
				context_length,
				max_tokens,
				COALESCE(is_enabled, false) AS is_enabled,
				created_at,
				updated_at
			FROM models
			WHERE provider_id = $1
			"#,
		)
		.bind(provider_id)
		.fetch_all(connection)
		.await
	}

	async fn bulk_insert_sync_models(connection: &mut sqlx::PgConnection, items: &[&ModelSyncInput]) -> Result<usize, sqlx::Error> {
		if items.is_empty() {
			return Ok(0);
		}

		let mut query_builder = sqlx::QueryBuilder::new(
			"INSERT INTO models (provider_id, model_id, display_name, capabilities, input_modalities, output_modalities, context_length, max_tokens, image_support) ",
		);

		query_builder.push_values(items, |mut builder, item| {
			builder
				.push_bind(item.provider_id)
				.push_bind(&item.model_id)
				.push_bind(&item.display_name)
				.push_bind(&item.capabilities)
				.push_bind(&item.input_modalities)
				.push_bind(&item.output_modalities)
				.push_bind(item.context_length)
				.push_bind(item.max_tokens)
				.push_bind(&item.image_support);
		});

		query_builder.build().execute(connection).await?;
		Ok(items.len())
	}

	async fn bulk_update_sync_models(connection: &mut sqlx::PgConnection, items: &[&ModelSyncInput]) -> Result<usize, sqlx::Error> {
		if items.is_empty() {
			return Ok(0);
		}

		let provider_ids: Vec<Uuid> = items.iter().map(|item| item.provider_id).collect();
		let model_ids: Vec<&str> = items.iter().map(|item| item.model_id.as_str()).collect();
		let display_names: Vec<&str> = items.iter().map(|item| item.display_name.as_str()).collect();
		let capabilities: Vec<&Value> = items.iter().map(|item| &item.capabilities).collect();
		let input_modalities: Vec<&Value> = items.iter().map(|item| &item.input_modalities).collect();
		let output_modalities: Vec<&Value> = items.iter().map(|item| &item.output_modalities).collect();
		let context_lengths: Vec<Option<i32>> = items.iter().map(|item| item.context_length).collect();
		let max_tokens: Vec<Option<i32>> = items.iter().map(|item| item.max_tokens).collect();
		let image_support: Vec<Option<&Value>> = items.iter().map(|item| item.image_support.as_ref()).collect();

		sqlx::query(
			r#"
			UPDATE models AS m SET
				display_name = CASE WHEN m.display_name_edited THEN m.display_name ELSE u.display_name END,
				capabilities = u.capabilities,
				input_modalities = u.input_modalities,
				output_modalities = u.output_modalities,
				context_length = u.context_length,
				max_tokens = u.max_tokens,
				image_support = u.image_support,
				is_enabled = NOT m.disabled_by_admin,
				updated_at = NOW()
			FROM (
				SELECT * FROM UNNEST($1::uuid[], $2::text[], $3::text[], $4::jsonb[], $5::jsonb[], $6::jsonb[], $7::int[], $8::int[], $9::jsonb[])
				AS t(provider_id, model_id, display_name, capabilities, input_modalities, output_modalities, context_length, max_tokens, image_support)
			) AS u
			WHERE m.provider_id = u.provider_id AND m.model_id = u.model_id
			"#,
		)
		.bind(&provider_ids)
		.bind(&model_ids)
		.bind(&display_names)
		.bind(&capabilities)
		.bind(&input_modalities)
		.bind(&output_modalities)
		.bind(&context_lengths)
		.bind(&max_tokens)
		.bind(&image_support)
		.execute(connection)
		.await?;

		Ok(items.len())
	}

	async fn bulk_disable_sync_models(connection: &mut sqlx::PgConnection, ids: &[Uuid]) -> Result<usize, sqlx::Error> {
		if ids.is_empty() {
			return Ok(0);
		}

		let result = sqlx::query("UPDATE models SET is_enabled = false, updated_at = NOW() WHERE id = ANY($1) AND is_enabled = true")
			.bind(ids)
			.execute(connection)
			.await?;
		Ok(result.rows_affected() as usize)
	}

	pub async fn find_name_and_model_id<'e, E>(executor: E, id: &Uuid) -> Result<Option<(String, String)>, sqlx::Error>
	where
		E: sqlx::Executor<'e, Database = sqlx::Postgres>,
	{
		let row = sqlx::query!(
			r#"
			SELECT display_name, model_id
			FROM models
			WHERE id = $1
			"#,
			id,
		)
		.fetch_optional(executor)
		.await?;

		Ok(row.map(|r| (r.display_name, r.model_id)))
	}
}

impl ModelPricing {
	async fn rows<'e, E: sqlx::PgExecutor<'e>>(executor: E, model_ids: Option<&[Uuid]>) -> Result<Vec<ModelPricingRow>, sqlx::Error> {
		sqlx::query_as::<_, ModelPricingRow>(
			r#"
			SELECT m.id AS model_id, m.model_id AS provider_model_id, m.is_enabled AS model_enabled, p.name AS provider_name, p.kind AS provider_kind, p.vendor AS provider_vendor, p.region AS provider_region, p.models AS provider_models, mpo.pricing AS override_pricing
			FROM models m
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_pricing_overrides mpo ON mpo.model_id = m.id
			WHERE $1::uuid[] IS NULL OR m.id = ANY($1)
			"#,
		)
		.bind(model_ids)
		.fetch_all(executor)
		.await
	}

	/// The provider config the running engine prices `model` with, or one built from its stored vendor when the
	/// engine has not registered its provider (a disabled one, say).
	async fn priced_provider(model: &PricedModel<'_>) -> omniference::types::ProviderConfig {
		match crate::ai::registered_provider(model.provider_name).await {
			Some(provider) => provider,
			None => model.stored_provider(),
		}
	}

	/// The ID Omniference prices `provider_model_id` (`provider/model`) by: the upstream ID of a fixed model listed
	/// under an alias, else the model's own.
	fn upstream_id(provider: &omniference::types::ProviderConfig, provider_model_id: &str) -> String {
		let public_id = provider_model_id
			.split_at_checked(provider.name.len())
			.filter(|(prefix, _)| prefix.eq_ignore_ascii_case(&provider.name))
			.and_then(|(_, rest)| rest.strip_prefix('/'))
			.or_else(|| provider_model_id.split_once('/').map(|(_, id)| id))
			.unwrap_or(provider_model_id);
		provider
			.endpoint
			.options
			.models
			.as_deref()
			.and_then(|models| models.iter().find(|model| model.alias.as_deref().unwrap_or(&model.id) == public_id))
			.map_or(public_id, |model| model.id.as_str())
			.to_string()
	}

	async fn catalog_price(catalog: &Catalog, model: &PricedModel<'_>) -> Option<omniference::catalog::ModelPricing> {
		let provider = Self::priced_provider(model).await;
		Self::serving_price(catalog, crate::ai::try_get().as_deref(), &provider, &Self::upstream_id(&provider, model.model_id)).await
	}

	/// The catalog price `engine` bills with: the model's own, else that of the model its provider serves it from.
	async fn serving_price(catalog: &Catalog, engine: Option<&OmniferenceEngine>, provider: &omniference::types::ProviderConfig, upstream_id: &str) -> Option<omniference::catalog::ModelPricing> {
		if let Some(own) = catalog.catalog_pricing(provider, upstream_id).await {
			return Some(own);
		}
		let source = crate::ai::discovered_model(engine?, &provider.name, upstream_id).await?.source_model?;
		catalog.catalog_pricing(provider, &source).await
	}

	/// A stored override, or `None` when it is missing or unreadable.
	#[must_use]
	pub fn override_sheet(value: Option<&Value>) -> Option<PriceSheet> {
		value.and_then(|value| PriceSheet::deserialize(value).ok())
	}

	/// The price a provider's model is billed at: `override_pricing` on top of the catalog price.
	/// `provider_model_id` is the stored `provider/model` ID.
	pub async fn effective_sheet(catalog: &Catalog, model: &PricedModel<'_>, override_pricing: Option<&Value>) -> Option<PriceSheet> {
		let catalog_sheet = Self::catalog_price(catalog, model).await.map(|pricing| PriceSheet::from_engine(&pricing));
		Self::merge(Self::override_sheet(override_pricing).as_ref(), catalog_sheet.as_ref())
	}

	fn merge(override_sheet: Option<&PriceSheet>, catalog: Option<&PriceSheet>) -> Option<PriceSheet> {
		match override_sheet {
			Some(sheet) => Some(sheet.over(catalog)),
			None => catalog.cloned(),
		}
	}

	async fn from_row(catalog: &Catalog, row: ModelPricingRow) -> Self {
		let provider = Self::priced_provider(&row.priced()).await;
		Self::from_priced_row(catalog, crate::ai::try_get().as_deref(), &provider, row).await
	}

	async fn from_priced_row(catalog: &Catalog, engine: Option<&OmniferenceEngine>, provider: &omniference::types::ProviderConfig, row: ModelPricingRow) -> Self {
		let catalog_sheet = Self::serving_price(catalog, engine, provider, &Self::upstream_id(provider, &row.provider_model_id)).await.map(|pricing| PriceSheet::from_engine(&pricing));
		let override_sheet = Self::override_sheet(row.override_pricing.as_ref());
		let effective = Self::merge(override_sheet.as_ref(), catalog_sheet.as_ref());
		let decimal = |value: Option<f64>| value.and_then(Decimal::from_f64);
		let catalog_rate = |pick: fn(&PriceSheet) -> Option<f64>| decimal(catalog_sheet.as_ref().and_then(pick));
		let effective_rate = |pick: fn(&PriceSheet) -> Option<f64>| decimal(effective.as_ref().and_then(pick)).unwrap_or(Decimal::ZERO);
		Self {
			model_id: row.model_id,
			reported_input: catalog_rate(|sheet| sheet.rates.input),
			reported_output: catalog_rate(|sheet| sheet.rates.output),
			effective_input: effective_rate(|sheet| sheet.rates.input),
			effective_output: effective_rate(|sheet| sheet.rates.output),
			pricing: effective.as_ref().and_then(PriceSheet::to_engine),
			override_pricing: override_sheet,
			catalog: catalog_sheet.map(PricedSheet::from),
			effective: effective.map(PricedSheet::from),
		}
	}

	/// The model's price: the manual override on top of the catalog price Omniference knows for the
	/// model's provider (models.dev and the catalog overrides).
	///
	/// # Errors
	/// Returns an error when the model cannot be loaded.
	pub async fn effective(pool: &sqlx::PgPool, model_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		let Some(row) = Self::rows(pool, Some(std::slice::from_ref(model_id))).await?.pop() else {
			return Ok(None);
		};
		Ok(Some(Self::from_row(&crate::ai::catalog(), row).await))
	}

	/// The effective prices of the models among `model_ids`, loaded in one query.
	///
	/// # Errors
	/// Returns an error when the prices cannot be loaded.
	pub async fn effective_among(pool: &sqlx::PgPool, model_ids: &[Uuid]) -> Result<Vec<Self>, sqlx::Error> {
		if model_ids.is_empty() {
			return Ok(Vec::new());
		}
		let catalog = crate::ai::catalog();
		let rows = Self::rows(pool, Some(model_ids)).await?;
		let mut prices = Vec::with_capacity(rows.len());
		for row in rows {
			prices.push(Self::from_row(&catalog, row).await);
		}
		Ok(prices)
	}

	/// Every manual price merged onto `catalog`, as `(provider name, model ID, pricing)`, the keys
	/// Omniference prices requests by; `engine` is the one being built, whose providers and discovered models they resolve against.
	/// Disabled models are left out, so a row a sync retired cannot price the alias that replaced it.
	///
	/// # Errors
	/// Returns an error when the prices cannot be loaded.
	pub async fn engine_overrides(
		pool: &sqlx::PgPool,
		catalog: &Catalog,
		engine: Option<&OmniferenceEngine>,
	) -> Result<Vec<(String, String, omniference::catalog::ModelPricing)>, sqlx::Error> {
		let rows = sqlx::query_as::<_, ModelPricingRow>(
			r#"
			SELECT m.id AS model_id, m.model_id AS provider_model_id, m.is_enabled AS model_enabled, p.name AS provider_name, p.kind AS provider_kind, p.vendor AS provider_vendor, p.region AS provider_region, p.models AS provider_models, mpo.pricing AS override_pricing
			FROM model_pricing_overrides mpo
			JOIN models m ON m.id = mpo.model_id AND m.is_enabled
			JOIN providers p ON p.id = m.provider_id
			"#,
		)
		.fetch_all(pool)
		.await?;
		let mut overrides = Vec::with_capacity(rows.len());
		for row in rows {
			let registered = match engine {
				Some(engine) => engine.get_provider(&row.provider_name).await,
				None => None,
			};
			let provider = registered.unwrap_or_else(|| row.priced().stored_provider());
			let (provider_name, upstream_id) = (row.provider_name.clone(), Self::upstream_id(&provider, &row.provider_model_id));
			if let Some(pricing) = Self::from_priced_row(catalog, engine, &provider, row).await.pricing {
				overrides.push((provider_name, upstream_id, pricing));
			}
		}
		Ok(overrides)
	}

	/// Sends the manual prices of the model's provider, merged onto the catalog price, to the running engine.
	///
	/// # Errors
	/// Returns an error when the prices cannot be loaded.
	pub async fn push_to_engine(pool: &sqlx::PgPool, model_id: &Uuid) -> Result<(), sqlx::Error> {
		match Self::rows(pool, Some(std::slice::from_ref(model_id))).await?.pop() {
			Some(row) => Self::push_provider(pool, &row.provider_name).await,
			None => Ok(()),
		}
	}

	/// Sends every manual price of one provider to the running engine, keyed by upstream ID: when several models map to
	/// one key, an enabled model with a price wins over an enabled one without, which wins over a disabled one, so a
	/// retired alias row cannot price or unprice the row that replaced it. Other providers' prices stay as they are.
	///
	/// # Errors
	/// Returns an error when the prices cannot be loaded.
	pub async fn push_provider(pool: &sqlx::PgPool, provider_name: &str) -> Result<(), sqlx::Error> {
		crate::types::gateway::cache::invalidate_models();
		let rows = sqlx::query_as::<_, ModelPricingRow>(
			r#"
			SELECT m.id AS model_id, m.model_id AS provider_model_id, m.is_enabled AS model_enabled, p.name AS provider_name, p.kind AS provider_kind, p.vendor AS provider_vendor, p.region AS provider_region, p.models AS provider_models, mpo.pricing AS override_pricing
			FROM models m
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_pricing_overrides mpo ON mpo.model_id = m.id
			WHERE p.name = $1
			"#,
		)
		.bind(provider_name)
		.fetch_all(pool)
		.await?;
		let Some(first) = rows.first() else {
			return Ok(());
		};
		let (catalog, engine) = (crate::ai::catalog(), crate::ai::try_get());
		let provider = Self::priced_provider(&first.priced()).await;
		let mut prices: HashMap<String, (u8, Option<omniference::catalog::ModelPricing>)> = HashMap::with_capacity(rows.len());
		for row in rows {
			let (enabled, has_override) = (row.model_enabled, row.override_pricing.is_some());
			let upstream_id = Self::upstream_id(&provider, &row.provider_model_id);
			let rank = u8::from(enabled) + u8::from(enabled && has_override);
			if prices.get(&upstream_id).is_some_and(|(held, _)| *held >= rank) {
				continue;
			}
			let pricing = if rank == 2 { Self::from_priced_row(&catalog, engine.as_deref(), &provider, row).await.pricing } else { None };
			prices.insert(upstream_id, (rank, pricing));
		}
		for (upstream_id, (_, pricing)) in prices {
			match pricing {
				Some(pricing) => catalog.set_pricing_override(provider_name, &upstream_id, pricing).await,
				None => catalog.clear_pricing_override(provider_name, &upstream_id).await,
			}
		}
		Ok(())
	}

	/// Validates `sheet` against the model's catalog price and stores it as the model's override in
	/// `tx`, audited. Call [`ModelPricing::push_to_engine`] once it is committed.
	///
	/// # Errors
	/// Returns `NotFound` for an unknown model, a validation error for an invalid price, or a
	/// database error.
	pub async fn store_override(tx: &mut Transaction<'_, Postgres>, model_id: &Uuid, sheet: PriceSheet, actor_id: &Uuid) -> Result<(), PriceSheetError> {
		let row = Self::rows(&mut **tx, Some(std::slice::from_ref(model_id))).await?.pop().ok_or(PriceSheetError::NotFound)?;
		let catalog = Self::catalog_price(&crate::ai::catalog(), &row.priced())
			.await
			.map(|pricing| PriceSheet::from_engine(&pricing));
		let sheet = sheet.normalized();
		sheet.validate(catalog.as_ref())?;
		Model::check_not_in_file(tx, model_id, &[ModelField::Price]).await?;
		let pricing = serde_json::to_value(&sheet).map_err(|_| PriceSheetError::MissingBaseRates)?;
		Self::write_override(tx, model_id, &pricing).await?;
		Self::audit(tx, EVENT_MODEL_PRICING_UPDATED, actor_id, model_id, serde_json::json!({ "pricing": pricing })).await?;
		Ok(())
	}

	pub(super) async fn write_override(connection: &mut sqlx::PgConnection, model_id: &Uuid, pricing: &Value) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
			INSERT INTO model_pricing_overrides (model_id, pricing)
			VALUES ($1, $2)
			ON CONFLICT (model_id) DO UPDATE
			SET pricing = EXCLUDED.pricing,
			    updated_at = NOW()
			"#,
		)
		.bind(model_id)
		.bind(pricing)
		.execute(connection)
		.await?;
		Ok(())
	}

	/// Validates and stores `sheet` as the model's override in one audited transaction, sends it to
	/// the engine and returns the model's new price.
	///
	/// # Errors
	/// See [`ModelPricing::store_override`].
	pub async fn save_override(pool: &sqlx::PgPool, model_id: &Uuid, sheet: PriceSheet, actor_id: &Uuid) -> Result<Self, PriceSheetError> {
		let mut tx = pool.begin().await?;
		Self::store_override(&mut tx, model_id, sheet, actor_id).await?;
		tx.commit().await?;
		Self::push_to_engine(pool, model_id).await?;
		Self::effective(pool, model_id).await?.ok_or(PriceSheetError::NotFound)
	}

	/// Removes the model's override, audited, so the engine falls back to the catalog price.
	///
	/// # Errors
	/// Returns an error when the configuration file sets the price or the override cannot be removed.
	pub async fn delete_override(pool: &sqlx::PgPool, model_id: &Uuid, actor_id: &Uuid) -> Result<(), PriceSheetError> {
		let mut tx = pool.begin().await?;
		Model::check_not_in_file(&mut tx, model_id, &[ModelField::Price]).await?;
		if Self::remove_override(&mut tx, model_id).await? {
			Self::audit(&mut tx, EVENT_MODEL_PRICING_DELETED, actor_id, model_id, serde_json::json!({})).await?;
		}
		tx.commit().await?;
		Ok(Self::push_to_engine(pool, model_id).await?)
	}

	/// Returns whether there was an override.
	pub(super) async fn remove_override(connection: &mut sqlx::PgConnection, model_id: &Uuid) -> Result<bool, sqlx::Error> {
		let removed = sqlx::query("DELETE FROM model_pricing_overrides WHERE model_id = $1").bind(model_id).execute(connection).await?;
		Ok(removed.rows_affected() > 0)
	}

	/// Whether the model has a price to bill with, as `connection` sees it.
	///
	/// # Errors
	/// Returns an error when the price cannot be loaded.
	pub(super) async fn is_priced(connection: &mut sqlx::PgConnection, model_id: &Uuid) -> Result<bool, sqlx::Error> {
		let Some(row) = Self::rows(connection, Some(std::slice::from_ref(model_id))).await?.pop() else {
			return Ok(false);
		};
		Ok(Self::from_row(&crate::ai::catalog(), row).await.pricing.is_some())
	}

	async fn audit(tx: &mut Transaction<'_, Postgres>, event: &str, actor_id: &Uuid, model_id: &Uuid, metadata: Value) -> Result<(), sqlx::Error> {
		let entry = AuditEntry {
			event,
			actor_id,
			target_type: AUDIT_MODEL_TARGET,
			target_id: model_id,
			metadata,
		};
		AuditLog::write(tx, entry).await
	}

	fn charges(&self) -> bool {
		let positive = |range: &PriceRange| range.max > 0.0;
		let Some(effective) = self.effective.as_ref() else {
			return false;
		};
		effective.price.charges_beyond_tokens() || effective.summary.as_ref().is_some_and(|summary| positive(&summary.input) || positive(&summary.output))
	}

	/// Prices an estimate for a model at the current time, at the context tier the estimated prompt
	/// reaches and the service tier it asks for; unpriced models estimate to zero. A unit the model has no rate for is left out, so a
	/// model priced in tokens is not refused for its estimated audio seconds or characters.
	///
	/// # Errors
	/// Returns an error when pricing cannot be loaded.
	pub async fn estimate_cost(pool: &sqlx::PgPool, model_id: &Uuid, tokens: crate::types::TokenEstimate) -> Result<Decimal, sqlx::Error> {
		Ok(Self::effective(pool, model_id).await?.and_then(|pricing| pricing.pricing).map_or(Decimal::ZERO, |pricing| Self::price(&pricing, &tokens)))
	}

	/// Pre-resolved effective pricing stored inside cached gateway models so per-request cost estimates
	/// avoid acquiring engine/catalog locks or reparsing `PriceSheet` JSON.
	pub async fn resolve_cached_pricing(inference: &crate::types::GatewayInference) -> crate::types::CachedModelPricing {
		let row = ModelPricingRow {
			model_id: inference.model_id,
			provider_model_id: inference.engine_model_id.clone(),
			provider_name: inference.provider_name.clone(),
			provider_kind: inference.provider_kind.clone(),
			model_enabled: true,
			provider_vendor: None,
			provider_region: None,
			provider_models: None,
			override_pricing: inference.override_pricing.clone(),
		};
		let effective = Self::from_row(&crate::ai::catalog(), row).await;
		let is_free = effective.free();
		crate::types::CachedModelPricing {
			pricing: effective.pricing.map(std::sync::Arc::new),
			is_free,
		}
	}

	/// [`ModelPricing::charged_estimate`] computed in memory from already-resolved model metadata, avoiding a DB query.
	pub async fn charged_estimate_resolved(inference: &crate::types::GatewayInference, tokens: crate::types::TokenEstimate) -> Option<Decimal> {
		if let Some(cached) = inference.cached_pricing.as_ref() {
			if cached.is_free {
				return None;
			}
			return Some(cached.pricing.as_deref().map_or(Decimal::ZERO, |pricing| Self::price(pricing, &tokens)));
		}
		let cached = Self::resolve_cached_pricing(inference).await;
		if cached.is_free {
			return None;
		}
		Some(cached.pricing.as_deref().map_or(Decimal::ZERO, |pricing| Self::price(pricing, &tokens)))
	}

	/// [`ModelPricing::estimate_cost`] from one pricing lookup, or `None` when the model's known price is zero;
	/// models without a price are not free.
	///
	/// # Errors
	/// Returns an error when pricing cannot be loaded.
	pub async fn charged_estimate(pool: &sqlx::PgPool, model_id: &Uuid, tokens: crate::types::TokenEstimate) -> Result<Option<Decimal>, sqlx::Error> {
		let effective = Self::effective(pool, model_id).await?;
		if effective.as_ref().is_some_and(Self::free) {
			return Ok(None);
		}
		Ok(Some(effective.and_then(|pricing| pricing.pricing).map_or(Decimal::ZERO, |pricing| Self::price(&pricing, &tokens))))
	}

	/// The effective prices as the engine reads them.
	///
	/// # Errors
	/// Returns an error when pricing cannot be loaded.
	pub async fn engine_pricing(pool: &sqlx::PgPool, model_id: &Uuid) -> Result<Option<omniference::catalog::ModelPricing>, sqlx::Error> {
		Ok(Self::effective(pool, model_id).await?.and_then(|effective| effective.pricing))
	}

	fn free(&self) -> bool {
		self.pricing.is_some() && !self.charges()
	}

	fn price(pricing: &omniference::catalog::ModelPricing, tokens: &crate::types::TokenEstimate) -> Decimal {
		let clamp = |value: u64| u32::try_from(value).unwrap_or(u32::MAX);
		let now = SystemTime::now();
		let tier = tokens.service_tier.as_deref();
		let rates = pricing.resolve(clamp(tokens.input), now, tier);
		let units = &tokens.units;
		let video = units.video.as_ref().and_then(|video| video.usage(&rates.optional));
		// A price list that leaves this resolution out may still bill it, so its dearest rate is reserved.
		let unlisted = units.video.as_ref().filter(|_| video.is_none());
		let dearest = rates.optional.video_rates.iter().map(|rate| rate.per_second).reduce(f64::max);
		let video_cost = unlisted.zip(dearest).map_or(0.0, |(video, rate)| f64::from(video.seconds) * rate);
		let video_tokens = unlisted.filter(|_| dearest.is_none()).map_or(0, |video| u64::from(video.seconds).saturating_mul(VIDEO_TOKENS_PER_SECOND));
		let priced = |rate: Option<f64>, count: u64| if rate.is_some() { count } else { 0 };
		let usage = omniference::catalog::UsageBreakdown {
			input_tokens: clamp(tokens.input),
			output_tokens: clamp(tokens.output.saturating_add(video_tokens)),
			input_audio_tokens: clamp(priced(rates.optional.input_audio, units.input_audio_tokens)),
			output_audio_tokens: clamp(priced(rates.optional.output_audio, units.output_audio_tokens)),
			input_audio_seconds: priced(rates.optional.per_audio_second, units.audio_seconds) as f64,
			input_characters: priced(rates.optional.per_character, units.characters),
			requests: units.requests,
			searches: clamp(priced(rates.optional.per_search, u64::from(units.searches))),
			pages: clamp(priced(rates.optional.per_page, u64::from(units.pages))),
			video,
			..Default::default()
		};
		omniference::catalog::compute_cost(Some(pricing), &usage, now, tier)
			.ok()
			.and_then(|cost| Decimal::from_f64(cost.total + video_cost))
			.unwrap_or(Decimal::ZERO)
	}

	/// Models that cost money, plus models without a known price, which budgets treat as priced.
	///
	/// # Errors
	/// Returns an error when the models cannot be loaded.
	pub async fn priced_model_ids(pool: &sqlx::PgPool) -> Result<Vec<Uuid>, sqlx::Error> {
		let rows = Self::rows(pool, None).await?;
		let catalog = crate::ai::catalog();
		let mut priced = Vec::with_capacity(rows.len());
		for row in rows {
			let pricing = Self::from_row(&catalog, row).await;
			if pricing.pricing.is_none() || pricing.charges() {
				priced.push(pricing.model_id);
			}
		}
		Ok(priced)
	}
}

impl Model {
	/// Marks the models a user's budget currently blocks; a failed budget lookup marks none.
	pub async fn mark_budget_blocked(pool: &sqlx::PgPool, user_id: Uuid, models: impl IntoIterator<Item = &mut ModelListPublic> + Send) {
		let blocked_ids: std::collections::HashSet<Uuid> = match crate::types::Budget::status_for(pool, crate::types::BudgetSubject::user(user_id)).await {
			Ok(status) => status.blocked_model_ids.into_iter().collect(),
			Err(e) => {
				tracing::warn!(error = %e, "failed to load budget status for model list");
				std::collections::HashSet::new()
			}
		};
		for model in models {
			model.budget_blocked = blocked_ids.contains(&model.id);
		}
	}
}
