use super::{Applied, Changes};
use crate::types::ScimToken;
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity};
use sqlx::{Postgres, Transaction};
use std::collections::BTreeMap;
use uuid::Uuid;

impl ResolvedConfig {
	/// Gives the sign-in providers of the file their SCIM tokens and revokes those the file replaced or no longer has.
	/// A sign-in provider that could not be created gets none.
	pub(super) async fn apply_scim(&self, tx: &mut Transaction<'_, Postgres>, sign_in: &[ManagedEntity], applied: &mut Applied) -> Result<Vec<ManagedEntity>, sqlx::Error> {
		let providers: BTreeMap<&str, Uuid> = sign_in.iter().map(|entity| (entity.key.as_str(), entity.id)).collect();
		let mut managed = ConfigFileEntries::entities(&mut **tx, EntityKind::ScimToken).await?;
		let stored = ScimToken::lock_active(tx).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.scim_tokens.len());
		for (slug, secret) in &self.scim_tokens {
			let Some(provider_id) = providers.get(slug.as_str()) else {
				continue;
			};
			let (known, misplaced): (Vec<_>, Vec<_>) = stored.iter().filter(|token| token.has_secret(secret)).partition(|token| token.provider_id == *provider_id);
			for token in misplaced {
				ScimToken::revoke_in(tx, &token.id).await?;
			}
			let previous = managed.remove(slug);
			let id = match known.first() {
				Some(token) => {
					changes.adopt(slug, previous != Some(token.id));
					token.id
				}
				None => {
					let list = if previous.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(slug.clone());
					ScimToken::store_managed(tx, provider_id, slug, secret).await?
				}
			};
			if let Some(replaced) = previous.filter(|previous| *previous != id) {
				ScimToken::revoke_in(tx, &replaced).await?;
			}
			entities.push(ManagedEntity::new(EntityKind::ScimToken, slug, id));
		}
		for (slug, id) in managed {
			ScimToken::revoke_in(tx, &id).await?;
			changes.removed.push(slug);
		}
		applied.add(EntityKind::ScimToken, changes);
		Ok(entities)
	}
}
