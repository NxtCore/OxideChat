use super::{
	ChunkingSettings, ConnectionMode, EmbeddingSettings, ExternalView, KnowledgeBase, ModelTargets, OcrSettings, RagConfig, RagConnection, RagError, RerankerSettings, SaveConnectionRequest,
};
use crate::types::config_file::{ConfigFileEntries, EntityKind, KnowledgePart};
use crate::utils::encryption::decrypt_api_key;
use sqlx::types::Json;
use sqlx::{FromRow, PgConnection, PgExecutor, Postgres, Transaction};
use std::collections::{BTreeSet, HashMap};
use uuid::Uuid;

/// The knowledge settings of the configuration file; those it leaves out are `None`.
#[derive(Debug, Default, PartialEq)]
pub struct ManagedKnowledgeSettings {
	/// The default connection, which is none while the one of the file is not known.
	pub storage: Option<Option<Uuid>>,
	pub chunking: Option<ChunkingSettings>,
	pub reranker: Option<RerankerSettings>,
	pub document_reading: Option<OcrSettings>,
}

/// A knowledge base of the configuration file without what it names.
#[derive(Debug, Clone, PartialEq)]
pub struct ManagedKnowledgeBase {
	pub name: String,
	pub description: Option<String>,
	pub search_language: String,
	/// Its source; `None` when documents are uploaded.
	pub view: Option<ExternalView>,
}

/// A knowledge base of the installation, as the configuration file is compared with it.
#[derive(Debug, FromRow)]
pub struct StoredKnowledgeBase {
	pub id: Uuid,
	pub name: String,
	pub description: Option<String>,
	pub connection_id: Uuid,
	pub search_language: String,
	pub view: Option<Json<ExternalView>>,
}

/// A team or role that can use a knowledge base.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, FromRow)]
pub struct KnowledgeShare {
	/// `team`, `role`, or `user` for one of the settings pages.
	pub kind: String,
	pub id: Uuid,
	pub is_editor: bool,
}

/// Who can use a knowledge base of the configuration file, as far as they are known.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct ManagedSharing {
	pub everyone: bool,
	pub shares: BTreeSet<KnowledgeShare>,
}

/// What became of the embedding model of a connection.
#[derive(Debug, PartialEq, Eq)]
pub enum StoredEmbedding {
	Unchanged,
	Changed,
	/// These knowledge bases do not allow the model, so the stored one stays.
	Refused(Vec<String>),
}

impl KnowledgeShare {
	/// Who can use each knowledge base besides its owner.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn by_base(executor: impl PgExecutor<'_>) -> Result<HashMap<Uuid, Vec<Self>>, sqlx::Error> {
		let rows: Vec<(Uuid, String, Uuid, bool)> = sqlx::query_as(
			"SELECT knowledge_base_id, CASE WHEN team_id IS NOT NULL THEN 'team' WHEN role_id IS NOT NULL THEN 'role' ELSE 'user' END, \
			 COALESCE(team_id, role_id, user_id), role = 'editor' FROM knowledge_base_shares",
		)
		.fetch_all(executor)
		.await?;
		let mut shares: HashMap<Uuid, Vec<Self>> = HashMap::new();
		for (base, kind, id, is_editor) in rows {
			shares.entry(base).or_default().push(Self { kind, id, is_editor });
		}
		Ok(shares)
	}
}

impl StoredKnowledgeBase {
	/// Whether the knowledge base already is what the file describes.
	#[must_use]
	pub fn matches(&self, wanted: &ManagedKnowledgeBase, connection_id: &Uuid) -> bool {
		self.name == wanted.name
			&& self.description == wanted.description
			&& self.connection_id == *connection_id
			&& self.search_language == wanted.search_language
			&& self.view.as_ref().map(|view| &view.0) == wanted.view.as_ref()
	}
}

