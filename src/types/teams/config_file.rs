use super::repository::sorted_unique;
use super::{Team, TeamError};
use crate::types::TeamProviderRouting;
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use sqlx::types::Json;
use sqlx::{PgExecutor, Postgres, Transaction};
use uuid::Uuid;

/// A team as the configuration file describes it, without the models it may use.
#[derive(Debug)]
pub struct ManagedTeam {
	pub name: String,
	pub description: Option<String>,
	pub all_models: bool,
	pub provider_routing: TeamProviderRouting,
}

impl Team {
	/// Every team, locked until the transaction ends.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_all(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Self>("SELECT * FROM teams ORDER BY created_at, id FOR UPDATE").fetch_all(&mut **tx).await
	}

	/// The team with this name, in upper or lower case.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn id_by_name(executor: impl PgExecutor<'_>, name: &str) -> Result<Option<Uuid>, sqlx::Error> {
		sqlx::query_scalar("SELECT id FROM teams WHERE lower(name) = lower($1) ORDER BY created_at LIMIT 1")
			.bind(name)
			.fetch_optional(executor)
			.await
	}

	/// Stores a team as the configuration file describes it, but with `name`, and returns its ID; without `id` it is created.
	///
	/// # Errors
	/// Returns a database error when the write fails, such as a unique violation when another team has the name.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: Option<&Uuid>, name: &str, team: &ManagedTeam) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar(
			r#"
			INSERT INTO teams (id, name, description, allow_all_models, provider_selector_enabled, allowed_upstream_providers)
			VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6)
			ON CONFLICT (id) DO UPDATE
			SET name = EXCLUDED.name, description = EXCLUDED.description, allow_all_models = EXCLUDED.allow_all_models,
				provider_selector_enabled = EXCLUDED.provider_selector_enabled,
				allowed_upstream_providers = EXCLUDED.allowed_upstream_providers, updated_at = NOW()
			RETURNING id
			"#,
		)
		.bind(id)
		.bind(name)
		.bind(&team.description)
		.bind(team.all_models)
		.bind(team.provider_routing.selector_enabled)
		.bind(Json(&team.provider_routing.allowed_providers))
		.fetch_one(&mut **tx)
		.await
	}

	/// Makes these the only providers and models granted to the team, and returns whether something changed.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_access(
		tx: &mut Transaction<'_, Postgres>,
		id: &Uuid,
		provider_ids: &[Uuid],
		model_ids: &[Uuid],
		default_model_id: Option<Uuid>,
	) -> Result<bool, sqlx::Error> {
		let team = sqlx::query_as::<_, Self>("SELECT * FROM teams WHERE id = $1 FOR UPDATE").bind(id).fetch_one(&mut **tx).await?;
		let (stored_providers, stored_models) = Self::stored_model_access(tx, id).await?;
		let same_access = stored_providers == sorted_unique(provider_ids) && stored_models == sorted_unique(model_ids);
		if !same_access {
			team.replace_model_access(tx, provider_ids, model_ids).await?;
		}
		let same_default = team.default_model_id == default_model_id;
		if !same_default {
			sqlx::query("UPDATE teams SET default_model_id = $2, updated_at = NOW() WHERE id = $1")
				.bind(id)
				.bind(default_model_id)
				.execute(&mut **tx)
				.await?;
		}
		Ok(!(same_access && same_default))
	}

	/// Whether everything the configuration file can set in the team itself is the same in both.
	#[must_use]
	pub(super) fn same_settings(&self, other: &Self) -> bool {
		self.name == other.name
			&& self.description == other.description
			&& self.allow_all_models == other.allow_all_models
			&& self.default_model_id == other.default_model_id
			&& self.provider_routing() == other.provider_routing()
	}

	/// Refuses a change while the configuration file sets the team.
	pub(super) async fn check_not_in_file(&self, tx: &mut Transaction<'_, Postgres>) -> Result<(), TeamError> {
		if ConfigFileEntries::manages(&mut **tx, EntityKind::Team, &[self.id]).await? {
			return Err(TeamError::ManagedByConfigFile);
		}
		Ok(())
	}
}
