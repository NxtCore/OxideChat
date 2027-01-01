use super::entries::{ConfigFileEntries, EntityKind};
use super::knowledge::{AllowedModelsSection, SharingSection, StorageEmbeddingSection, WantedKnowledgeBase, WantedKnowledgeSetting};
use crate::types::normalize_allowed_providers;
use crate::types::rag::{ChunkingSettings, ConnectionMode, KnowledgeShare, ManagedKnowledgeSettings, ManagedSharing, ModelTargets, OcrSettings, RerankerSettings};
use serde::Serialize;
use sqlx::types::Json;
use sqlx::{PgConnection, PgExecutor};
use std::collections::{BTreeSet, HashMap};
use uuid::Uuid;

/// What the file sets of a knowledge base.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum KnowledgePart {
	/// Its name, description, language and source.
	Settings,
	/// Who can use it.
	Sharing,
	/// The models that may read it.
	Models,
}

/// The model of a connection for uploaded documents.
#[derive(Debug)]
pub struct ResolvedStorageEmbedding {
	pub key: String,
	pub id: Uuid,
	pub name: String,
	pub section: StorageEmbeddingSection,
	/// `None` while no sync added the model.
	pub model_id: Option<Uuid>,
}

/// What a knowledge base names, as far as it exists. What the file leaves out is `None`.
#[derive(Debug)]
pub struct ResolvedKnowledgeReferences {
	pub key: String,
	pub id: Uuid,
	pub name: String,
	pub embedding_model_id: Option<Uuid>,
	pub sharing: Option<ManagedSharing>,
	pub models: Option<ModelTargets>,
	/// The names nothing is known for.
	pub unknown: Vec<String>,
}

/// The IDs that the names of knowledge bases stand for.
struct KnownNames {
	teams: HashMap<String, Uuid>,
	roles: HashMap<String, Uuid>,
	providers: HashMap<String, Uuid>,
	models: HashMap<String, Uuid>,
}

impl KnownNames {
	fn sharing(&self, section: &SharingSection, unknown: &mut Vec<String>) -> ManagedSharing {
		let editors = &section.editors;
		let mut shares = BTreeSet::new();
		for (kind, known, names, other_names) in [("team", &self.teams, &editors.teams, &section.teams), ("role", &self.roles, &editors.roles, &section.roles)] {
			let editor_ids: BTreeSet<Uuid> = names.iter().filter_map(|name| known.get(name)).copied().collect();
			let ids: BTreeSet<Uuid> = names.iter().chain(other_names).filter_map(|name| known.get(name)).copied().collect();
			unknown.extend(names.iter().chain(other_names).filter(|name| !known.contains_key(*name)).cloned());
			shares.extend(ids.into_iter().map(|id| KnowledgeShare {
				kind: kind.to_owned(),
				id,
				is_editor: editor_ids.contains(&id),
			}));
		}
		ManagedSharing {
			everyone: section.everyone,
			shares,
		}
	}

	/// The models that may read a knowledge base. While none of them is known, none may.
	fn models(&self, section: &AllowedModelsSection, unknown: &mut Vec<String>) -> ModelTargets {
		let mut ids = |names: &[String], known: &HashMap<String, Uuid>| {
			unknown.extend(names.iter().filter(|name| !known.contains_key(*name)).cloned());
			let ids: BTreeSet<Uuid> = names.iter().filter_map(|name| known.get(name)).copied().collect();
			ids.into_iter().collect::<Vec<_>>()
		};
		let providers = ids(&section.providers, &self.providers);
		let models = ids(&section.models, &self.models);
		ModelTargets {
			removed: providers.is_empty() && models.is_empty(),
			providers,
			upstream_providers: normalize_allowed_providers(&section.upstream_providers).unwrap_or_default(),
			models,
		}
	}
}

impl ConfigFileEntries {
	/// Records the parts of the `knowledge` section that are not entries.
	///
	/// # Errors
	/// Returns a database error when a write fails.
	pub(super) async fn add_knowledge_settings(connection: &mut PgConnection, settings: &[WantedKnowledgeSetting]) -> Result<(), sqlx::Error> {
		for setting in settings {
			sqlx::query("INSERT INTO config_file_entries (kind, key, wanted) VALUES ('setting', $1, $2)")
				.bind(setting.key())
				.bind(Json(setting))
				.execute(&mut *connection)
				.await?;
		}
		Ok(())
	}