impl RagConfig {
	/// Stores what the file sets and returns whether something changed.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, wanted: &ManagedKnowledgeSettings) -> Result<bool, RagError> {
		let stored = Self::lock(tx).await?;
		let mut next = stored.clone();
		if let Some(storage) = wanted.storage {
			next.default_connection_id = storage;
		}
		if let Some(chunking) = wanted.chunking {
			next.chunk_size = i32::try_from(chunking.chunk_size).unwrap_or(stored.chunk_size);
			next.chunk_overlap_percent = i32::try_from(chunking.overlap_percent).unwrap_or(stored.chunk_overlap_percent);
		}
		if let Some(reranker) = wanted.reranker {
			next.reranker_model_id = reranker.model_id;
			next.reranker_top_n = i32::try_from(reranker.top_n).unwrap_or(stored.reranker_top_n);
			next.reranker_min_score = reranker.min_score;
		}
		if let Some(reading) = &wanted.document_reading {
			next.ocr_mode = reading.mode;
			next.ocr_model_id = reading.model_id;
			next.ocr_system_prompt = super::repository::custom_ocr_prompt(reading.system_prompt.as_deref()).map(str::to_owned);
		}
		if next == stored {
			return Ok(false);
		}
		sqlx::query(
			"UPDATE rag_config SET default_connection_id = $1, chunk_size = $2, chunk_overlap_percent = $3, reranker_model_id = $4, reranker_top_n = $5, \
			 reranker_min_score = $6, ocr_mode = $7, ocr_model_id = $8, ocr_system_prompt = $9, updated_at = NOW()",
		)
		.bind(next.default_connection_id)
		.bind(next.chunk_size)
		.bind(next.chunk_overlap_percent)
		.bind(next.reranker_model_id)
		.bind(next.reranker_top_n)
		.bind(next.reranker_min_score)
		.bind(next.ocr_mode)
		.bind(next.ocr_model_id)
		.bind(next.ocr_system_prompt)
		.execute(&mut **tx)
		.await?;
		Ok(true)
	}

	/// Refuses to change a setting that the configuration file sets. The settings page sends all of them, so equal ones
	/// pass.
	pub(super) async fn check_not_in_file(tx: &mut Transaction<'_, Postgres>, next: &Self) -> Result<(), RagError> {
		let stored = Self::lock(tx).await?;
		let changed = [
			("knowledge_storage", stored.default_connection_id != next.default_connection_id),
			(
				"knowledge_chunking",
				(stored.chunk_size, stored.chunk_overlap_percent) != (next.chunk_size, next.chunk_overlap_percent),
			),
			(
				"knowledge_reranker",
				(stored.reranker_model_id, stored.reranker_top_n, stored.reranker_min_score) != (next.reranker_model_id, next.reranker_top_n, next.reranker_min_score),
			),
			(
				"knowledge_document_reading",
				(stored.ocr_mode, stored.ocr_model_id, &stored.ocr_system_prompt) != (next.ocr_mode, next.ocr_model_id, &next.ocr_system_prompt),
			),
		];
		let changed: Vec<&str> = changed.into_iter().filter(|(_, is_changed)| *is_changed).map(|(key, _)| key).collect();
		if ConfigFileEntries::manages_settings(&mut **tx, &changed).await? {
			return Err(RagError::ManagedByConfigFile);
		}
		Ok(())
	}

	pub(in crate::types) async fn lock(tx: &mut Transaction<'_, Postgres>) -> Result<Self, sqlx::Error> {
		sqlx::query("SELECT 1 FROM rag_config FOR UPDATE").execute(&mut **tx).await?;
		Self::read(&mut **tx).await
	}

	/// The settings as stored.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn read(executor: impl PgExecutor<'_>) -> Result<Self, sqlx::Error> {
		sqlx::query_as(
			"SELECT reranker_model_id, reranker_top_n, reranker_min_score, default_connection_id, chunk_size, chunk_overlap_percent, ocr_mode, ocr_model_id, \
			 ocr_system_prompt FROM rag_config",
		)
		.fetch_one(executor)
		.await
	}
}

