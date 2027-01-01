use super::{Applied, ApplyError, Changes, ReferenceChanges};
use crate::types::config_file::check::{ResolvedConfig, ResolvedKnowledgeBase};
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity, Wanted};
use crate::types::config_file::knowledge::WantedKnowledgeSetting;
use crate::types::config_file::knowledge_entries::KnowledgePart;
use crate::types::config_file::matcher::Matcher;
use crate::types::rag::{ConnectionMode, EmbeddingSettings, KnowledgeBase, ManagedKnowledgeBase, ManagedSharing, RagConfig, RagConnection, RagError, StoredEmbedding, StoredKnowledgeBase};
use sqlx::{Postgres, Transaction};
use std::collections::BTreeMap;
use uuid::Uuid;

impl ResolvedConfig {
	/// Creates and updates the connections and knowledge bases of the file; what they name follows in
	/// [`store_references`], once their entries exist.
	pub(super) async fn apply_knowledge(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let mut entities = self.apply_connections(tx, applied).await?;
		let bases = self.apply_knowledge_bases(tx, &entities, applied).await?;
		entities.extend(bases);
		Ok(entities)
	}

	async fn apply_connections(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let kind = EntityKind::KnowledgeConnection;
		let stored = RagConnection::lock_all(tx).await?;
		let mut matcher = Matcher::new(tx, kind, &stored, &self.knowledge.connections).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.knowledge.connections.len());
		for (key, resolved) in &self.knowledge.connections {
			let wanted = &resolved.connection;
			let known = matcher.find(key, &wanted.name);
			changes.adopt(&wanted.name, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(connection, _)| connection);
			if known.is_some_and(|known| (known.kind, known.mode) != (wanted.kind, wanted.mode)) {
				return Err(ApplyError::ConnectionKind(key.clone()));
			}
			let id = match known {
				Some(known) if known.matches(wanted) => known.id,
				_ => {
					let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(wanted.name.clone());
					let stored = RagConnection::store_managed(tx, known, wanted).await;
					stored.map_err(|error| ApplyError::entry(kind, key, error))?
				}
			};
			entities.push(ManagedEntity {
				wanted: resolved.embedding.clone().map(Wanted::StorageEmbedding),
				..ManagedEntity::new(kind, key, id)
			});
		}
		changes.removed.extend(matcher.removed().map(|connection| connection.name.clone()));
		applied.add(kind, changes);
		Ok(entities)
	}

	async fn apply_knowledge_bases(&self, tx: &mut Transaction<'_, Postgres>, connections: &[ManagedEntity], applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let kind = EntityKind::KnowledgeBase;
		let stored = KnowledgeBase::lock_shared(tx).await?;
		let mut matcher = Matcher::new(tx, kind, &stored, &self.knowledge.bases).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.knowledge.bases.len());
		for (key, resolved) in &self.knowledge.bases {
			let known = matcher.find(key, &resolved.base.name);
			changes.adopt(&resolved.base.name, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(base, _)| base);
			if known.is_some_and(|known| known.view.is_some() != resolved.base.view.is_some()) {
				return Err(ApplyError::KnowledgeSource(key.clone()));
			}
			let connection_id = match known {
				Some(known) if known.view.is_none() => Some(known.connection_id),
				_ => self.connection_of(tx, resolved, connections).await?,
			};
			let Some(connection_id) = connection_id.or_else(|| known.map(|known| known.connection_id)) else {
				applied.notes.push(no_connection(key, resolved));
				continue;
			};
			let id = store(tx, known, &resolved.base, &connection_id, &mut changes).await?;
			entities.push(ManagedEntity {
				wanted: Some(Wanted::KnowledgeBase(resolved.wanted.clone())),
				..ManagedEntity::new(kind, key, id)
			});
		}
		let parts = ConfigFileEntries::knowledge_parts(&mut **tx).await?;
		for base in matcher.removed() {
			if parts.get(&base.id).is_some_and(|parts| parts.contains(&KnowledgePart::Sharing)) {
				KnowledgeBase::store_managed_sharing(tx, &base.id, &ManagedSharing::default()).await?;
				applied.notes.push(format!("Nobody can use the knowledge base `{}` any more, because it left the file. Share it again in the settings pages.", base.name));
			}
			changes.removed.push(base.name.clone());
		}
		applied.add(kind, changes);
		Ok(entities)
	}

	/// The connection of the source of a knowledge base, or the one that stores uploaded documents.
	async fn connection_of(&self, tx: &mut Transaction<'_, Postgres>, base: &ResolvedKnowledgeBase, connections: &[ManagedEntity]) -> Result<Option<Uuid>, sqlx::Error> {
		let storage = self.knowledge.settings.iter().find_map(|setting| match setting {
			WantedKnowledgeSetting::Storage(name) => Some(name),
			_ => None,
		});
		let (name, mode) = match (&base.connection, storage) {
			(Some(name), _) => (name, ConnectionMode::ReadOnly),
			(None, Some(name)) => (name, ConnectionMode::Managed),
			(None, None) => return Ok(RagConfig::lock(tx).await?.default_connection_id),
		};
		match connections.iter().find(|entity| entity.key == *name) {
			Some(entity) => Ok(Some(entity.id)),
			None => ConfigFileEntries::find_connection(tx, name, mode).await,
		}
	}
}

