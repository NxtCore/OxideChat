use super::repository::AssignmentTargetScope;
use super::{Budget, BudgetChangeError};
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use rust_decimal::Decimal;
use sqlx::{PgExecutor, Postgres, Transaction};
use std::collections::HashSet;
use uuid::Uuid;

/// A budget as the configuration file describes it, without its teams.
#[derive(Debug)]
pub struct ManagedBudget {
	pub name: String,
	pub description: Option<String>,
	pub amount: Decimal,
	pub kind: String,
	pub interval: String,
	pub reset_strategy: String,
	pub on_exceed: String,
	pub is_enabled: bool,
}

impl Budget {
	/// Every budget of the settings pages, locked until the transaction ends. Budgets of API keys are left out.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_all(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query(
			"SELECT 1 FROM budgets WHERE NOT EXISTS (SELECT 1 FROM budget_assignments ba WHERE ba.budget_id = budgets.id AND ba.api_key_id IS NOT NULL) FOR UPDATE",
		)
		.execute(&mut **tx)
		.await?;
		Self::list_shared(&mut **tx).await
	}

	/// Every budget of the settings pages. Budgets of API keys are left out.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn list_shared(executor: impl PgExecutor<'_>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Self>(
			r#"
			SELECT id, name, description, amount, kind::text AS kind, interval::text AS interval,
			       reset_strategy::text AS reset_strategy, on_exceed::text AS on_exceed, is_enabled, created_at, updated_at
			FROM budgets
			WHERE NOT EXISTS (SELECT 1 FROM budget_assignments ba WHERE ba.budget_id = budgets.id AND ba.api_key_id IS NOT NULL)
			ORDER BY created_at, id
			"#,
		)
		.fetch_all(executor)
		.await
	}

	/// Stores a budget as the configuration file describes it and returns its ID; without `id` it is created.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: Option<&Uuid>, budget: &ManagedBudget) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar(
			r#"
			INSERT INTO budgets (id, name, description, amount, kind, interval, reset_strategy, on_exceed, is_enabled)
			VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5::budget_kind, $6::budget_interval, $7::budget_reset_strategy, $8::budget_on_exceed, $9)
			ON CONFLICT (id) DO UPDATE
			SET name = EXCLUDED.name, description = EXCLUDED.description, amount = EXCLUDED.amount, kind = EXCLUDED.kind,
				interval = EXCLUDED.interval, reset_strategy = EXCLUDED.reset_strategy, on_exceed = EXCLUDED.on_exceed,
				is_enabled = EXCLUDED.is_enabled, updated_at = NOW()
			RETURNING id
			"#,
		)
		.bind(id)
		.bind(&budget.name)
		.bind(&budget.description)
		.bind(budget.amount)
		.bind(&budget.kind)
		.bind(&budget.interval)
		.bind(&budget.reset_strategy)
		.bind(&budget.on_exceed)
		.bind(budget.is_enabled)
		.fetch_one(&mut **tx)
		.await
	}

	/// Turns the budget off.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn disable(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE budgets SET is_enabled = false, updated_at = NOW() WHERE id = $1").bind(id).execute(&mut **tx).await?;
		Ok(())
	}

	/// Makes these the only teams of the budget and returns whether something changed. Its users stay. A team that gains
	/// the budget loses its other budget of the same kind, as in the settings pages.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_teams(tx: &mut Transaction<'_, Postgres>, id: &Uuid, team_ids: &[Uuid]) -> Result<bool, sqlx::Error> {
		let kind: String = sqlx::query_scalar("SELECT kind::text FROM budgets WHERE id = $1 FOR UPDATE").bind(id).fetch_one(&mut **tx).await?;
		let removed = sqlx::query(
			r#"
			DELETE FROM budget_assignments ba
			USING budgets b
			WHERE b.id = ba.budget_id AND ba.team_id IS NOT NULL
			  AND ((b.id = $1 AND ba.team_id <> ALL($2)) OR (b.id <> $1 AND ba.team_id = ANY($2) AND b.kind::text = $3))
			"#,
		)
		.bind(id)
		.bind(team_ids)
		.bind(&kind)
		.execute(&mut **tx)
		.await?
		.rows_affected();
		let current: HashSet<Uuid> = sqlx::query_scalar::<_, Uuid>("SELECT team_id FROM budget_assignments WHERE budget_id = $1 AND team_id IS NOT NULL")
			.bind(id)
			.fetch_all(&mut **tx)
			.await?
			.into_iter()
			.collect();
		let mut is_changed = removed > 0;
		for team_id in team_ids.iter().filter(|team_id| !current.contains(team_id)) {
			Self::assign_target_in(tx, *id, &kind, AssignmentTargetScope::Team(team_id)).await?;
			is_changed = true;
		}
		Ok(is_changed)
	}

	/// Refuses a change while the configuration file sets the budget.
	pub(super) async fn check_not_in_file(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), BudgetChangeError> {
		if ConfigFileEntries::manages(&mut **tx, EntityKind::Budget, &[*id]).await? {
			return Err(BudgetChangeError::ManagedByConfigFile);
		}
		Ok(())
	}

	/// Refuses to take a budget of the configuration file away from the team; without `kind`, one of any kind.
	pub(super) async fn check_team_not_in_file(tx: &mut Transaction<'_, Postgres>, team_id: &Uuid, kind: Option<&str>) -> Result<(), BudgetChangeError> {
		let budgets: Vec<Uuid> = sqlx::query_scalar(
			"SELECT ba.budget_id FROM budget_assignments ba JOIN budgets b ON b.id = ba.budget_id WHERE ba.team_id = $1 AND ($2::text IS NULL OR b.kind::text = $2)",
		)
		.bind(team_id)
		.bind(kind)
		.fetch_all(&mut **tx)
		.await?;
		if ConfigFileEntries::manages(&mut **tx, EntityKind::Budget, &budgets).await? {
			return Err(BudgetChangeError::ManagedByConfigFile);
		}
		Ok(())
	}
}
