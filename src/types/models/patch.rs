use super::{AdminModelPatchBody, BulkModelFilter, BulkSetModelsEnabledRequest, BulkSetModelsEnabledResponse, Model, ModelPricing};
use std::collections::HashSet;
use crate::types::models_configs::{ModelConfig, ModelConfigPatchField};
use crate::types::AppError;
use crate::types::store_from_data_uri;
use crate::utils::images::{image_url, is_data_uri};
use crate::utils::response::ErrorCode;
use serde_json::Value;
use crate::logging::AuditLog;
use crate::types::{AUDIT_TEAM_TARGET, AssignmentKind, AssignmentTarget, AssignmentsResponse, AuditEntry, EVENT_TEAM_MODELS_UPDATED, Team};
use sqlx::types::Json;
use uuid::Uuid;

impl Model {
	/// Model access is granted to teams; grants to roles or users are not enforced anywhere.
	pub const ASSIGNMENT_KINDS: [AssignmentKind; 1] = [AssignmentKind::Team];

	/// The teams that may use a model; teams that get it through "all models" or a provider grant are `inherited`.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn assignments(pool: &sqlx::PgPool, model_id: &Uuid) -> Result<AssignmentsResponse, sqlx::Error> {
		let rows = sqlx::query_as::<_, (String, Uuid, String, bool)>(
			r#"
			SELECT 'team', t.id, t.name::text,
			       NOT EXISTS (SELECT 1 FROM team_model_access a WHERE a.team_id = t.id AND a.model_id = m.id)
			FROM teams t
			JOIN models m ON m.id = $1
			WHERE t.allow_all_models
			   OR EXISTS (SELECT 1 FROM team_model_access a WHERE a.team_id = t.id AND (a.model_id = m.id OR a.provider_id = m.provider_id))
			ORDER BY lower(t.name)
			"#,
		)
		.bind(model_id)
		.fetch_all(pool)
		.await?;
		Ok(AssignmentsResponse {
			kinds: Self::ASSIGNMENT_KINDS.to_vec(),
			single: false,
			roles: Vec::new(),
			targets: rows.into_iter().map(AssignmentTarget::from).collect(),
		})
	}

	/// Makes `team_ids` the only teams with their own grant for a model, auditing every team that changed in one transaction.
	///
	/// # Errors
	///
	/// Returns an error when the model or a team does not exist or a change cannot be stored or audited; nothing is changed then.
	pub async fn replace_assignments(pool: &sqlx::PgPool, actor_id: &Uuid, model_id: &Uuid, team_ids: &[Uuid]) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query("SELECT id FROM models WHERE id = $1 FOR UPDATE").bind(model_id).execute(&mut *tx).await?;
		let removed: Vec<Uuid> = sqlx::query_scalar("DELETE FROM team_model_access WHERE model_id = $1 AND team_id <> ALL($2) RETURNING team_id")
			.bind(model_id)
			.bind(team_ids)
			.fetch_all(&mut *tx)
			.await?;
		let added: Vec<Uuid> = sqlx::query_scalar(
			"INSERT INTO team_model_access (team_id, model_id) SELECT team_id, $1 FROM unnest($2::uuid[]) AS team_id ON CONFLICT DO NOTHING RETURNING team_id",
		)
		.bind(model_id)
		.bind(team_ids)
		.fetch_all(&mut *tx)
		.await?;
		let changes = removed.iter().map(|team_id| (team_id, false)).chain(added.iter().map(|team_id| (team_id, true)));
		for (team_id, granted) in changes {
			let (provider_ids, model_ids) = Team::stored_model_access(&mut tx, team_id).await?;
			let mut before: Vec<Uuid> = model_ids.iter().filter(|id| *id != model_id).copied().collect();
			if !granted {
				before.push(*model_id);
				before.sort_unstable();
			}
			let entry = AuditEntry {
				event: EVENT_TEAM_MODELS_UPDATED,
				actor_id,
				target_type: AUDIT_TEAM_TARGET,
				target_id: team_id,
				metadata: serde_json::json!({
					"before": { "provider_ids": provider_ids, "model_ids": before },
					"after": { "provider_ids": provider_ids, "model_ids": model_ids },
				}),
			};
			AuditLog::write(&mut tx, entry).await?;
		}
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_access();
		Ok(())
	}

	pub async fn patch(conn: &mut sqlx::PgConnection, id: &Uuid, display_name: Option<&str>, is_enabled: Option<bool>) -> Result<Option<Self>, sqlx::Error> {
		if display_name.is_none() && is_enabled.is_none() {
			return Self::find_by_id_on_connection(conn, id).await;
		}

		sqlx::query("UPDATE models SET display_name_edited = display_name_edited OR $2, disabled_by_admin = COALESCE(NOT $3, disabled_by_admin) WHERE id = $1")
			.bind(id)
			.bind(display_name.is_some())
			.bind(is_enabled)
			.execute(&mut *conn)
			.await?;

		sqlx::query_as!(
			Model,
			r#"
			UPDATE models
			SET
				display_name = COALESCE($2, display_name),
				is_enabled = COALESCE($3, is_enabled),
				updated_at = NOW()
			WHERE id = $1
			RETURNING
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
			"#,
			id,
			display_name,
			is_enabled,
		)
		.fetch_optional(&mut *conn)
		.await
	}

	async fn find_by_id_on_connection(conn: &mut sqlx::PgConnection, id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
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
		.fetch_optional(&mut *conn)
		.await
	}
}

