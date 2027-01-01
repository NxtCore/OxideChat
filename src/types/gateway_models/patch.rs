use super::{
	AUDIT_TARGET, AdminGatewayModelResponse, EVENT_ALIAS_MOVED, EVENT_DELETED, EVENT_UPDATED, GatewayAliasesResponse, GatewayModel, GatewayModelError,
	MAX_GATEWAY_MODEL_ALIASES, SaveGatewayModelRequest, SaveGatewayModelTarget, SetGatewayModelAliasRequest, valid_gateway_model_name,
};
use crate::logging::AuditLog;
use crate::types::{AuditEntry, model_type};
use serde_json::json;
use sqlx::types::Json;
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::HashSet;
use uuid::Uuid;

impl GatewayModel {
	/// Replaces a gateway model's settings, aliases and targets and audits the change in one transaction.
	///
	/// # Errors
	///
	/// `NotFound`, `ManagedByConfigFile`, a validation [`GatewayModelError`] or the database error; nothing is changed then.
	pub async fn update(pool: &PgPool, actor_id: &Uuid, id: &Uuid, request: SaveGatewayModelRequest) -> Result<AdminGatewayModelResponse, GatewayModelError> {
		let request = request.normalized()?;
		let mut tx = Self::begin_save(pool, Some(id), &request).await?;
		let before = Self::load(&mut tx, Some(id)).await?.pop().ok_or(GatewayModelError::NotFound)?;
		if before.managed_by_config_file {
			return Err(GatewayModelError::ManagedByConfigFile);
		}
		sqlx::query!(
			"UPDATE gateway_models SET name = $2, enabled = $3, retries = $4, first_chunk_timeout_ms = $5, updated_at = NOW() WHERE id = $1",
			id,
			request.name,
			request.enabled,
			request.retries,
			request.first_chunk_timeout_ms
		)
		.execute(&mut *tx)
		.await?;
		Self::store_children(&mut tx, id, &request).await?;
		Self::audit(&mut tx, EVENT_UPDATED, actor_id, id, json!({ "before": before, "after": saved(&request) })).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_models();
		Self::find(pool, id).await
	}

	/// Turns a gateway model on or off and audits it in one transaction, leaving its names, targets and settings as
	/// they are, so a stale copy of them is never written back.
	///
	/// # Errors
	///
	/// `NotFound`, `ManagedByConfigFile`, `TargetCount` (when enabling one with no targets) or the database error.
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
		Self::check_not_in_file(&mut tx, &[*id]).await?;
		if enabled && !has_targets {
			return Err(GatewayModelError::TargetCount);
		}
		Self::audit(&mut tx, EVENT_UPDATED, actor_id, id, json!({ "enabled": enabled })).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_models();
		Self::find(pool, id).await
	}

	/// Deletes a gateway model and audits it in one transaction; request logs keep their rows without it.
	///
	/// # Errors
	///
	/// `NotFound`, `ManagedByConfigFile` or the database error.
	pub async fn delete(pool: &PgPool, actor_id: &Uuid, id: &Uuid) -> Result<(), GatewayModelError> {
		let mut tx = pool.begin().await?;
		let name = sqlx::query_scalar!("DELETE FROM gateway_models WHERE id = $1 RETURNING name", id)
			.fetch_optional(&mut *tx)
			.await?
			.ok_or(GatewayModelError::NotFound)?;
		Self::check_not_in_file(&mut tx, &[*id]).await?;
		Self::audit(&mut tx, EVENT_DELETED, actor_id, id, json!({ "name": name })).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_models();
		Ok(())
	}

	/// Moves an alias to a gateway model or a provider model, adds it or removes it, and audits it in one
	/// transaction, so the alias never resolves to nothing in between. Returns every alias from one snapshot.
	///
	/// # Errors
	///
	/// `InvalidAlias` (also for both targets at once), `NameTaken` (a gateway model is named so), `AliasLimit`,
	/// `NotFound` (no such gateway model, or removing an alias nobody has), `ModelNotFound`, `ManagedByConfigFile` or the
	/// database error; nothing is changed then.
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
		let touched: Vec<Uuid> = from_gateway.into_iter().chain(to).collect();
		Self::check_not_in_file(&mut tx, &touched).await?;
		Self::check_alias_not_in_file(&mut tx, alias).await?;
		Self::insert_alias(&mut tx, alias, to, to_model).await?;
		let target = to.or(to_model).or(from_gateway).or(from_model).ok_or(GatewayModelError::NotFound)?;
		sqlx::query!("UPDATE gateway_models SET updated_at = NOW() WHERE id = ANY($1)", &touched)
			.execute(&mut *tx)
			.await?;
		let moved = json!({ "alias": alias, "from": from_gateway, "to": to, "from_model": from_model, "to_model": to_model });
		Self::audit(&mut tx, EVENT_ALIAS_MOVED, actor_id, &target, moved).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_models();
		Ok(Self::aliases_snapshot(pool).await?)
	}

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
	pub(super) async fn begin_save<'a>(pool: &'a PgPool, id: Option<&Uuid>, request: &SaveGatewayModelRequest) -> Result<Transaction<'a, Postgres>, GatewayModelError> {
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
	pub(super) async fn store_children(tx: &mut Transaction<'_, Postgres>, id: &Uuid, request: &SaveGatewayModelRequest) -> Result<(), sqlx::Error> {
		sqlx::query!("DELETE FROM gateway_model_aliases WHERE gateway_model_id = $1", id)
			.execute(&mut **tx)
			.await?;
		sqlx::query!(
			"INSERT INTO gateway_model_aliases (alias, gateway_model_id) SELECT unnest($2::text[]), $1",
			id,
			&request.aliases
		)
		.execute(&mut **tx)
		.await?;
		Self::store_targets(tx, id, &request.targets).await
	}

	/// Replaces the gateway model's targets with these, in fallback order.
	pub(super) async fn store_targets(tx: &mut Transaction<'_, Postgres>, id: &Uuid, targets: &[SaveGatewayModelTarget]) -> Result<(), sqlx::Error> {
		sqlx::query!("DELETE FROM gateway_model_targets WHERE gateway_model_id = $1", id)
			.execute(&mut **tx)
			.await?;
		let model_ids: Vec<Uuid> = targets.iter().map(|target| target.model_id).collect();
		let priorities: Vec<i32> = targets.iter().map(|target| target.priority).collect();
		let weights: Vec<i32> = targets.iter().map(|target| target.weight).collect();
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
		Ok(())
	}

	pub(super) async fn audit(tx: &mut Transaction<'_, Postgres>, event: &str, actor_id: &Uuid, id: &Uuid, metadata: serde_json::Value) -> Result<(), sqlx::Error> {
		let entry = AuditEntry {
			event,
			actor_id,
			target_type: AUDIT_TARGET,
			target_id: id,
			metadata,
		};
		AuditLog::write(tx, entry).await
	}
}

pub(super) fn saved(request: &SaveGatewayModelRequest) -> serde_json::Value {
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