	/// The knowledge settings of the file with the names in them looked up, and those nothing is known for by their
	/// setting.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub(super) async fn resolve_knowledge_settings(connection: &mut PgConnection) -> Result<(ManagedKnowledgeSettings, Vec<(String, String)>), sqlx::Error> {
		let rows: Vec<Json<WantedKnowledgeSetting>> = sqlx::query_scalar("SELECT wanted FROM config_file_entries WHERE kind = 'setting' AND wanted IS NOT NULL ORDER BY key")
			.fetch_all(&mut *connection)
			.await?;
		let mut settings = ManagedKnowledgeSettings::default();
		let mut unknown = Vec::new();
		for Json(setting) in rows {
			match setting {
				WantedKnowledgeSetting::Storage(name) => {
					let id = Self::find_connection(&mut *connection, &name, ConnectionMode::Managed).await?;
					if id.is_none() {
						unknown.push(("knowledge.storage".to_owned(), name));
					}
					settings.storage = Some(id);
				}
				WantedKnowledgeSetting::Chunking { size, overlap_percent } => {
					settings.chunking = Some(ChunkingSettings {
						chunk_size: size,
						overlap_percent,
					});
				}
				WantedKnowledgeSetting::Reranker(reranker) => {
					let model_id = Self::find_model(&mut *connection, reranker.model.as_ref(), "knowledge.reranker", &mut unknown).await?;
					settings.reranker = Some(RerankerSettings {
						model_id,
						top_n: reranker.top_n,
						min_score: reranker.min_score,
					});
				}
				WantedKnowledgeSetting::DocumentReading(reading) => {
					let model_id = Self::find_model(&mut *connection, reading.model.as_ref(), "knowledge.document_reading", &mut unknown).await?;
					settings.document_reading = Some(OcrSettings {
						mode: reading.mode,
						model_id,
						system_prompt: reading.system_prompt,
					});
				}
			}
		}
		Ok((settings, unknown))
	}

	async fn find_model(connection: &mut PgConnection, name: Option<&String>, place: &str, unknown: &mut Vec<(String, String)>) -> Result<Option<Uuid>, sqlx::Error> {
		let Some(name) = name else {
			return Ok(None);
		};
		let id = Self::find_models(connection, &[name]).await?.remove(name);
		if id.is_none() {
			unknown.push((place.to_owned(), name.clone()));
		}
		Ok(id)
	}

	/// Looks up the models of the connections for uploaded documents. A connection that was deleted meanwhile is left out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub(super) async fn resolve_storage_embeddings(connection: &mut PgConnection) -> Result<Vec<ResolvedStorageEmbedding>, sqlx::Error> {
		let rows: Vec<(String, Uuid, String, Json<StorageEmbeddingSection>)> = sqlx::query_as(
			"SELECT entry.key, entry.entity_id, c.name, entry.wanted FROM config_file_entries entry JOIN rag_connections c ON c.id = entry.entity_id \
			 WHERE entry.kind = $1 AND entry.wanted IS NOT NULL ORDER BY entry.key",
		)
		.bind(EntityKind::KnowledgeConnection.as_str())
		.fetch_all(&mut *connection)
		.await?;
		let models = Self::find_models(connection, &rows.iter().map(|(_, _, _, section)| &section.model).collect::<Vec<_>>()).await?;
		let embeddings = rows.into_iter().map(|(key, id, name, Json(section))| ResolvedStorageEmbedding {
			key,
			id,
			name,
			model_id: models.get(&section.model).copied(),
			section,
		});
		Ok(embeddings.collect())
	}

	/// Looks up what the knowledge bases of the file name. One that was deleted meanwhile is left out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub(super) async fn resolve_knowledge_bases(connection: &mut PgConnection) -> Result<Vec<ResolvedKnowledgeReferences>, sqlx::Error> {
		let rows: Vec<(String, Uuid, String, Json<WantedKnowledgeBase>)> = sqlx::query_as(
			"SELECT entry.key, entry.entity_id, kb.name, entry.wanted FROM config_file_entries entry JOIN knowledge_bases kb ON kb.id = entry.entity_id AND kb.deleted_at IS NULL \
			 WHERE entry.kind = $1 ORDER BY entry.key",
		)
		.bind(EntityKind::KnowledgeBase.as_str())
		.fetch_all(&mut *connection)
		.await?;
		if rows.is_empty() {
			return Ok(Vec::new());
		}
		let known = Self::known_to_knowledge_bases(connection, rows.iter().map(|(_, _, _, wanted)| &wanted.0)).await?;
		let bases = rows.into_iter().map(|(key, id, name, Json(wanted))| {
			let mut unknown: Vec<String> = wanted.embedding.iter().filter(|model| !known.models.contains_key(*model)).cloned().collect();
			let sharing = wanted.shared_with.as_ref().map(|section| known.sharing(section, &mut unknown));
			let models = wanted.allowed_models.as_ref().map(|section| known.models(section, &mut unknown));
			ResolvedKnowledgeReferences {
				key,
				id,
				name,
				embedding_model_id: wanted.embedding.as_ref().and_then(|model| known.models.get(model)).copied(),
				sharing,
				models,
				unknown,
			}
		});
		Ok(bases.collect())
	}

	async fn known_to_knowledge_bases(connection: &mut PgConnection, wanted: impl Iterator<Item = &WantedKnowledgeBase>) -> Result<KnownNames, sqlx::Error> {
		let (mut teams, mut roles, mut providers, mut models) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
		for wanted in wanted {
			models.extend(&wanted.embedding);
			if let Some(sharing) = &wanted.shared_with {
				teams.extend(sharing.teams.iter().chain(&sharing.editors.teams));
				roles.extend(sharing.roles.iter().chain(&sharing.editors.roles));
			}
			if let Some(allowed) = &wanted.allowed_models {
				providers.extend(&allowed.providers);
				models.extend(&allowed.models);
			}
		}
		Ok(KnownNames {
			teams: Self::find_teams(&mut *connection, &teams).await?,
			roles: Self::find_roles(&mut *connection, &roles).await?,
			providers: Self::find_providers(&mut *connection, &providers).await?,
			models: Self::find_models(connection, &models).await?,
		})
	}

	/// The connection with this name and mode, meant by its key in the file or by its name.
	pub(super) async fn find_connection(connection: &mut PgConnection, name: &str, mode: ConnectionMode) -> Result<Option<Uuid>, sqlx::Error> {
		sqlx::query_scalar(
			"SELECT c.id FROM rag_connections c LEFT JOIN config_file_entries entry ON entry.kind = $2 AND entry.entity_id = c.id \
			 WHERE c.mode = $3 AND (entry.key = $1 OR lower(c.name) = lower($1)) ORDER BY entry.key = $1 DESC NULLS LAST, c.created_at LIMIT 1",
		)
		.bind(name)
		.bind(EntityKind::KnowledgeConnection.as_str())
		.bind(mode)
		.fetch_optional(connection)
		.await
	}

	/// The knowledge bases with these names, meant by their key in the file or by their name. A personal one is never meant.
	pub(super) async fn find_knowledge_bases(connection: &mut PgConnection, names: &[&String]) -> Result<HashMap<String, Uuid>, sqlx::Error> {
		let rows: Vec<(String, Uuid)> = sqlx::query_as(
			r"
			SELECT DISTINCT named.ref, base.id
			FROM UNNEST($1::text[]) AS named(ref)
			JOIN LATERAL (
				SELECT kb.id
				FROM knowledge_bases kb
				LEFT JOIN config_file_entries entry ON entry.kind = $2 AND entry.entity_id = kb.id
				WHERE kb.deleted_at IS NULL AND kb.scope <> 'personal' AND (entry.key = named.ref OR lower(kb.name) = lower(named.ref))
				ORDER BY entry.key = named.ref DESC NULLS LAST, kb.created_at
				LIMIT 1
			) base ON true
			",
		)
		.bind(names)
		.bind(EntityKind::KnowledgeBase.as_str())
		.fetch_all(connection)
		.await?;
		Ok(rows.into_iter().collect())
	}

	/// The knowledge bases that the file manages, with what it sets of each.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn knowledge_parts(executor: impl PgExecutor<'_>) -> Result<HashMap<Uuid, Vec<KnowledgePart>>, sqlx::Error> {
		let rows: Vec<(Uuid, Json<WantedKnowledgeBase>)> = sqlx::query_as("SELECT entity_id, wanted FROM config_file_entries WHERE kind = $1")
			.bind(EntityKind::KnowledgeBase.as_str())
			.fetch_all(executor)
			.await?;
		let parts = rows.into_iter().map(|(id, Json(wanted))| {
			let sharing = wanted.shared_with.map(|_| KnowledgePart::Sharing);
			let models = wanted.allowed_models.map(|_| KnowledgePart::Models);
			(id, [KnowledgePart::Settings].into_iter().chain(sharing).chain(models).collect())
		});
		Ok(parts.collect())
	}
}