fn no_connection(key: &str, base: &ResolvedKnowledgeBase) -> String {
	match &base.connection {
		Some(name) => format!("`knowledge.bases.{key}` was not created, because the connection `{name}` does not exist. Create it and restart the server."),
		None => format!("`knowledge.bases.{key}` was not created, because no connection stores documents. Add one with `mode: managed` to `knowledge.connections`."),
	}
}

async fn store(
	tx: &mut Transaction<'_, Postgres>,
	known: Option<&StoredKnowledgeBase>,
	wanted: &ManagedKnowledgeBase,
	connection_id: &Uuid,
	changes: &mut Changes,
) -> Result<Uuid, sqlx::Error> {
	let mut wanted = wanted.clone();
	if let Some(view) = &mut wanted.view {
		view.connection_id = *connection_id;
		view.embedding.model_id = known.and_then(|known| known.view.as_ref()).map(|view| view.embedding.model_id).unwrap_or_default();
	}
	if let Some(known) = known.filter(|known| known.matches(&wanted, connection_id)) {
		return Ok(known.id);
	}
	let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
	list.push(wanted.name.clone());
	KnowledgeBase::store_managed(tx, known, &wanted, connection_id).await
}

/// Gives the knowledge settings, knowledge bases and connections of the file what they name, as far as it exists. An
/// embedding model that does not leaves the stored one in place.
pub(super) async fn store_references(tx: &mut Transaction<'_, Postgres>) -> Result<BTreeMap<EntityKind, ReferenceChanges>, sqlx::Error> {
	let bases = store_bases(tx).await?;
	let mut connections = store_embeddings(tx).await?;
	let (settings, unknown) = ConfigFileEntries::resolve_knowledge_settings(tx).await?;
	if RagConfig::store_managed(tx, &settings).await.map_err(database_error)? {
		connections.changed.push("settings".to_owned());
	}
	connections.unknown.extend(unknown);
	Ok(BTreeMap::from([(EntityKind::KnowledgeBase, bases), (EntityKind::KnowledgeConnection, connections)]))
}

async fn store_bases(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for base in ConfigFileEntries::resolve_knowledge_bases(tx).await? {
		let mut is_changed = false;
		if let Some(model_id) = &base.embedding_model_id {
			is_changed |= KnowledgeBase::store_managed_embedding(tx, &base.id, model_id).await?;
		}
		if let Some(sharing) = &base.sharing {
			is_changed |= KnowledgeBase::store_managed_sharing(tx, &base.id, sharing).await?;
		}
		if let Some(models) = &base.models {
			is_changed |= KnowledgeBase::store_managed_models(tx, &base.id, models).await.map_err(database_error)?;
		}
		if is_changed {
			result.changed.push(base.name);
		}
		let place = format!("{}.{}", EntityKind::KnowledgeBase.section(), base.key);
		result.unknown.extend(base.unknown.into_iter().map(|name| (place.clone(), name)));
	}
	Ok(result)
}

async fn store_embeddings(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for connection in ConfigFileEntries::resolve_storage_embeddings(tx).await? {
		let place = format!("{}.{}", EntityKind::KnowledgeConnection.section(), connection.key);
		let Some(model_id) = connection.model_id else {
			result.unknown.push((place, connection.section.model));
			continue;
		};
		let size = connection.section.vector_size;
		let embedding = EmbeddingSettings {
			model_id,
			dimensions: connection.section.shorten.then_some(size),
		};
		match RagConnection::store_managed_embedding(tx, &connection.id, &embedding, size).await.map_err(database_error)? {
			StoredEmbedding::Unchanged => {}
			StoredEmbedding::Changed => result.changed.push(connection.name),
			StoredEmbedding::Refused(bases) => result.notes.push(format!(
				"The model of `{place}` was not changed, because these knowledge bases do not allow it: {}.",
				bases.join(", ")
			)),
		}
	}
	Ok(result)
}

fn database_error(error: RagError) -> sqlx::Error {
	match error {
		RagError::Database(error) => error,
		error => sqlx::Error::Protocol(error.to_string()),
	}
}
