use super::{Applied, ApplyError, Changes, ReferenceChanges};
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity, Wanted};
use crate::types::config_file::matcher::Matcher;
use crate::types::notices::Notice;
use sqlx::{Postgres, Transaction};

impl ResolvedConfig {
	/// Creates and updates the notices of the file and ends those that left it; who sees them follows in
	/// [`store_targets`], once their entries exist.
	pub(super) async fn apply_notices(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let stored = Notice::lock_manual(tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::Notice, &stored, &self.notices).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.notices.len());
		for (key, resolved) in &self.notices {
			let wanted = &resolved.notice;
			let known = matcher.find(key, &wanted.title);
			changes.adopt(&wanted.title, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(notice, _)| notice);
			let id = match known {
				Some(notice) if notice.matches(wanted) => notice.id,
				_ => {
					let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(wanted.title.clone());
					let stored = Notice::store_managed(tx, known.map(|notice| &notice.id), wanted).await;
					stored.map_err(|error| ApplyError::entry(EntityKind::Notice, key, error))?
				}
			};
			entities.push(ManagedEntity {
				wanted: Some(Wanted::Notice(resolved.targets.clone())),
				..ManagedEntity::new(EntityKind::Notice, key, id)
			});
		}
		for notice in matcher.removed() {
			Notice::end(tx, &notice.id).await?;
			changes.removed.push(notice.title.clone());
		}
		applied.add(EntityKind::Notice, changes);
		Ok(entities)
	}
}

/// Shows the notices of the file to those they name, as far as these exist.
pub(super) async fn store_targets(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for notice in ConfigFileEntries::resolve_notices(tx).await? {
		if Notice::store_managed_targets(tx, &notice.id, &notice.targets).await? {
			result.changed.push(notice.title);
		}
		let place = format!("{}.{}", EntityKind::Notice.section(), notice.key);
		result.unknown.extend(notice.unknown.into_iter().map(|name| (place.clone(), name)));
	}
	Ok(result)
}
