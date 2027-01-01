use super::rows::ModelTypeRow;
use super::{AdminGatewayModelResponse, GatewayModel, GatewayModelError, SaveGatewayModelTarget};
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::types::model_type;
use sqlx::{PgConnection, Postgres, Transaction};
use std::collections::HashMap;
use uuid::Uuid;

/// A gateway model as the configuration file describes it, without its targets.
#[derive(Debug)]
pub struct ManagedGatewayModel {
	pub name: String,
	pub aliases: Vec<String>,
	pub enabled: bool,
	pub retries: i32,
	pub first_chunk_timeout_ms: Option<i32>,
}

/// What storing the targets of a gateway model did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct StoredTargets {
	pub is_changed: bool,
	/// Models left out, because they are of another type than the first one.
	pub other_types: Vec<Uuid>,
}

/// What storing an alias of a provider model did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StoredAlias {
	Unchanged,
	Changed,
	/// Nothing, since a gateway model has the name.
	NameTaken,
}

impl GatewayModel {
	/// Every gateway model, with saves of others waiting until the transaction ends.
	///
	/// # Errors
	/// Returns a database error when the lock or a query fails.
	pub async fn lock_all(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<AdminGatewayModelResponse>, sqlx::Error> {
		sqlx::query("LOCK TABLE gateway_models IN SHARE ROW EXCLUSIVE MODE").execute(&mut **tx).await?;
		Self::load_all(tx).await
	}

	/// Every gateway model with its targets.
	///
	/// # Errors
	/// Returns a database error when a query fails.
	pub async fn load_all(connection: &mut PgConnection) -> Result<Vec<AdminGatewayModelResponse>, sqlx::Error> {
		Self::load(connection, None).await
	}

	/// Gives up the names of gateway models that get another one, so they can swap them.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn free_names(tx: &mut Transaction<'_, Postgres>, ids: &[Uuid]) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE gateway_models SET name = id::text WHERE id = ANY($1)").bind(ids).execute(&mut **tx).await?;
		Ok(())
	}

