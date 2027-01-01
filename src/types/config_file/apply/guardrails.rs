use super::{Applied, Changes, ReferenceChanges};
use crate::types::GuardRule;
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity, Wanted};
use crate::types::config_file::matcher::Matcher;
use sqlx::{Postgres, Transaction};

impl ResolvedConfig {
	/// Creates and updates the guardrails of the file and disables those that left it; their models and targets follow in
	/// [`store_references`], once their entries exist.
	pub(super) async fn apply_guardrails(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, sqlx::Error> {
		let stored = GuardRule::lock_all(tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::Guardrail, &stored, &self.guardrails).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.guardrails.len());
		for (key, resolved) in &self.guardrails {
			let name = &resolved.rule.name;
			let known = matcher.find(key, name);
			changes.adopt(name, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(rule, _)| rule);
			let wanted = match known {
				Some(rule) => resolved.rule.clone().with_models_of(rule),
				None => resolved.rule.clone(),
			};
			let id = match known {
				Some(rule) if rule.matches(&wanted) => rule.id,
				_ => {
					let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(name.clone());
					GuardRule::store_managed(tx, known.map(|rule| &rule.id), &wanted).await?
				}
			};
			entities.push(ManagedEntity {
				wanted: Some(Wanted::Guardrail(resolved.wanted.clone())),
				..ManagedEntity::new(EntityKind::Guardrail, key, id)
			});
		}
		for rule in matcher.removed() {
			GuardRule::disable(tx, &rule.id).await?;
			changes.removed.push(rule.name.clone());
		}
		applied.add(EntityKind::Guardrail, changes);
		Ok(entities)
	}
}

/// Gives the guardrails of the file the models and targets they name, as far as these exist. A model that does not leaves
/// the stored one in place; a new guardrail has none, so its check fails and `on_error` decides.
pub(super) async fn store_references(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for guardrail in ConfigFileEntries::resolve_guardrails(tx).await? {
		let has_new_models = GuardRule::store_managed_models(tx, &guardrail.id, &guardrail.models).await?;
		let has_new_targets = GuardRule::store_managed_targets(tx, &guardrail.id, &guardrail.targets).await?;
		if has_new_models || has_new_targets {
			result.changed.push(guardrail.name);
		}
		let place = format!("{}.{}", EntityKind::Guardrail.section(), guardrail.key);
		result.unknown.extend(guardrail.unknown.into_iter().map(|name| (place.clone(), name)));
	}
	Ok(result)
}