/// Returns true when the string contains an HTML event-handler attribute like `onload=`.
fn has_event_handler(value: &str) -> bool {
	let lower = value.to_ascii_lowercase();
	let bytes = lower.as_bytes();
	for i in 0..bytes.len().saturating_sub(2) {
		if bytes[i] == b'o' && bytes[i + 1] == b'n' && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric()) {
			let mut j = i + 2;
			while j < bytes.len() && bytes[j].is_ascii_alphabetic() {
				j += 1;
			}
			if j > i + 2 && j < bytes.len() && bytes[j] == b'=' {
				return true;
			}
		}
	}
	false
}

/// Validates a raw SVG icon string before it is stored and later rendered via `v-html`.
///
/// Data URIs are exempt (they are sniffed as raster images and replaced by an internal
/// image URL). Raw strings must be benign SVG: start with `<svg` and contain no
/// `<script`, `javascript:`, or event-handler attributes.
fn validate_icon_svg(value: &str) -> bool {
	let trimmed = value.trim();
	if trimmed.is_empty() {
		return true;
	}
	let lower = trimmed.to_ascii_lowercase();
	lower.starts_with("<svg") && !lower.contains("<script") && !lower.contains("javascript:") && !has_event_handler(trimmed)
}

/// Merges `reasoning_effort` and `reasoning_budget_tokens` into the `extra_settings` JSON blob.
///
/// Returns `None` if neither reasoning field was included in the request (meaning
/// `extra_settings` itself should not be touched).
fn build_extra_settings(base: Option<&Value>, reasoning_effort: Option<Option<&str>>, reasoning_budget_tokens: Option<Option<u32>>) -> Option<Value> {
	if reasoning_effort.is_none() && reasoning_budget_tokens.is_none() {
		return None;
	}

	let mut map = if let Some(Value::Object(obj)) = base {
		obj.clone()
	} else {
		serde_json::Map::new()
	};

	match reasoning_effort {
		Some(Some(effort)) => {
			map.insert("reasoning_effort".to_string(), Value::String(effort.to_string()));
		}
		Some(None) => {
			map.remove("reasoning_effort");
		}
		None => {}
	}

	match reasoning_budget_tokens {
		Some(Some(budget)) => {
			map.insert("reasoning_budget_tokens".to_string(), Value::Number(budget.into()));
		}
		Some(None) => {
			map.remove("reasoning_budget_tokens");
		}
		None => {}
	}

	Some(Value::Object(map))
}

