use super::{Applied, Changes};
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind};
use crate::types::models::Model;
use sqlx::{Postgres, Transaction};
use std::collections::BTreeSet;

/// What storing the models of the file did.
#[derive(Debug, Default)]
pub(super) struct ModelChanges {
	/// Keys of the models that changed.
	pub changed: Vec<String>,
	/// Models that do not exist, each with the section of the file.
	pub unknown: Vec<(String, String)>,
	/// Models whose new price does not count, because it misses the input or output rate and none is known.
	pub unpriced: Vec<String>,
	/// Names of the providers whose models changed.
	pub providers: BTreeSet<String>,
}

impl ResolvedConfig {
	/// Notes the models that left the file. They keep what it set, since nothing says what was there before.
	pub(super) async fn note_removed_models(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<(), sqlx::Error> {
		let mut removed = ConfigFileEntries::keys(&mut **tx, EntityKind::Model).await?;
		removed.retain(|key| !self.models.contains_key(key));
		applied.add(EntityKind::Model, Changes { removed, ..Changes::default() });
		Ok(())
	}
}

/// Stores what the file sets of the models that exist.
pub(super) async fn store(tx: &mut Transaction<'_, Postgres>) -> Result<ModelChanges, sqlx::Error> {
	let mut result = ModelChanges::default();
	for model in ConfigFileEntries::resolve_models(tx).await? {
		let Some(id) = model.model_id else {
			result.unknown.push((EntityKind::Model.section().to_owned(), model.key));
			continue;
		};
		let stored = Model::store_managed(tx, &id, &model.section).await?;
		if stored.is_changed {
			result.changed.push(model.key.clone());
			result.providers.insert(stored.provider_name);
		}
		if stored.is_unpriced {
			result.unpriced.push(model.key);
		}
	}
	Ok(result)
}