impl RagConnection {
	/// Every connection, locked until the transaction ends.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_all(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as("SELECT * FROM rag_connections ORDER BY created_at, id FOR UPDATE").fetch_all(&mut **tx).await
	}

	/// Whether the connection already is what the file describes, apart from its model.
	#[must_use]
	pub fn matches(&self, wanted: &SaveConnectionRequest) -> bool {
		let secret = self.secret.as_deref().map(decrypt_api_key).transpose();
		self.name == wanted.name && self.url.as_deref() == wanted.url() && secret.is_ok_and(|secret| secret == wanted.secret)
	}

	/// Creates the connection of the file, or changes the one in `known`. Its model follows once it exists.
	///
	/// # Errors
	/// Returns `ConnectionHasDocuments` when the address of stored documents would change, or a database error.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, known: Option<&Self>, wanted: &SaveConnectionRequest) -> Result<Uuid, RagError> {
		if let Some(known) = known
			&& known.mode == ConnectionMode::Managed
			&& known.url.as_deref() != wanted.url()
			&& known.stores_documents(tx).await?
		{
			return Err(RagError::ConnectionHasDocuments);
		}
		let connection: Self = sqlx::query_as(
			"INSERT INTO rag_connections (id, name, kind, mode, url, secret) VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6) \
			 ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, url = EXCLUDED.url, secret = EXCLUDED.secret, updated_at = NOW() RETURNING *",
		)
		.bind(known.map(|known| known.id))
		.bind(&wanted.name)
		.bind(wanted.kind)
		.bind(wanted.mode)
		.bind(wanted.url())
		.bind(super::repository::protect(wanted.secret.as_deref())?)
		.fetch_one(&mut **tx)
		.await?;
		connection.make_default_if_none(tx).await?;
		super::forget_pool(&connection.id);
		Ok(connection.id)
	}

	/// Gives the connection the model of the file. Another one makes every stored document be indexed again, billed to who
	/// uploaded it.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_embedding(tx: &mut Transaction<'_, Postgres>, id: &Uuid, embedding: &EmbeddingSettings, vector_size: u32) -> Result<StoredEmbedding, RagError> {
		let stored: Self = sqlx::query_as("SELECT * FROM rag_connections WHERE id = $1 FOR UPDATE").bind(id).fetch_one(&mut **tx).await?;
		let vector_size = i32::try_from(vector_size).map_err(|_| RagError::InvalidDimensions)?;
		if stored.embedding_settings().as_ref() == Some(embedding) && stored.vector_size == Some(vector_size) {
			return Ok(StoredEmbedding::Unchanged);
		}
		let refused = Self::conflicting_knowledge_bases(tx, id, &embedding.model_id).await?;
		if !refused.is_empty() {
			return Ok(StoredEmbedding::Refused(refused));
		}
		let connection: Self = sqlx::query_as(
			"UPDATE rag_connections SET embedding_model_id = $2, dimensions = $3, vector_size = $4, index_generation = index_generation + 1, updated_at = NOW() \
			 WHERE id = $1 RETURNING *",
		)
		.bind(id)
		.bind(embedding.model_id)
		.bind(embedding.dimensions.and_then(|dimensions| i32::try_from(dimensions).ok()))
		.bind(vector_size)
		.fetch_one(&mut **tx)
		.await?;
		connection.queue_reindex(tx, None).await?;
		Ok(StoredEmbedding::Changed)
	}

	/// Refuses a change while the configuration file manages the connection.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid) -> Result<(), RagError> {
		if ConfigFileEntries::manages(connection, EntityKind::KnowledgeConnection, &[*id]).await? {
			return Err(RagError::ManagedByConfigFile);
		}
		Ok(())
	}
}