fn config_fields<'a>(req: &'a AdminModelPatchBody, icon: &'a Option<Option<String>>, extra_settings: &'a Option<Value>) -> Vec<ModelConfigPatchField<'a>> {
	use ModelConfigPatchField as Field;
	[
		req.description.as_ref().map(|v| Field::Description(v.as_deref())),
		icon.as_ref().map(|v| Field::Icon(v.as_deref())),
		req.system_prompt.as_ref().map(|v| Field::SystemPrompt(v.as_deref())),
		req.sampling.as_ref().and_then(Option::as_ref).map(Field::SamplingMerge),
		req.input_modalities.as_ref().map(|v| Field::InputModalities(v.as_ref())),
		req.output_modalities.as_ref().map(|v| Field::OutputModalities(v.as_ref())),
		req.context_length.map(Field::ContextLength),
		req.max_output_tokens.map(Field::MaxOutputTokens),
		req.enabled_tools.as_ref().map(|v| Field::EnabledTools(v.as_ref())),
		req.is_public.map(Field::IsPublic),
		req.is_featured.map(Field::IsFeatured),
		req.is_default.map(Field::IsDefault),
		req.is_favorite.map(Field::IsFavorite),
		req.category.as_ref().map(|v| Field::Category(v.as_deref())),
		req.tags.as_ref().map(|v| Field::Tags(v.as_ref())),
		extra_settings.as_ref().map(|v| Field::ExtraSettings(Some(v))),
	]
	.into_iter()
	.flatten()
	.collect()
}

async fn checked_icon(pool: &sqlx::PgPool, icon: &Option<Option<String>>) -> Result<Option<Option<String>>, AppError> {
	Ok(match icon {
		Some(Some(s)) if is_data_uri(s) => {
			let stored = store_from_data_uri(pool, s, None, Some("model_icon")).await.map_err(|error| {
				tracing::error!("Failed to store model icon: {error}");
				ErrorCode::InternalError
			})?;
			Some(Some(image_url(stored.id)))
		}
		Some(inner) => match inner.as_deref() {
			Some(s) if !validate_icon_svg(s) => return Err(ErrorCode::ValidationFailed.into()),
			other => Some(other.map(str::to_owned)),
		},
		None => None,
	})
}

impl Model {
	/// Applies an admin's patch to a model, its system config and its price override in one transaction.
	///
	/// # Errors
	///
	/// Returns `NotFound` for an unknown model, `ValidationFailed` for an unsafe icon and database errors otherwise.
	pub async fn apply_admin_patch(pool: &sqlx::PgPool, id: &Uuid, req: AdminModelPatchBody, actor: &Uuid) -> Result<(), AppError> {
		let icon = checked_icon(pool, &req.icon).await?;

		let mut tx = pool.begin().await?;

		if req.display_name.is_some() || req.is_enabled.is_some() {
			Self::patch(&mut tx, id, req.display_name.as_deref(), req.is_enabled).await?.ok_or(ErrorCode::NotFound)?;
		}

		let (m_name, m_id) = Self::find_name_and_model_id(&mut *tx, id).await?.ok_or(ErrorCode::NotFound)?;
		ModelConfig::ensure_system_config(&mut tx, id, &m_id, &m_name).await?;

		let extra_settings = build_extra_settings(
			req.extra_settings.as_ref().and_then(|v| v.as_ref()),
			req.reasoning_effort.as_ref().map(|v| v.as_deref()),
			req.reasoning_budget_tokens.as_ref().map(|v| *v),
		);

		let fields = config_fields(&req, &icon, &extra_settings);
		if !fields.is_empty() {
			ModelConfig::patch_system_config(&mut tx, id, &fields).await?;
		}

		let has_pricing = req.pricing.is_some() || req.is_enabled.is_some();
		if let Some(pricing) = req.pricing {
			ModelPricing::store_override(&mut tx, id, pricing, actor).await?;
		}

		tx.commit().await?;
		crate::types::gateway::cache::invalidate_models();
		if has_pricing {
			ModelPricing::push_to_engine(pool, id).await?;
		}

		Ok(())
	}

