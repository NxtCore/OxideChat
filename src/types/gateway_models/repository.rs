use super::rows::{AliasRow, GatewayModelRow, ModelAliasRow, NameRow, TargetRow};
use super::{
	AUDIT_TARGET, AdminGatewayModelResponse, EVENT_ALIAS_MOVED, EVENT_CREATED, EVENT_DELETED, EVENT_UPDATED, GatewayModel, GatewayModelError, GatewayModelRoute,
	GatewayModelTarget, MAX_GATEWAY_MODEL_ALIASES, SaveGatewayModelRequest, SetGatewayModelAliasRequest, valid_gateway_model_name,
	GatewayAliasesResponse, GatewayName, ModelAliasResponse,
};
use crate::logging::AuditLog;
use crate::types::{AuditEntry, model_type};
use serde_json::json;
use sqlx::types::Json;
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use std::collections::HashSet;
use uuid::Uuid;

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

	async fn load(conn: &mut PgConnection, id: Option<&Uuid>) -> Result<Vec<AdminGatewayModelResponse>, sqlx::Error> {
		let models = sqlx::query_as!(
			GatewayModelRow,
			"SELECT id, name, enabled, retries, first_chunk_timeout_ms, created_at, updated_at FROM gateway_models WHERE ($1::uuid IS NULL OR id = $1) ORDER BY LOWER(name)",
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
		let mut targets = targets;
		let mut responses = Vec::with_capacity(models.len());
		for model in models {
			let own_aliases: Vec<String> = aliases
				.iter()
				.filter(|alias| alias.gateway_model_id == model.id)
				.map(|alias| alias.alias.clone())
				.collect();
			let shadows = std::iter::once(&model.name)
				.chain(&own_aliases)
				.filter(|name| shadowed.contains(&name.to_lowercase()))
				.cloned()
				.collect();
			let (own_targets, rest): (Vec<TargetRow>, Vec<TargetRow>) = targets.into_iter().partition(|target| target.gateway_model_id == model.id);
			targets = rest;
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
		Self::find(pool, &id).await
	}

	/// Replaces a gateway model's settings, aliases and targets and audits the change in one transaction.
	///
	/// # Errors
	///
	/// `NotFound`, a validation [`GatewayModelError`] or the database error; nothing is changed then.
	pub async fn update(pool: &PgPool, actor_id: &Uuid, id: &Uuid, request: SaveGatewayModelRequest) -> Result<AdminGatewayModelResponse, GatewayModelError> {
		let request = request.normalized()?;
		let mut tx = Self::begin_save(pool, Some(id), &request).await?;
		let before = Self::load(&mut tx, Some(id)).await?.pop().ok_or(GatewayModelError::NotFound)?;
		let updated = sqlx::query!(
			"UPDATE gateway_models SET name = $2, enabled = $3, retries = $4, first_chunk_timeout_ms = $5, updated_at = NOW() WHERE id = $1",
			id,
			request.name,
			request.enabled,
			request.retries,
			request.first_chunk_timeout_ms
		)
		.execute(&mut *tx)
		.await?;
		if updated.rows_affected() == 0 {
			return Err(GatewayModelError::NotFound);
		}
		Self::store_children(&mut tx, id, &request).await?;
		Self::audit(&mut tx, EVENT_UPDATED, actor_id, id, json!({ "before": before, "after": saved(&request) })).await?;
		tx.commit().await?;
		Self::find(pool, id).await
	}

	/// Turns a gateway model on or off and audits it in one transaction, leaving its names, targets and settings as
	/// they are, so a stale copy of them is never written back.
	///
	/// # Errors
	///
	/// `NotFound` or the database error.
	pub async fn set_enabled(pool: &PgPool, actor_id: &Uuid, id: &Uuid, enabled: bool) -> Result<AdminGatewayModelResponse, GatewayModelError> {
		let mut tx = pool.begin().await?;
		let has_targets = sqlx::query_scalar!(
			r#"UPDATE gateway_models SET enabled = $2, updated_at = NOW() WHERE id = $1
			   RETURNING EXISTS (SELECT 1 FROM gateway_model_targets WHERE gateway_model_id = $1) AS "has_targets!""#,
			id,
			enabled
		)
		.fetch_optional(&mut *tx)
		.await?
		.ok_or(GatewayModelError::NotFound)?;
		if enabled && !has_targets {
			return Err(GatewayModelError::TargetCount);
		}
		Self::audit(&mut tx, EVENT_UPDATED, actor_id, id, json!({ "enabled": enabled })).await?;
		tx.commit().await?;
		Self::find(pool, id).await
	}

	/// Deletes a gateway model and audits it in one transaction; request logs keep their rows without it.
	///
	/// # Errors
	///
	/// `NotFound` or the database error.
	pub async fn delete(pool: &PgPool, actor_id: &Uuid, id: &Uuid) -> Result<(), GatewayModelError> {
		let mut tx = pool.begin().await?;
		let name = sqlx::query_scalar!("DELETE FROM gateway_models WHERE id = $1 RETURNING name", id)
			.fetch_optional(&mut *tx)
			.await?
			.ok_or(GatewayModelError::NotFound)?;
		Self::audit(&mut tx, EVENT_DELETED, actor_id, id, json!({ "name": name })).await?;
		tx.commit().await?;
		Ok(())
	}

	/// Every alias that names a provider model directly, by alias.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn model_aliases(pool: &PgPool) -> Result<Vec<ModelAliasResponse>, sqlx::Error> {
		let rows = sqlx::query_as!(
			ModelAliasRow,
			r#"
			SELECT a.alias, m.id AS model_id, m.model_id AS engine_model_id, COALESCE(c.name, m.display_name) AS "display_name!", p.name AS provider_name,
			       (COALESCE(m.is_enabled, false) AND COALESCE(p.is_enabled, false)) AS "enabled!"
			FROM gateway_model_aliases a
			JOIN models m ON m.id = a.model_id
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			ORDER BY LOWER(a.alias)
			"#
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(ModelAliasResponse::from).collect())
	}

	/// Moves an alias to a gateway model or a provider model, adds it or removes it, and audits it in one
	/// transaction, so the alias never resolves to nothing in between. Returns every alias.
	///
	/// # Errors
	///
	/// `InvalidAlias` (also for both targets at once), `NameTaken` (a gateway model is named so), `AliasLimit`,
	/// `NotFound` (no such gateway model, or removing an alias nobody has), `ModelNotFound` or the database error;
	/// nothing is changed then.
	pub async fn set_alias(pool: &PgPool, actor_id: &Uuid, request: SetGatewayModelAliasRequest) -> Result<GatewayAliasesResponse, GatewayModelError> {
		let alias = request.alias.trim();
		if !valid_gateway_model_name(alias) || (request.gateway_model_id.is_some() && request.model_id.is_some()) {
			return Err(GatewayModelError::InvalidAlias);
		}
		let mut tx = pool.begin().await?;
		sqlx::query!("LOCK TABLE gateway_models IN SHARE ROW EXCLUSIVE MODE").execute(&mut *tx).await?;
		let from = sqlx::query!("DELETE FROM gateway_model_aliases WHERE LOWER(alias) = LOWER($1) RETURNING gateway_model_id, model_id", alias)
			.fetch_optional(&mut *tx)
			.await?;
		let (from_gateway, from_model) = from.map_or((None, None), |row| (row.gateway_model_id, row.model_id));
		let (to, to_model) = (request.gateway_model_id, request.model_id);
		Self::insert_alias(&mut tx, alias, to, to_model).await?;
		let target = to.or(to_model).or(from_gateway).or(from_model).ok_or(GatewayModelError::NotFound)?;
		let touched: Vec<Uuid> = from_gateway.into_iter().chain(to).collect();
		sqlx::query!("UPDATE gateway_models SET updated_at = NOW() WHERE id = ANY($1)", &touched)
			.execute(&mut *tx)
			.await?;
		let moved = json!({ "alias": alias, "from": from_gateway, "to": to, "from_model": from_model, "to_model": to_model });
		Self::audit(&mut tx, EVENT_ALIAS_MOVED, actor_id, &target, moved).await?;
		tx.commit().await?;
		Ok(GatewayAliasesResponse {
			gateway_models: Self::list(pool).await?,
			model_aliases: Self::model_aliases(pool).await?,
		})
	}

	/// Puts `alias` on the gateway model `to` or the provider model `to_model` once its target is checked; neither stores nothing.
	async fn insert_alias(tx: &mut Transaction<'_, Postgres>, alias: &str, to: Option<Uuid>, to_model: Option<Uuid>) -> Result<(), GatewayModelError> {
		match (to, to_model) {
			(Some(id), _) => Self::check_alias_target(tx, &id, alias).await?,
			(None, Some(id)) => Self::check_model_alias_target(tx, &id, alias).await?,
			(None, None) => return Ok(()),
		}
		sqlx::query!("INSERT INTO gateway_model_aliases (alias, gateway_model_id, model_id) VALUES ($1, $2, $3)", alias, to, to_model)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	/// Whether the gateway model `id` exists, is not itself named `alias` by another model and has room for one more alias.
	async fn check_alias_target(tx: &mut Transaction<'_, Postgres>, id: &Uuid, alias: &str) -> Result<(), GatewayModelError> {
		let row = sqlx::query!(
			r#"
			SELECT (SELECT COUNT(*) FROM gateway_model_aliases WHERE gateway_model_id = $1) AS "aliases!",
			       EXISTS (SELECT 1 FROM gateway_models WHERE LOWER(name) = LOWER($2)) AS "named!"
			FROM gateway_models WHERE id = $1
			"#,
			id,
			alias
		)
		.fetch_optional(&mut **tx)
		.await?
		.ok_or(GatewayModelError::NotFound)?;
		if row.named {
			return Err(GatewayModelError::NameTaken);
		}
		if usize::try_from(row.aliases).unwrap_or(usize::MAX) >= MAX_GATEWAY_MODEL_ALIASES {
			return Err(GatewayModelError::AliasLimit);
		}
		Ok(())
	}

	/// Whether the provider model `id` exists and no gateway model is named `alias`.
	async fn check_model_alias_target(tx: &mut Transaction<'_, Postgres>, id: &Uuid, alias: &str) -> Result<(), GatewayModelError> {
		let row = sqlx::query!(
			r#"
			SELECT EXISTS (SELECT 1 FROM models WHERE id = $1) AS "exists!",
			       EXISTS (SELECT 1 FROM gateway_models WHERE LOWER(name) = LOWER($2)) AS "named!"
			"#,
			id,
			alias
		)
		.fetch_one(&mut **tx)
		.await?;
		if !row.exists {
			return Err(GatewayModelError::ModelNotFound);
		}
		if row.named {
			return Err(GatewayModelError::NameTaken);
		}
		Ok(())
	}

	/// Opens the save transaction with every gateway model save serialized, then checks that no other gateway model
	/// uses one of the names and that the targets exist and serve one model type.
	async fn begin_save<'a>(pool: &'a PgPool, id: Option<&Uuid>, request: &SaveGatewayModelRequest) -> Result<Transaction<'a, Postgres>, GatewayModelError> {
		let mut tx = pool.begin().await?;
		sqlx::query!("LOCK TABLE gateway_models IN SHARE ROW EXCLUSIVE MODE").execute(&mut *tx).await?;
		let names: Vec<String> = request.lowercase_names().collect();
		let taken = sqlx::query_scalar!(
			r#"
			SELECT EXISTS (
				SELECT 1 FROM gateway_models WHERE LOWER(name) = ANY($1) AND id IS DISTINCT FROM $2
				UNION ALL
				SELECT 1 FROM gateway_model_aliases WHERE LOWER(alias) = ANY($1) AND (gateway_model_id IS DISTINCT FROM $2 OR model_id IS NOT NULL)
			) AS "taken!"
			"#,
			&names,
			id
		)
		.fetch_one(&mut *tx)
		.await?;
		if taken {
			return Err(GatewayModelError::NameTaken);
		}
		let model_ids: Vec<Uuid> = request.targets.iter().map(|target| target.model_id).collect();
		let kinds = sqlx::query!(
			r#"
			SELECT COALESCE(c.capabilities, m.capabilities, '[]'::jsonb) AS "capabilities!: Json<Vec<String>>",
			       COALESCE(c.output_modalities, m.output_modalities, '[]'::jsonb) AS "output_modalities!: Json<Vec<String>>"
			FROM models m
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			WHERE m.id = ANY($1)
			"#,
			&model_ids
		)
		.fetch_all(&mut *tx)
		.await?;
		if kinds.len() != model_ids.len() {
			return Err(GatewayModelError::ModelNotFound);
		}
		let types: HashSet<&str> = kinds.iter().map(|kind| model_type(&kind.capabilities.0, &kind.output_modalities.0)).collect();
		if types.len() > 1 {
			return Err(GatewayModelError::MixedTypes);
		}
		Ok(tx)
	}

	/// Replaces the gateway model's targets and aliases with the request's.
	async fn store_children(tx: &mut Transaction<'_, Postgres>, id: &Uuid, request: &SaveGatewayModelRequest) -> Result<(), sqlx::Error> {
		sqlx::query!("DELETE FROM gateway_model_targets WHERE gateway_model_id = $1", id)
			.execute(&mut **tx)
			.await?;
		sqlx::query!("DELETE FROM gateway_model_aliases WHERE gateway_model_id = $1", id)
			.execute(&mut **tx)
			.await?;
		let model_ids: Vec<Uuid> = request.targets.iter().map(|target| target.model_id).collect();
		let priorities: Vec<i32> = request.targets.iter().map(|target| target.priority).collect();
		let weights: Vec<i32> = request.targets.iter().map(|target| target.weight).collect();
		sqlx::query!(
			r#"
			INSERT INTO gateway_model_targets (gateway_model_id, model_id, position, priority, weight)
			SELECT $1, t.model_id, (t.position - 1)::int, t.priority, t.weight
			FROM unnest($2::uuid[], $3::int[], $4::int[]) WITH ORDINALITY AS t(model_id, priority, weight, position)
			"#,
			id,
			&model_ids,
			&priorities,
			&weights
		)
		.execute(&mut **tx)
		.await?;
		sqlx::query!(
			"INSERT INTO gateway_model_aliases (alias, gateway_model_id) SELECT unnest($2::text[]), $1",
			id,
			&request.aliases
		)
		.execute(&mut **tx)
		.await?;
		Ok(())
	}

	async fn audit(tx: &mut Transaction<'_, Postgres>, event: &str, actor_id: &Uuid, id: &Uuid, metadata: serde_json::Value) -> Result<(), sqlx::Error> {
		let entry = AuditEntry {
			event,
			actor_id,
			target_type: AUDIT_TARGET,
			target_id: id,
			metadata,
		};
		AuditLog::write(tx, entry).await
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
}

fn saved(request: &SaveGatewayModelRequest) -> serde_json::Value {
	let targets: Vec<_> = request
		.targets
		.iter()
		.map(|t| json!({ "model_id": t.model_id, "priority": t.priority, "weight": t.weight }))
		.collect();
	json!({
		"name": request.name,
		"enabled": request.enabled,
		"retries": request.retries,
		"first_chunk_timeout_ms": request.first_chunk_timeout_ms,
		"aliases": request.aliases,
		"targets": targets,
	})
}