impl KnowledgeBase {
	/// The knowledge bases that belong to no user or team, locked until the transaction ends.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_shared(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<StoredKnowledgeBase>, sqlx::Error> {
		sqlx::query("SELECT 1 FROM knowledge_bases WHERE scope = 'installation' AND deleted_at IS NULL FOR UPDATE")
			.execute(&mut **tx)
			.await?;
		Self::list_stored(&mut **tx).await
	}

	/// The knowledge bases that belong to no user or team.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn list_stored(executor: impl PgExecutor<'_>) -> Result<Vec<StoredKnowledgeBase>, sqlx::Error> {
		sqlx::query_as(
			"SELECT id, name, description, connection_id, search_language, view FROM knowledge_bases \
			 WHERE scope = 'installation' AND deleted_at IS NULL ORDER BY created_at, id",
		)
		.fetch_all(executor)
		.await
	}

	/// Creates the knowledge base of the file, or changes the one with this ID.
	///
	/// # Errors
	/// Returns a database error when a write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, known: Option<&StoredKnowledgeBase>, wanted: &ManagedKnowledgeBase, connection_id: &Uuid) -> Result<Uuid, sqlx::Error> {
		let id: Uuid = sqlx::query_scalar(
			"INSERT INTO knowledge_bases (id, name, description, connection_id, scope, search_language, view) \
			 VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, 'installation', $5, $6) \
			 ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, connection_id = EXCLUDED.connection_id, \
			 search_language = EXCLUDED.search_language, view = EXCLUDED.view, updated_at = NOW() RETURNING id",
		)
		.bind(known.map(|known| known.id))
		.bind(&wanted.name)
		.bind(&wanted.description)
		.bind(connection_id)
		.bind(&wanted.search_language)
		.bind(wanted.view.as_ref().map(Json))
		.fetch_one(&mut **tx)
		.await?;
		if known.is_some_and(|known| known.search_language != wanted.search_language) {
			Self::index_words(tx, &id, &wanted.search_language).await?;
		}
		Ok(id)
	}

	/// Gives the source of a knowledge base of the file its embedding model. Returns whether it is new.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn store_managed_embedding(tx: &mut Transaction<'_, Postgres>, id: &Uuid, model_id: &Uuid) -> Result<bool, sqlx::Error> {
		let result = sqlx::query(
			"UPDATE knowledge_bases SET view = jsonb_set(view, '{embedding,model_id}', to_jsonb($2::uuid)), updated_at = NOW() \
			 WHERE id = $1 AND view->'embedding'->>'model_id' IS DISTINCT FROM $2::text",
		)
		.bind(id)
		.bind(model_id)
		.execute(&mut **tx)
		.await?;
		Ok(result.rows_affected() > 0)
	}

	/// Makes these the only ones who can use the knowledge base. Returns whether that is new.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_sharing(tx: &mut Transaction<'_, Postgres>, id: &Uuid, wanted: &ManagedSharing) -> Result<bool, sqlx::Error> {
		let everyone: bool = sqlx::query_scalar("SELECT shared_with_everyone FROM knowledge_bases WHERE id = $1 FOR UPDATE").bind(id).fetch_one(&mut **tx).await?;
		let stored: Vec<KnowledgeShare> = sqlx::query_as(
			"SELECT CASE WHEN team_id IS NOT NULL THEN 'team' WHEN role_id IS NOT NULL THEN 'role' ELSE 'user' END AS kind, COALESCE(team_id, role_id, user_id) AS id, \
			 role = 'editor' AS is_editor FROM knowledge_base_shares WHERE knowledge_base_id = $1",
		)
		.bind(id)
		.fetch_all(&mut **tx)
		.await?;
		if everyone == wanted.everyone && stored.into_iter().collect::<BTreeSet<_>>() == wanted.shares {
			return Ok(false);
		}
		sqlx::query("UPDATE knowledge_bases SET shared_with_everyone = $2, updated_at = NOW() WHERE id = $1")
			.bind(id)
			.bind(wanted.everyone)
			.execute(&mut **tx)
			.await?;
		sqlx::query("DELETE FROM knowledge_base_shares WHERE knowledge_base_id = $1").bind(id).execute(&mut **tx).await?;
		for share in &wanted.shares {
			sqlx::query(
				"INSERT INTO knowledge_base_shares (knowledge_base_id, team_id, role_id, role) \
				 VALUES ($1, CASE WHEN $2 = 'team' THEN $3 END, CASE WHEN $2 = 'role' THEN $3 END, CASE WHEN $4 THEN 'editor' ELSE 'viewer' END)",
			)
			.bind(id)
			.bind(&share.kind)
			.bind(share.id)
			.bind(share.is_editor)
			.execute(&mut **tx)
			.await?;
		}
		Ok(true)
	}

	/// Lets only these models read the knowledge base. Returns whether that is new.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_models(tx: &mut Transaction<'_, Postgres>, id: &Uuid, wanted: &ModelTargets) -> Result<bool, RagError> {
		let stored = ModelTargets::load(&mut **tx, &[*id]).await?.remove(id).unwrap_or_default();
		if stored == *wanted {
			return Ok(false);
		}
		wanted.write(tx, id).await?;
		sqlx::query("UPDATE knowledge_bases SET updated_at = NOW() WHERE id = $1").bind(id).execute(&mut **tx).await?;
		Ok(true)
	}

	/// Refuses a change while the configuration file sets this part of the knowledge base.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid, part: KnowledgePart) -> Result<(), RagError> {
		if Self::is_in_file(connection, id, part).await? {
			return Err(RagError::ManagedByConfigFile);
		}
		Ok(())
	}

	pub(super) async fn is_in_file(executor: impl PgExecutor<'_>, id: &Uuid, part: KnowledgePart) -> Result<bool, sqlx::Error> {
		let parts = ConfigFileEntries::knowledge_parts(executor).await?;
		Ok(parts.get(id).is_some_and(|parts| parts.contains(&part)))
	}
}
