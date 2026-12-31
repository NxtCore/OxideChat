use super::{Applied, Changes, ReferenceChanges};
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity};
use crate::types::config_file::matcher::Matcher;
use crate::types::{Budget, ManagedBudget};
use sqlx::{Postgres, Transaction};

impl ResolvedConfig {
	/// Creates and updates the budgets of the file and disables those that left it; their teams follow in
	/// [`store_teams`], once their entries exist.
	pub(super) async fn apply_budgets(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, sqlx::Error> {
		let stored = Budget::lock_all(tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::Budget, &stored, &self.budgets).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.budgets.len());
		for (key, resolved) in &self.budgets {
			let wanted = &resolved.budget;
			let known = matcher.find(key, &wanted.name);
			changes.adopt(&wanted.name, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(budget, _)| budget);
			let id = match known {
				Some(budget) if matches(budget, wanted) => budget.id,
				_ => {
					let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(wanted.name.clone());
					Budget::store_managed(tx, known.map(|budget| &budget.id), wanted).await?
				}
			};
			entities.push(ManagedEntity {
				teams: Some(resolved.teams.clone()),
				..ManagedEntity::new(EntityKind::Budget, key, id)
			});
		}
		for budget in matcher.removed() {
			if budget.is_enabled {
				Budget::disable(tx, &budget.id).await?;
			}
			changes.removed.push(budget.name.clone());
		}
		applied.add(EntityKind::Budget, changes);
		Ok(entities)
	}
}

/// Assigns the budgets of the file to the teams they name, as far as these exist.
pub(super) async fn store_teams(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for budget in ConfigFileEntries::resolve_budgets(tx).await? {
		if Budget::store_managed_teams(tx, &budget.budget_id, &budget.team_ids).await? {
			result.changed.push(budget.key.clone());
		}
		result.unknown.extend(budget.unknown.into_iter().map(|name| (format!("budgets.{}", budget.key), name)));
	}
	Ok(result)
}

fn matches(budget: &Budget, wanted: &ManagedBudget) -> bool {
	budget.name == wanted.name
		&& budget.description == wanted.description
		&& budget.amount == wanted.amount
		&& budget.kind == wanted.kind
		&& budget.interval == wanted.interval
		&& budget.reset_strategy == wanted.reset_strategy
		&& budget.on_exceed == wanted.on_exceed
		&& budget.is_enabled == wanted.is_enabled
}
