use super::{Applied, ApplyError, Changes, ReferenceChanges};
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity, Wanted};
use crate::types::config_file::matcher::Matcher;
use crate::types::{AdminGatewayModelResponse, GatewayModel, GatewayModelError, ManagedGatewayModel, SaveGatewayModelTarget, StoredAlias};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

impl ResolvedConfig {
	/// Creates and updates the gateway models of the file and disables those that left it; their targets follow in
	/// [`store_targets`], once their entries exist.
	pub(super) async fn apply_gateway_models(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let models = &self.gateway.models;
		let stored = GatewayModel::lock_all(tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::GatewayModel, &stored, models).await?;
		let known: Vec<Option<(&AdminGatewayModelResponse, bool)>> = models.iter().map(|(key, resolved)| matcher.find(key, &resolved.model.name)).collect();
		let changes_name = |known: &AdminGatewayModelResponse, wanted: &ManagedGatewayModel| known.name.to_lowercase() != wanted.name.to_lowercase();
		let renamed: Vec<Uuid> = known
			.iter()
			.zip(models.values())
			.filter_map(|(known, resolved)| known.filter(|(model, _)| changes_name(model, &resolved.model)))
			.map(|(model, _)| model.id)
			.collect();
		GatewayModel::free_names(tx, &renamed).await?;

		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(models.len());
		for ((key, resolved), known) in models.iter().zip(known) {
			let wanted = &resolved.model;
			changes.adopt(&wanted.name, known.is_some_and(|(_, adopted)| adopted));
			let id = match known.map(|(model, _)| model) {
				Some(model) if matches(model, wanted) => model.id,
				known => {
					let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(wanted.name.clone());
					let stored = GatewayModel::store_managed(tx, known.map(|model| &model.id), wanted).await;
					stored.map_err(|error| store_error(key, error))?
				}
			};
			entities.push(ManagedEntity {
				wanted: Some(Wanted::Targets(resolved.targets.clone())),
				..ManagedEntity::new(EntityKind::GatewayModel, key, id)
			});
		}
		for model in matcher.removed() {
			GatewayModel::disable(tx, &model.id).await?;
			changes.removed.push(model.name.clone());
		}
		applied.add(EntityKind::GatewayModel, changes);
		Ok(entities)
	}
}

fn store_error(key: &str, error: GatewayModelError) -> ApplyError {
	match error {
		GatewayModelError::Database(error) => error.into(),
		_ => ApplyError::GatewayName(key.to_owned()),
	}
}

/// Gives the gateway models of the file the targets they name, as far as these exist. While none does, the stored ones stay.
pub(super) async fn store_targets(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for model in ConfigFileEntries::resolve_gateway_models(tx).await? {
		let place = format!("{}.{}", EntityKind::GatewayModel.section(), model.key);
		if !model.targets.is_empty() {
			let targets: Vec<SaveGatewayModelTarget> = model.targets.iter().map(|(_, target)| *target).collect();
			let stored = GatewayModel::store_managed_targets(tx, &model.id, &targets).await?;
			if stored.is_changed {
				result.changed.push(model.key);
			}
			let unused = model.targets.iter().filter(|(_, target)| stored.other_types.contains(&target.model_id));
			result
				.notes
				.extend(unused.map(|(name, _)| format!("`{name}` ({place}) is not used, because it is not the same type of model as the first target.")));
		}
		result.unknown.extend(model.unknown.into_iter().map(|name| (place.clone(), name)));
	}
	Ok(result)
}

/// Points the aliases of the file to the models they name, as far as these exist.
pub(super) async fn store_aliases(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for alias in ConfigFileEntries::resolve_gateway_aliases(tx).await? {
		let place = format!("{}.{}", EntityKind::GatewayAlias.section(), alias.alias);
		let Some(model_id) = alias.model_id else {
			result.unknown.push((place, alias.model));
			continue;
		};
		match GatewayModel::store_managed_alias(tx, &alias.alias, &model_id).await? {
			StoredAlias::Unchanged => {}
			StoredAlias::Changed => result.changed.push(alias.alias),
			StoredAlias::NameTaken => result.notes.push(format!(
				"`{place}` is not used, because a gateway model has this name. Rename or delete it in the developer pages."
			)),
		}
	}
	Ok(result)
}

fn matches(model: &AdminGatewayModelResponse, wanted: &ManagedGatewayModel) -> bool {
	let mut aliases: Vec<&String> = wanted.aliases.iter().collect();
	let mut stored: Vec<&String> = model.aliases.iter().collect();
	aliases.sort_unstable();
	stored.sort_unstable();
	model.name == wanted.name
		&& model.enabled == wanted.enabled
		&& model.retries == wanted.retries
		&& model.first_chunk_timeout_ms == wanted.first_chunk_timeout_ms
		&& stored == aliases
}
