use super::{Applied, Changes};
use crate::types::Translation;
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity};
use sqlx::{Postgres, Transaction};
use std::collections::HashMap;

impl ResolvedConfig {
	/// Stores the texts of the file. Those that left it stay as they are, since the usual ones are not kept. A text this
	/// version does not have is left out.
	pub(super) async fn apply_translations(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, sqlx::Error> {
		let mut managed = ConfigFileEntries::entities(&mut **tx, EntityKind::Translation).await?;
		let stored = Translation::lock_managed(tx, &self.translations).await?;
		let stored: HashMap<(&str, &str), &Translation> = stored.iter().map(|text| ((text.language.as_str(), text.key_path.as_str()), text)).collect();
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.translations.len());
		for wanted in &self.translations {
			let key = format!("{}.{}", wanted.language, wanted.key_path);
			let Some(text) = stored.get(&(wanted.language, wanted.key_path.as_str())) else {
				applied.notes.push(format!("`translations.{key}` was ignored, because OxideChat has no text with this key. The settings pages list all keys."));
				continue;
			};
			if text.value != wanted.value || !text.is_override {
				Translation::store_managed(tx, &text.id, &wanted.value).await?;
				changes.updated.push(key.clone());
			}
			managed.remove(&key);
			entities.push(ManagedEntity::new(EntityKind::Translation, &key, text.id));
		}
		changes.removed.extend(managed.into_keys());
		applied.add(EntityKind::Translation, changes);
		Ok(entities)
	}
}