	/// Stores a gateway model as the configuration file describes it and returns its ID; without `id` it is created. Its
	/// aliases are taken from whatever had them.
	///
	/// # Errors
	/// Returns `NameTaken` when another gateway model has the name or an alias as its name, and database errors.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: Option<&Uuid>, model: &ManagedGatewayModel) -> Result<Uuid, GatewayModelError> {
		let names: Vec<String> = std::iter::once(&model.name).chain(&model.aliases).map(|name| name.to_lowercase()).collect();
		let is_taken: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM gateway_models WHERE LOWER(name) = ANY($1) AND id IS DISTINCT FROM $2)")
			.bind(&names)
			.bind(id)
			.fetch_one(&mut **tx)
			.await?;
		if is_taken {
			return Err(GatewayModelError::NameTaken);
		}
		let id: Uuid = sqlx::query_scalar(
			r#"
			INSERT INTO gateway_models (id, name, enabled, retries, first_chunk_timeout_ms)
			VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5)
			ON CONFLICT (id) DO UPDATE
			SET name = EXCLUDED.name, enabled = EXCLUDED.enabled, retries = EXCLUDED.retries,
				first_chunk_timeout_ms = EXCLUDED.first_chunk_timeout_ms, updated_at = NOW()
			RETURNING id
			"#,
		)
		.bind(id)
		.bind(&model.name)
		.bind(model.enabled)
		.bind(model.retries)
		.bind(model.first_chunk_timeout_ms)
		.fetch_one(&mut **tx)
		.await?;
		sqlx::query("DELETE FROM gateway_model_aliases WHERE gateway_model_id = $1 OR LOWER(alias) = ANY($2)")
			.bind(id)
			.bind(&names)
			.execute(&mut **tx)
			.await?;
		sqlx::query("INSERT INTO gateway_model_aliases (alias, gateway_model_id) SELECT UNNEST($2::text[]), $1")
			.bind(id)
			.bind(&model.aliases)
			.execute(&mut **tx)
			.await?;
		Ok(id)
	}

	/// Turns the gateway model off.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn disable(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE gateway_models SET enabled = false, updated_at = NOW() WHERE id = $1 AND enabled")
			.bind(id)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	/// Makes these the targets of the gateway model, as far as they are of the same type as the first one.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_targets(tx: &mut Transaction<'_, Postgres>, id: &Uuid, targets: &[SaveGatewayModelTarget]) -> Result<StoredTargets, sqlx::Error> {
		let model_ids: Vec<Uuid> = targets.iter().map(|target| target.model_id).collect();
		let types = Self::model_types(tx, &model_ids).await?;
		let first = model_ids.first().and_then(|id| types.get(id));
		let (usable, others): (Vec<SaveGatewayModelTarget>, Vec<SaveGatewayModelTarget>) = targets.iter().partition(|target| types.get(&target.model_id) == first);
		let stored: Vec<(Uuid, i32, i32)> = sqlx::query_as("SELECT model_id, priority, weight FROM gateway_model_targets WHERE gateway_model_id = $1 ORDER BY position")
			.bind(id)
			.fetch_all(&mut **tx)
			.await?;
		let is_changed = !stored.into_iter().eq(usable.iter().map(|target| (target.model_id, target.priority, target.weight)));
		if is_changed {
			Self::store_targets(tx, id, &usable).await?;
		}
		Ok(StoredTargets {
			is_changed,
			other_types: others.iter().map(|target| target.model_id).collect(),
		})
	}

	async fn model_types(tx: &mut Transaction<'_, Postgres>, model_ids: &[Uuid]) -> Result<HashMap<Uuid, String>, sqlx::Error> {
		let rows: Vec<ModelTypeRow> = sqlx::query_as(
			r#"
			SELECT m.id, COALESCE(c.capabilities, m.capabilities, '[]'::jsonb) AS capabilities,
			       COALESCE(c.output_modalities, m.output_modalities, '[]'::jsonb) AS output_modalities
			FROM models m
			LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
			WHERE m.id = ANY($1)
			"#,
		)
		.bind(model_ids)
		.fetch_all(&mut **tx)
		.await?;
		let types = rows.into_iter().map(|row| (row.id, model_type(&row.capabilities.0, &row.output_modalities.0).to_owned()));
		Ok(types.collect())
	}

	/// Points an alias directly to a provider model, taking it from whatever had it.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_alias(tx: &mut Transaction<'_, Postgres>, alias: &str, model_id: &Uuid) -> Result<StoredAlias, sqlx::Error> {
		let (is_stored, is_taken): (bool, bool) = sqlx::query_as(
			r#"
			SELECT EXISTS (SELECT 1 FROM gateway_model_aliases WHERE alias = $1 AND model_id = $2),
			       EXISTS (SELECT 1 FROM gateway_models WHERE LOWER(name) = LOWER($1))
			"#,
		)
		.bind(alias)
		.bind(model_id)
		.fetch_one(&mut **tx)
		.await?;
		if is_taken {
			return Ok(StoredAlias::NameTaken);
		}
		if is_stored {
			return Ok(StoredAlias::Unchanged);
		}
		sqlx::query("DELETE FROM gateway_model_aliases WHERE LOWER(alias) = LOWER($1)")
			.bind(alias)
			.execute(&mut **tx)
			.await?;
		sqlx::query("INSERT INTO gateway_model_aliases (alias, model_id) VALUES ($1, $2)")
			.bind(alias)
			.bind(model_id)
			.execute(&mut **tx)
			.await?;
		Ok(StoredAlias::Changed)
	}

	/// Refuses a change while the configuration file sets one of the gateway models.
	pub(super) async fn check_not_in_file(tx: &mut Transaction<'_, Postgres>, ids: &[Uuid]) -> Result<(), GatewayModelError> {
		if ConfigFileEntries::manages(&mut **tx, EntityKind::GatewayModel, ids).await? {
			return Err(GatewayModelError::ManagedByConfigFile);
		}
		Ok(())
	}

	/// Refuses to move an alias that the configuration file sets.
	pub(super) async fn check_alias_not_in_file(tx: &mut Transaction<'_, Postgres>, alias: &str) -> Result<(), GatewayModelError> {
		let aliases = ConfigFileEntries::keys(&mut **tx, EntityKind::GatewayAlias).await?;
		if aliases.iter().any(|key| key.to_lowercase() == alias.to_lowercase()) {
			return Err(GatewayModelError::ManagedByConfigFile);
		}
		Ok(())
	}
}
