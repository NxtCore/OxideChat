use super::patch::saved;
use super::rows::{
	AliasRow, EnabledGatewayTargetRow, GatewayModelRow, ListedGatewayModelRow, ListedModelAliasRow, ModelAliasRow, NameRow, TargetRow,
};
use super::{
	AdminGatewayModelResponse, EVENT_CREATED, EnabledGatewayTarget, GatewayAliasesResponse, GatewayModel, GatewayModelError, GatewayModelRoute,
	GatewayModelTarget, GatewayName, ModelAliasResponse, SaveGatewayModelRequest,
};
use crate::types::{GatewayAuthContext, model_type};
use omniference::types::providers::OpenAIModel;
use serde_json::json;
use sqlx::types::Json;
use sqlx::{PgConnection, PgPool};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// `owned_by` of gateway models in `/models`.
const GATEWAY_MODEL_OWNER: &str = "oxidechat";

impl GatewayModel {
	/// Every gateway model with its aliases and targets, by name.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn list(pool: &PgPool) -> Result<Vec<AdminGatewayModelResponse>, sqlx::Error> {
		Self::snapshot(pool, None).await
	}

	/// One gateway model with its aliases and targets.
	///
	/// # Errors
	///
	/// `NotFound` or the database error.
	pub async fn find(pool: &PgPool, id: &Uuid) -> Result<AdminGatewayModelResponse, GatewayModelError> {
		Self::snapshot(pool, Some(id)).await?.pop().ok_or(GatewayModelError::NotFound)
	}

	/// Loads gateway models from one snapshot, so a name and an alias swapped meanwhile are never read half-way.
	async fn snapshot(pool: &PgPool, id: Option<&Uuid>) -> Result<Vec<AdminGatewayModelResponse>, sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query!("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY").execute(&mut *tx).await?;
		let models = Self::load(&mut tx, id).await?;
		tx.commit().await?;
		Ok(models)
	}

	/// Loads both gateway models and provider model aliases from one snapshot.
	pub(super) async fn aliases_snapshot(pool: &PgPool) -> Result<GatewayAliasesResponse, sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query!("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY").execute(&mut *tx).await?;
		let gateway_models = Self::load(&mut tx, None).await?;
		let model_aliases = Self::load_model_aliases(&mut tx).await?;
		tx.commit().await?;
		Ok(GatewayAliasesResponse { gateway_models, model_aliases })
	}

	pub(super) async fn load(conn: &mut PgConnection, id: Option<&Uuid>) -> Result<Vec<AdminGatewayModelResponse>, sqlx::Error> {
		let models = sqlx::query_as!(
			GatewayModelRow,
			r#"
			SELECT id, name, enabled, retries, first_chunk_timeout_ms, created_at, updated_at,
			       EXISTS (SELECT 1 FROM config_file_entries entry WHERE entry.kind = 'gateway_model' AND entry.entity_id = gateway_models.id) AS "managed_by_config_file!"
			FROM gateway_models
			WHERE ($1::uuid IS NULL OR id = $1)
			ORDER BY LOWER(name)
			"#,
			id
		)
		.fetch_all(&mut *conn)
		.await?;
		let ids: Vec<Uuid> = models.iter().map(|model| model.id).collect();
		let targets = sqlx::query_as!(
			TargetRow,
			r#"
			SELECT t.gateway_model_id, m.id AS model_id, m.model_id AS engine_model_id, COALESCE(c.name, m.display_name) AS "display_name!",
			       p.name AS provider_name,
			       COALESCE(c.capabilities, m.capabilities, '[]'::jsonb) AS "capabilities!: Json<Vec<String>>",
			       COALESCE(c.output_modalities, m.output_modalities, '[]'::jsonb) AS "output_modalities!: Json<Vec<String>>",
			       (COALESCE(m.is_enabled, false) AND COALESCE(p.is_enabled, false)) AS "enabled!", t.priority, t.weight
			FROM gateway_model_targets t
			JOIN models m ON m.id = t.model_id
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			WHERE t.gateway_model_id = ANY($1)
			ORDER BY t.priority, t.position
			"#,
			&ids
		)
		.fetch_all(&mut *conn)
		.await?;
		let aliases = sqlx::query_as!(
			AliasRow,
			r#"SELECT gateway_model_id AS "gateway_model_id!", alias FROM gateway_model_aliases WHERE gateway_model_id = ANY($1) ORDER BY LOWER(alias)"#,
			&ids
		)
		.fetch_all(&mut *conn)
		.await?;
		let names: Vec<String> = models
			.iter()
			.map(|model| model.name.clone())
			.chain(aliases.iter().map(|alias| alias.alias.clone()))
			.collect();
		let shadowed: HashSet<String> = Self::provider_model_ids_among(conn, &names).await?.into_iter().collect();
		let mut targets_by_model: HashMap<Uuid, Vec<TargetRow>> = HashMap::with_capacity(models.len());
		for target in targets {
			targets_by_model.entry(target.gateway_model_id).or_default().push(target);
		}
		let mut aliases_by_model: HashMap<Uuid, Vec<String>> = HashMap::with_capacity(models.len());
		for alias in aliases {
			aliases_by_model.entry(alias.gateway_model_id).or_default().push(alias.alias);
		}
		let mut responses = Vec::with_capacity(models.len());
		for model in models {
			let own_aliases = aliases_by_model.remove(&model.id).unwrap_or_default();
			let shadows = std::iter::once(&model.name)
				.chain(&own_aliases)
				.filter(|name| shadowed.contains(&name.to_lowercase()))
				.cloned()
				.collect();
			let own_targets = targets_by_model.remove(&model.id).unwrap_or_default();
			responses.push(AdminGatewayModelResponse {
				id: model.id,
				name: model.name,
				enabled: model.enabled,
				retries: model.retries,
				first_chunk_timeout_ms: model.first_chunk_timeout_ms,
				aliases: own_aliases,
				targets: own_targets.into_iter().map(Into::into).collect(),
				shadows,
				created_at: model.created_at,
				updated_at: model.updated_at,
				managed_by_config_file: model.managed_by_config_file,
			});
		}
		Ok(responses)
	}

	/// The lowercased names among `names` that are also a provider model's ID (`model` or `provider/model`).
	async fn provider_model_ids_among(conn: &mut PgConnection, names: &[String]) -> Result<Vec<String>, sqlx::Error> {
		let lowered: Vec<String> = names.iter().map(|name| name.to_lowercase()).collect();
		sqlx::query_scalar!(
			r#"
			SELECT n AS "name!" FROM unnest($1::text[]) AS n
			WHERE EXISTS (
				SELECT 1 FROM models m JOIN providers p ON p.id = m.provider_id
				WHERE LOWER(m.model_id) = n OR LOWER(p.name || '/' || m.model_id) = n
			)
			"#,
			&lowered
		)
		.fetch_all(&mut *conn)
		.await
	}

	/// Stores a new gateway model and audits it in one transaction.
	///
	/// # Errors
	///
	/// A validation [`GatewayModelError`] or the database error; nothing is stored then.
	pub async fn create(pool: &PgPool, actor_id: &Uuid, request: SaveGatewayModelRequest) -> Result<AdminGatewayModelResponse, GatewayModelError> {
		let request = request.normalized()?;
		let mut tx = Self::begin_save(pool, None, &request).await?;
		let id = sqlx::query_scalar!(
			"INSERT INTO gateway_models (name, enabled, retries, first_chunk_timeout_ms) VALUES ($1, $2, $3, $4) RETURNING id",
			request.name,
			request.enabled,
			request.retries,
			request.first_chunk_timeout_ms
		)
		.fetch_one(&mut *tx)
		.await?;
		Self::store_children(&mut tx, &id, &request).await?;
		Self::audit(&mut tx, EVENT_CREATED, actor_id, &id, json!({ "after": saved(&request) })).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_models();
		Self::find(pool, &id).await
	}

	/// Every alias that names a provider model directly, by alias.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn model_aliases(pool: &PgPool) -> Result<Vec<ModelAliasResponse>, sqlx::Error> {
		let mut conn = pool.acquire().await?;
		Self::load_model_aliases(&mut conn).await
	}

	async fn load_model_aliases(conn: &mut PgConnection) -> Result<Vec<ModelAliasResponse>, sqlx::Error> {
		let rows = sqlx::query_as!(
			ModelAliasRow,
			r#"
			SELECT a.alias, m.id AS model_id, m.model_id AS engine_model_id, COALESCE(c.name, m.display_name) AS "display_name!", p.name AS provider_name,
			       (COALESCE(m.is_enabled, false) AND COALESCE(p.is_enabled, false)) AS "enabled!",
			       EXISTS (SELECT 1 FROM config_file_entries entry WHERE entry.kind = 'gateway_alias' AND entry.key = a.alias) AS "managed_by_config_file!"
			FROM gateway_model_aliases a
			JOIN models m ON m.id = a.model_id
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			ORDER BY LOWER(a.alias)
			"#
		)
		.fetch_all(&mut *conn)
		.await?;
		Ok(rows.into_iter().map(ModelAliasResponse::from).collect())
	}

	/// What `requested` names, compared case-insensitively: an enabled gateway model by its name or an alias, or a
	/// provider model by an alias, in one query, so a request for a plain provider model pays a single lookup.
	///
	/// A gateway model whose targets were all deleted is still found, with no targets, so its name never falls
	/// through to a provider model.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn find_name(pool: &PgPool, requested: &str) -> Result<Option<GatewayName>, sqlx::Error> {
		let rows = sqlx::query_as!(
			NameRow,
			r#"
			SELECT g.id AS "id?", g.name AS "name?", g.retries AS "retries?", g.first_chunk_timeout_ms AS "first_chunk_timeout_ms?",
			       t.model_id AS "model_id?", t.priority AS "priority?", t.weight AS "weight?", t.position AS "position?",
			       NULL::uuid AS "alias_model_id?"
			FROM gateway_models g
			LEFT JOIN gateway_model_targets t ON t.gateway_model_id = g.id
			WHERE g.enabled
			  AND (LOWER(g.name) = LOWER($1) OR g.id = (SELECT a.gateway_model_id FROM gateway_model_aliases a WHERE LOWER(a.alias) = LOWER($1)))
			UNION ALL
			SELECT NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, a.model_id
			FROM gateway_model_aliases a
			WHERE LOWER(a.alias) = LOWER($1) AND a.model_id IS NOT NULL
			ORDER BY 6, 8
			"#,
			requested
		)
		.fetch_all(pool)
		.await?;
		let Some(first) = rows.first() else { return Ok(None) };
		if let Some(model_id) = first.alias_model_id {
			return Ok(Some(GatewayName::ModelAlias(model_id)));
		}
		let (Some(id), Some(name), Some(retries)) = (first.id, first.name.clone(), first.retries) else {
			return Ok(None);
		};
		let first_chunk_timeout_ms = first.first_chunk_timeout_ms;
		let targets = rows
			.into_iter()
			.filter_map(|row| {
				Some(GatewayModelTarget {
					model_id: row.model_id?,
					priority: row.priority?,
					weight: row.weight?,
				})
			})
			.collect();
		Ok(Some(GatewayName::Route(GatewayModelRoute {
			id,
			name,
			retries,
			first_chunk_timeout_ms,
			targets,
		})))
	}

	/// The lowercased names and aliases of every enabled gateway model and every alias of a provider model, which no
	/// provider model is listed under.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn enabled_names(pool: &PgPool) -> Result<HashSet<String>, sqlx::Error> {
		let names = sqlx::query_scalar!(
			r#"
			SELECT LOWER(name) AS "name!" FROM gateway_models WHERE enabled
			UNION
			SELECT LOWER(a.alias) FROM gateway_model_aliases a JOIN gateway_models g ON g.id = a.gateway_model_id WHERE g.enabled
			UNION
			SELECT LOWER(alias) FROM gateway_model_aliases WHERE model_id IS NOT NULL
			"#
		)
		.fetch_all(pool)
		.await?;
		Ok(names.into_iter().collect())
	}

	/// Pairs of `(team_id, gateway_model_name)` for enabled gateway models with a target each team may use.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn names_for_teams(pool: &PgPool, team_ids: &[Uuid]) -> Result<Vec<(Uuid, String)>, sqlx::Error> {
		let rows = sqlx::query!(
			r#"
			SELECT DISTINCT t.id AS team_id, g.name
			FROM teams t
			JOIN gateway_models g ON g.enabled
			JOIN gateway_model_targets gt ON gt.gateway_model_id = g.id
			JOIN models m ON m.id = gt.model_id AND m.is_enabled
			JOIN providers p ON p.id = m.provider_id AND p.is_enabled
			WHERE t.id = ANY($1)
			  AND (t.allow_all_models OR EXISTS (
				SELECT 1 FROM team_model_access a WHERE a.team_id = t.id AND (a.model_id = m.id OR a.provider_id = p.id)
			  ))
			ORDER BY g.name
			"#,
			team_ids
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|row| (row.team_id, row.name)).collect())
	}

	/// Every target of every enabled gateway model, ordered by gateway model name and fallback order.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn enabled_targets(pool: &PgPool) -> Result<Vec<EnabledGatewayTarget>, sqlx::Error> {
		let rows = sqlx::query_as!(
			EnabledGatewayTargetRow,
			r#"
			SELECT g.id AS gateway_id, g.name,
			       ARRAY(SELECT a.alias FROM gateway_model_aliases a WHERE a.gateway_model_id = g.id ORDER BY LOWER(a.alias)) AS "aliases!",
			       p.name AS provider_name, m.model_id AS engine_model_id
			FROM gateway_models g
			JOIN gateway_model_targets t ON t.gateway_model_id = g.id
			JOIN models m ON m.id = t.model_id
			JOIN providers p ON p.id = m.provider_id
			WHERE g.enabled
			ORDER BY LOWER(g.name), g.id, t.priority, t.position
			"#
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(Into::into).collect())
	}

	/// Every enabled gateway model with a target the key's team may use, under its name and each alias, typed like
	/// its first such target, and every alias of a provider model the key's team may use.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn list_for_gateway(pool: &PgPool, context: &GatewayAuthContext) -> Result<Vec<OpenAIModel>, sqlx::Error> {
		let rows = sqlx::query_as!(
			ListedGatewayModelRow,
			r#"
			SELECT DISTINCT ON (g.id) g.name, g.updated_at,
				ARRAY(SELECT a.alias FROM gateway_model_aliases a WHERE a.gateway_model_id = g.id ORDER BY LOWER(a.alias)) AS "aliases!",
				COALESCE(c.capabilities, m.capabilities, '[]'::jsonb) AS "capabilities!: Json<Vec<String>>",
				COALESCE(c.output_modalities, m.output_modalities, '[]'::jsonb) AS "output_modalities!: Json<Vec<String>>"
			FROM gateway_models g
			JOIN gateway_model_targets t ON t.gateway_model_id = g.id
			JOIN models m ON m.id = t.model_id
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			WHERE g.enabled
			  AND m.is_enabled = TRUE
			  AND p.is_enabled = TRUE
			  AND EXISTS (
				SELECT 1
				FROM teams team
				LEFT JOIN team_model_access model_access ON model_access.team_id = team.id AND model_access.model_id = m.id
				LEFT JOIN team_model_access provider_access ON provider_access.team_id = team.id AND provider_access.provider_id = p.id
				WHERE ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = team.id AND tm.user_id = $1))
				  AND team.id = $2
				  AND (team.allow_all_models OR model_access.id IS NOT NULL OR provider_access.id IS NOT NULL)
			  )
			ORDER BY g.id, t.priority, t.position
			"#,
			context.user_id,
			context.team_id
		)
		.fetch_all(pool)
		.await?;
		let mut listed = Vec::with_capacity(rows.len());
		for row in rows {
			let created = Some(u64::try_from(row.updated_at.timestamp()).unwrap_or_default());
			let model_type = model_type(&row.capabilities.0, &row.output_modalities.0);
			for id in std::iter::once(row.name).chain(row.aliases) {
				listed.push(OpenAIModel {
					id,
					object: Some("model".to_string()),
					created,
					owned_by: Some(GATEWAY_MODEL_OWNER.to_string()),
					model_type: Some(model_type.to_string()),
					capabilities: row.capabilities.0.clone(),
					reasoning_budget: None,
				});
			}
		}
		let aliases = sqlx::query_as!(
			ListedModelAliasRow,
			r#"
			SELECT a.alias, m.created_at,
				COALESCE(c.capabilities, m.capabilities, '[]'::jsonb) AS "capabilities!: Json<Vec<String>>",
				COALESCE(c.output_modalities, m.output_modalities, '[]'::jsonb) AS "output_modalities!: Json<Vec<String>>"
			FROM gateway_model_aliases a
			JOIN models m ON m.id = a.model_id
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			WHERE m.is_enabled = TRUE
			  AND p.is_enabled = TRUE
			  AND EXISTS (
				SELECT 1
				FROM teams team
				LEFT JOIN team_model_access model_access ON model_access.team_id = team.id AND model_access.model_id = m.id
				LEFT JOIN team_model_access provider_access ON provider_access.team_id = team.id AND provider_access.provider_id = p.id
				WHERE ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = team.id AND tm.user_id = $1))
				  AND team.id = $2
				  AND (team.allow_all_models OR model_access.id IS NOT NULL OR provider_access.id IS NOT NULL)
			  )
			"#,
			context.user_id,
			context.team_id
		)
		.fetch_all(pool)
		.await?;
		listed.extend(aliases.into_iter().map(|row| OpenAIModel {
			id: row.alias,
			object: Some("model".to_string()),
			created: Some(u64::try_from(row.created_at.timestamp()).unwrap_or_default()),
			owned_by: Some(GATEWAY_MODEL_OWNER.to_string()),
			model_type: Some(model_type(&row.capabilities.0, &row.output_modalities.0).to_string()),
			capabilities: row.capabilities.0,
			reasoning_budget: None,
		}));
		listed.sort_by_key(|model| model.id.to_lowercase());
		Ok(listed)
	}
}
