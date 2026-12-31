use super::{Applied, ApplyError, Changes};
use crate::types::Role;
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{EntityKind, ManagedEntity};
use crate::types::config_file::matcher::Matcher;
use sqlx::{Postgres, Transaction};

impl ResolvedConfig {
	/// Creates and updates the roles of the file. Some role must still be able to manage roles afterwards, and someone must
	/// still hold it if someone did before.
	pub(super) async fn apply_roles(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let held_before = Role::lock_managers(tx).await?;
		let stored = Role::list_detailed(&mut **tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::Role, &stored, &self.roles).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.roles.len());
		for (key, role) in &self.roles {
			let known = matcher.find(key, &role.name);
			changes.adopt(&role.name, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(role, _)| role);
			let permissions = role.unique_permissions();
			let id = match known {
				Some(known) if known.name == role.name && known.permissions == permissions => known.id,
				_ => {
					let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(role.name.clone());
					let stored = Role::store_managed(tx, known.map(|role| &role.id), &role.name, &permissions).await;
					stored.map_err(|error| ApplyError::entry(EntityKind::Role, key, error))?
				}
			};
			entities.push(ManagedEntity::new(EntityKind::Role, key, id));
		}
		Role::check_managers_kept(tx, held_before).await?;
		changes.removed.extend(matcher.removed().map(|role| role.name.clone()));
		applied.add(EntityKind::Role, changes);
		Ok(entities)
	}
}