	/// Atomically updates `is_enabled` and `disabled_by_admin` for one model, invalidates gateway model cache once, and syncs engine pricing.
	///
	/// # Errors
	///
	/// Returns `NotFound` for an unknown model or database errors otherwise.
	pub async fn set_enabled(pool: &sqlx::PgPool, id: &Uuid, is_enabled: bool) -> Result<(), AppError> {
		let mut tx = pool.begin().await?;
		let provider_name: Option<String> = sqlx::query_scalar(
			r#"
			UPDATE models m
			SET is_enabled = $2, disabled_by_admin = NOT $2, updated_at = NOW()
			FROM providers p
			WHERE m.id = $1 AND p.id = m.provider_id
			RETURNING p.name
			"#,
		)
		.bind(id)
		.bind(is_enabled)
		.fetch_optional(&mut *tx)
		.await?;
		let provider_name = provider_name.ok_or(ErrorCode::NotFound)?;
		tx.commit().await?;

		crate::types::gateway::cache::invalidate_models();
		ModelPricing::sync_provider_prices(pool, &provider_name).await?;
		Ok(())
	}

	/// Atomically updates `is_enabled` and `disabled_by_admin` for selected or filtered models in one transaction,
	/// invalidates gateway model cache once, and syncs engine pricing for affected providers.
	///
	/// # Errors
	///
	/// Returns `ValidationFailed` when neither `model_ids` nor `filter` is provided, or database errors otherwise.
	pub async fn bulk_set_enabled(pool: &sqlx::PgPool, req: &BulkSetModelsEnabledRequest) -> Result<BulkSetModelsEnabledResponse, AppError> {
		let mut tx = pool.begin().await?;
		let target_ids = match (&req.model_ids, &req.filter) {
			(Some(ids), _) => ids.clone(),
			(None, Some(filter)) => Self::matching_ids_for_bulk(&mut tx, filter).await?,
			(None, None) => return Err(ErrorCode::ValidationFailed.into()),
		};
		if target_ids.is_empty() {
			tx.commit().await?;
			return Ok(BulkSetModelsEnabledResponse { updated: 0 });
		}

		let updated_providers: Vec<String> = sqlx::query_scalar(
			r#"
			UPDATE models m
			SET is_enabled = $2, disabled_by_admin = NOT $2, updated_at = NOW()
			FROM providers p
			WHERE m.id = ANY($1) AND p.id = m.provider_id
			RETURNING p.name
			"#,
		)
		.bind(&target_ids)
		.bind(req.is_enabled)
		.fetch_all(&mut *tx)
		.await?;
		let updated = updated_providers.len();
		tx.commit().await?;

		if updated > 0 {
			crate::types::gateway::cache::invalidate_models();
			let providers: HashSet<String> = updated_providers.into_iter().collect();
			for provider_name in providers {
				ModelPricing::sync_provider_prices(pool, &provider_name).await?;
			}
		}

		Ok(BulkSetModelsEnabledResponse { updated })
	}

	async fn matching_ids_for_bulk(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, filter: &BulkModelFilter) -> Result<Vec<Uuid>, sqlx::Error> {
		let search = filter
			.query
			.as_deref()
			.map(str::trim)
			.filter(|s| !s.is_empty())
			.map(|s| format!("%{}%", Self::escape_like_pattern(s)));

		type BulkModelRow = (Uuid, Json<Vec<String>>, Json<Vec<String>>);
		let rows: Vec<BulkModelRow> = sqlx::query_as(
			r#"
			SELECT
				m.id,
				COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) AS capabilities,
				COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) AS output_modalities
			FROM models m
			JOIN providers p ON m.provider_id = p.id
			LEFT JOIN model_configs sys_mc
				ON sys_mc.model_id = m.id
				AND sys_mc.owner_id IS NULL
			WHERE (
				$1::TEXT IS NULL
				OR m.display_name ILIKE $1 ESCAPE '\'
				OR p.name ILIKE $1 ESCAPE '\'
			)
			AND ($2::UUID IS NULL OR p.id = $2)
			AND ($3::BOOL IS NULL OR COALESCE(m.is_enabled, false) = $3)
			"#,
		)
		.bind(search.as_deref())
		.bind(filter.provider_id)
		.bind(filter.is_enabled)
		.fetch_all(&mut **tx)
		.await?;

		Ok(rows
			.into_iter()
			.filter(|(_, caps, outs)| filter.kind.as_deref().is_none_or(|kind| crate::types::gateway::model_type(&caps.0, &outs.0) == kind))
			.map(|(id, _, _)| id)
			.collect())
	}
}
