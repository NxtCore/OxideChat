//! Uploaded documents of managed knowledge bases, stored as `files` rows under the shared upload limits, and per-document "Limit access" labels.

use super::{
	DocumentStatus, KnowledgeActor, KnowledgeBase, ModelTargets, OcrPlan, RagConfig, RagConnection, RagDocumentResponse, RagDocumentTextResponse, RagError, VectorStore, check_embedding_allowed,
};
use crate::logging::AuditLog;
use crate::types::files::KNOWLEDGE_SOURCE;
use crate::types::{AssignmentKind, AssignmentTarget, AssignmentsResponse, AuditEntry, FileStorage, JobState, ReplaceAssignmentsRequest};
use crate::utils::extract::{self, DocumentKind, MAX_UPLOAD_BYTES};
use chrono::{DateTime, Utc};
use sqlx::PgPool;
use uuid::Uuid;

const AUDIT_TARGET: &str = "rag_document";

macro_rules! document_columns {
	() => {
		"d.id, d.knowledge_base_id, f.filename, f.mime_type, f.size_bytes, d.status, d.error, d.page_count, d.chunk_count, d.token_count, d.access,
		 (d.status = 'failed' AND (f.data IS NOT NULL OR f.text IS NOT NULL)) AS can_retry,
		 d.created_at, d.updated_at"
	};
}

/// A stored row of `rag_documents` with the name, type and size of its `files` row, without the file's bytes or text.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct RagDocument {
	pub id: Uuid,
	pub knowledge_base_id: Uuid,
	pub filename: String,
	pub mime_type: String,
	pub size_bytes: i64,
	pub status: DocumentStatus,
	pub error: Option<String>,
	pub page_count: Option<i32>,
	pub chunk_count: i32,
	pub token_count: i32,
	pub access: Option<Vec<String>>,
	pub can_retry: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

/// Internal labels representing `user_id` (`user:<id>`, `team:<id>`, `role:<id>`), loaded live from the database.
///
/// # Errors
///
/// Returns a database error when the query fails.
pub async fn user_identity_labels(pool: &PgPool, user_id: &Uuid) -> Result<Vec<String>, sqlx::Error> {
	let teams: Vec<Uuid> = sqlx::query_scalar("SELECT team_id FROM team_members WHERE user_id = $1")
		.bind(user_id)
		.fetch_all(pool)
		.await?;
	let roles: Vec<Uuid> = sqlx::query_scalar("SELECT role_id FROM user_roles WHERE user_id = $1")
		.bind(user_id)
		.fetch_all(pool)
		.await?;
	let mut labels = Vec::with_capacity(1 + teams.len() + roles.len());
	labels.push(format!("user:{user_id}"));
	for team in teams {
		labels.push(format!("team:{team}"));
	}
	for role in roles {
		labels.push(format!("role:{role}"));
	}
	labels.sort();
	labels.dedup();
	Ok(labels)
}

impl RagDocument {
	/// Target kinds accepted by per-document "Limit access".
	pub const ACCESS_KINDS: [AssignmentKind; 3] = [AssignmentKind::Team, AssignmentKind::Role, AssignmentKind::User];

	/// The documents `actor` may see in a managed knowledge base: editors see all, everyone else those their labels grant.
	///
	/// # Errors
	///
	/// Returns `NotManaged`, `Forbidden` for a base the actor may neither search nor edit, or a database error.
	pub async fn visible_to(pool: &PgPool, actor: &KnowledgeActor, base: &KnowledgeBase) -> Result<Vec<Self>, RagError> {
		check_readable(actor, base)?;
		let labels = if actor.can_edit(base) { None } else { Some(user_identity_labels(pool, &actor.user_id).await?) };
		Ok(Self::list(pool, &base.id, labels.as_deref()).await?)
	}

	/// Lists documents of a managed knowledge base that are not being deleted, newest first; with `labels`, only those the labels grant.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn list(pool: &PgPool, knowledge_base_id: &Uuid, labels: Option<&[String]>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Self>(concat!(
			"SELECT ",
			document_columns!(),
			" FROM rag_documents d JOIN files f ON f.id = d.file_id
			 WHERE d.knowledge_base_id = $1 AND d.status <> 'deleting' AND ($2::text[] IS NULL OR d.access IS NULL OR d.access && $2)
			 ORDER BY d.created_at DESC, d.id DESC"
		))
		.bind(knowledge_base_id)
		.bind(labels)
		.fetch_all(pool)
		.await
	}

	/// The extracted text of a document `actor` may see, under the rule of [`Self::visible_to`].
	///
	/// # Errors
	///
	/// Returns `NotManaged`, `Forbidden` like [`Self::visible_to`], `NotFound` for a missing document or one the actor's labels do not grant, or a database error.
	pub async fn text(pool: &PgPool, actor: &KnowledgeActor, base: &KnowledgeBase, document_id: &Uuid) -> Result<RagDocumentTextResponse, RagError> {
		check_readable(actor, base)?;
		let labels = if actor.can_edit(base) { None } else { Some(user_identity_labels(pool, &actor.user_id).await?) };
		sqlx::query_as::<_, RagDocumentTextResponse>(
			"SELECT f.filename, f.text FROM rag_documents d JOIN files f ON f.id = d.file_id
			 WHERE d.knowledge_base_id = $1 AND d.id = $2 AND d.status <> 'deleting' AND ($3::text[] IS NULL OR d.access IS NULL OR d.access && $3)",
		)
		.bind(base.id)
		.bind(document_id)
		.bind(labels)
		.fetch_optional(pool)
		.await?
		.ok_or(RagError::NotFound)
	}

	/// Loads one document of a managed knowledge base.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn find(pool: &PgPool, knowledge_base_id: &Uuid, document_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Self>(concat!(
			"SELECT ",
			document_columns!(),
			" FROM rag_documents d JOIN files f ON f.id = d.file_id WHERE d.knowledge_base_id = $1 AND d.id = $2"
		))
		.bind(knowledge_base_id)
		.bind(document_id)
		.fetch_optional(pool)
		.await
	}

	/// Stores the uploaded file for background extraction, chunking and embedding after checking type, size, the shared upload limits and model access.
	///
	/// # Errors
	///
	/// Returns validation, permission, quota, rate-limit or database errors.
	pub async fn upload(state: &JobState, actor: &KnowledgeActor, base: &KnowledgeBase, filename: &str, bytes: &[u8]) -> Result<Self, RagError> {
		if !base.is_managed() {
			return Err(RagError::NotManaged);
		}
		if !actor.can_edit(base) {
			return Err(RagError::Forbidden);
		}
		let filename = sanitize_filename(filename)?;
		if bytes.is_empty() {
			return Err(RagError::EmptyFile);
		}
		if bytes.len() > MAX_UPLOAD_BYTES {
			return Err(RagError::FileTooLarge);
		}
		let detected = DocumentKind::detect(filename, bytes).map(DocumentKind::mime_type);
		let mime_type = detected.or_else(|| extract::image_mime(filename, bytes)).ok_or(RagError::UnsupportedFile)?;
		let connection = RagConnection::find(&state.db, &base.connection_id).await?.ok_or(RagError::NotFound)?;
		let embedding = connection.embedding_settings().ok_or(RagError::ConnectionNotReady)?;
		if connection.vector_size.is_none() {
			return Err(RagError::ConnectionNotReady);
		}
		let targets = ModelTargets::load(&state.db, &[base.id]).await?.remove(&base.id).unwrap_or_default();
		check_embedding_allowed(&state.db, &targets, &embedding.model_id).await?;
		if detected.is_none() {
			let config = RagConfig::get(&state.db).await?;
			if OcrPlan::load(&state.db, &config, &targets).await?.is_none() {
				return Err(RagError::OcrUnavailable);
			}
		}

		let size = i64::try_from(bytes.len()).unwrap_or(i64::MAX);
		let mut tx = FileStorage::begin_store(&state.db, &actor.user_id, bytes.len()).await?;
		let live: Option<Uuid> = sqlx::query_scalar("SELECT id FROM knowledge_bases WHERE id = $1 AND deleted_at IS NULL FOR SHARE")
			.bind(base.id)
			.fetch_optional(&mut *tx)
			.await?;
		if live.is_none() {
			return Err(RagError::NotFound);
		}
		let file_id: Uuid = sqlx::query_scalar(
			"INSERT INTO files (user_id, kind, source, filename, mime_type, size_bytes, data) VALUES ($1, 'document', $2, $3, $4, $5, $6) RETURNING id",
		)
		.bind(actor.user_id)
		.bind(KNOWLEDGE_SOURCE)
		.bind(filename)
		.bind(mime_type)
		.bind(size)
		.bind(bytes)
		.fetch_one(&mut *tx)
		.await?;
		let doc = sqlx::query_as::<_, Self>(concat!(
			"WITH d AS (INSERT INTO rag_documents (knowledge_base_id, file_id, index_generation) VALUES ($1, $2, $3) RETURNING *) SELECT ",
			document_columns!(),
			" FROM d JOIN files f ON f.id = d.file_id"
		))
		.bind(base.id)
		.bind(file_id)
		.bind(connection.index_generation)
		.fetch_one(&mut *tx)
		.await?;
		AuditLog::write(
			&mut tx,
			AuditEntry {
				event: "rag_document_uploaded",
				actor_id: &actor.user_id,
				target_type: AUDIT_TARGET,
				target_id: &doc.id,
				metadata: serde_json::json!({ "knowledge_base_id": base.id, "filename": filename, "size_bytes": size }),
			},
		)
		.await?;
		tx.commit().await?;
		state.rag_ingest_notify.notify_one();
		Ok(doc)
	}

	/// Marks a document `deleting` so the worker removes its vectors from the vector store before deleting the row.
	///
	/// # Errors
	///
	/// Returns `NotManaged`, `Forbidden`, `NotFound` or a database error.
	pub async fn mark_deleting(state: &JobState, actor: &KnowledgeActor, base: &KnowledgeBase, document_id: &Uuid) -> Result<(), RagError> {
		if !base.is_managed() {
			return Err(RagError::NotManaged);
		}
		if !actor.can_edit(base) {
			return Err(RagError::Forbidden);
		}
		let mut tx = state.db.begin().await?;
		let filename: Option<String> = sqlx::query_scalar(
			"UPDATE rag_documents SET status = 'deleting', locked_at = NULL, updated_at = NOW()
			 WHERE id = $1 AND knowledge_base_id = $2
			 RETURNING (SELECT filename FROM files WHERE id = rag_documents.file_id)",
		)
		.bind(document_id)
		.bind(base.id)
		.fetch_optional(&mut *tx)
		.await?;
		let Some(filename) = filename else {
			return Err(RagError::NotFound);
		};
		AuditLog::write(
			&mut tx,
			AuditEntry {
				event: "rag_document_deleted",
				actor_id: &actor.user_id,
				target_type: AUDIT_TARGET,
				target_id: document_id,
				metadata: serde_json::json!({ "knowledge_base_id": base.id, "filename": filename }),
			},
		)
		.await?;
		tx.commit().await?;
		state.rag_ingest_notify.notify_one();
		Ok(())
	}

	/// Re-queues a failed document whose original bytes or extracted text are still stored.
	///
	/// # Errors
	///
	/// Returns `NotManaged`, `Forbidden`, `NotFound`, `CannotRetry` or a database error.
	pub async fn retry(state: &JobState, actor: &KnowledgeActor, base: &KnowledgeBase, document_id: &Uuid) -> Result<Self, RagError> {
		if !base.is_managed() {
			return Err(RagError::NotManaged);
		}
		if !actor.can_edit(base) {
			return Err(RagError::Forbidden);
		}
		let existing = Self::find(&state.db, &base.id, document_id).await?.ok_or(RagError::NotFound)?;
		if !existing.can_retry {
			return Err(RagError::CannotRetry);
		}
		let updated = sqlx::query(
			"UPDATE rag_documents d SET status = 'pending', error = NULL, locked_at = NULL, updated_at = NOW()
			 FROM files f
			 WHERE d.id = $1 AND d.knowledge_base_id = $2 AND d.status = 'failed' AND f.id = d.file_id AND (f.data IS NOT NULL OR f.text IS NOT NULL)",
		)
		.bind(document_id)
		.bind(base.id)
		.execute(&state.db)
		.await?;
		if updated.rows_affected() == 0 {
			return Err(RagError::CannotRetry);
		}
		state.rag_ingest_notify.notify_one();
		Self::find(&state.db, &base.id, document_id).await?.ok_or(RagError::NotFound)
	}

	/// Per-document "Limit access" targets in the shared assignment shape; empty means inheriting the knowledge base.
	///
	/// # Errors
	///
	/// Returns `NotManaged`, `Forbidden`, `NotFound` or a database error.
	pub async fn assignments(pool: &PgPool, actor: &KnowledgeActor, base: &KnowledgeBase, document_id: &Uuid) -> Result<AssignmentsResponse, RagError> {
		if !base.is_managed() {
			return Err(RagError::NotManaged);
		}
		if !actor.can_edit(base) {
			return Err(RagError::Forbidden);
		}
		let doc = Self::find(pool, &base.id, document_id).await?.ok_or(RagError::NotFound)?;
		let targets = decode_access_targets(pool, doc.access.as_deref().unwrap_or(&[])).await?;
		Ok(AssignmentsResponse {
			kinds: Self::ACCESS_KINDS.to_vec(),
			single: false,
			roles: Vec::new(),
			targets,
		})
	}

	/// Replaces a document's access list on `rag_documents`, `rag_chunks` and the managed pgvector store.
	///
	/// An empty target list resets `access` to `NULL` so the document inherits the knowledge base's sharing again.
	///
	/// # Errors
	///
	/// Returns `NotManaged`, `Forbidden`, `NotFound`, `InvalidAssignment`, `Store` or a database error.
	pub async fn replace_assignments(
		state: &JobState,
		actor: &KnowledgeActor,
		base: &KnowledgeBase,
		document_id: &Uuid,
		request: &ReplaceAssignmentsRequest,
	) -> Result<(), RagError> {
		if !base.is_managed() {
			return Err(RagError::NotManaged);
		}
		if !actor.can_edit(base) {
			return Err(RagError::Forbidden);
		}
		if !request.is_valid_for(&Self::ACCESS_KINDS) {
			return Err(RagError::InvalidAssignment);
		}
		let users = request.ids(AssignmentKind::User);
		let teams = request.ids(AssignmentKind::Team);
		let roles = request.ids(AssignmentKind::Role);
		validate_targets_exist(&state.db, &users, &teams, &roles).await?;
		let labels = encode_access_labels(&users, &teams, &roles);
		Self::store_access(state, actor, base, document_id, &labels).await
	}

	async fn store_access(state: &JobState, actor: &KnowledgeActor, base: &KnowledgeBase, document_id: &Uuid, labels: &[String]) -> Result<(), RagError> {
		let stored: Option<&[String]> = (!labels.is_empty()).then_some(labels);
		let connection = RagConnection::find(&state.db, &base.connection_id).await?.ok_or(RagError::NotFound)?;
		let env_url = RagConfig::get(&state.db).await?.env_url_for(&connection);
		let store = VectorStore::connect(&connection, &state.db, env_url.as_deref()).await?;

		let mut tx = state.db.begin().await?;
		let filename: Option<String> = sqlx::query_scalar(
			"UPDATE rag_documents SET access = $3, updated_at = NOW()
			 WHERE id = $1 AND knowledge_base_id = $2 AND status <> 'deleting'
			 RETURNING (SELECT filename FROM files WHERE id = rag_documents.file_id)",
		)
		.bind(document_id)
		.bind(base.id)
		.bind(stored)
		.fetch_optional(&mut *tx)
		.await?;
		let Some(filename) = filename else {
			return Err(RagError::NotFound);
		};
		sqlx::query("UPDATE rag_chunks SET access = $2 WHERE document_id = $1")
			.bind(document_id)
			.bind(stored)
			.execute(&mut *tx)
			.await?;
		AuditLog::write(
			&mut tx,
			AuditEntry {
				event: "rag_document_access_updated",
				actor_id: &actor.user_id,
				target_type: AUDIT_TARGET,
				target_id: document_id,
				metadata: serde_json::json!({ "knowledge_base_id": base.id, "filename": filename, "restricted": stored.is_some(), "labels": labels }),
			},
		)
		.await?;
		store.update_managed_access(&connection.id, document_id, stored).await?;
		tx.commit().await?;
		reapply_access(&store, &connection.id, document_id, stored).await;
		Ok(())
	}

	/// Public DTO for the Documents tab.
	#[must_use]
	pub fn to_response(&self) -> RagDocumentResponse {
		RagDocumentResponse {
			id: self.id,
			knowledge_base_id: self.knowledge_base_id,
			filename: self.filename.clone(),
			mime_type: self.mime_type.clone(),
			size_bytes: self.size_bytes,
			status: self.status,
			error: self.error.clone(),
			page_count: self.page_count,
			chunk_count: self.chunk_count,
			token_count: self.token_count,
			access_restricted: self.access.is_some(),
			can_retry: self.can_retry,
			created_at: self.created_at,
			updated_at: self.updated_at,
		}
	}
}

async fn reapply_access(store: &VectorStore<'_>, connection_id: &Uuid, document_id: &Uuid, access: Option<&[String]>) {
	if let Err(error) = store.update_managed_access(connection_id, document_id, access).await {
		tracing::warn!(%document_id, ?error, "document access could not be applied again after commit");
	}
}

fn sanitize_filename(raw: &str) -> Result<&str, RagError> {
	let name = raw.trim();
	if name.is_empty() || name.chars().count() > 255 || name.contains(['/', '\\', '\0']) {
		return Err(RagError::InvalidFilename);
	}
	Ok(name)
}

fn check_readable(actor: &KnowledgeActor, base: &KnowledgeBase) -> Result<(), RagError> {
	if !base.is_managed() {
		return Err(RagError::NotManaged);
	}
	if !actor.can_search(base) && !actor.can_edit(base) {
		return Err(RagError::Forbidden);
	}
	Ok(())
}

async fn validate_targets_exist(pool: &PgPool, users: &[Uuid], teams: &[Uuid], roles: &[Uuid]) -> Result<(), RagError> {
	if !users.is_empty() {
		let found: i64 = sqlx::query_scalar("SELECT COUNT(*)::bigint FROM users WHERE id = ANY($1)").bind(users).fetch_one(pool).await?;
		if usize::try_from(found).unwrap_or(0) != users.len() {
			return Err(RagError::InvalidAssignment);
		}
	}
	if !teams.is_empty() {
		let found: i64 = sqlx::query_scalar("SELECT COUNT(*)::bigint FROM teams WHERE id = ANY($1)").bind(teams).fetch_one(pool).await?;
		if usize::try_from(found).unwrap_or(0) != teams.len() {
			return Err(RagError::InvalidAssignment);
		}
	}
	if !roles.is_empty() {
		let found: i64 = sqlx::query_scalar("SELECT COUNT(*)::bigint FROM roles WHERE id = ANY($1)").bind(roles).fetch_one(pool).await?;
		if usize::try_from(found).unwrap_or(0) != roles.len() {
			return Err(RagError::InvalidAssignment);
		}
	}
	Ok(())
}

/// Encodes user, team and role IDs into canonical `user:<id>`, `team:<id>`, `role:<id>` labels.
#[must_use]
pub fn encode_access_labels(users: &[Uuid], teams: &[Uuid], roles: &[Uuid]) -> Vec<String> {
	let mut labels = Vec::with_capacity(users.len() + teams.len() + roles.len());
	for id in teams {
		labels.push(format!("team:{id}"));
	}
	for id in roles {
		labels.push(format!("role:{id}"));
	}
	for id in users {
		labels.push(format!("user:{id}"));
	}
	labels.sort();
	labels.dedup();
	labels
}

async fn decode_access_targets(pool: &PgPool, labels: &[String]) -> Result<Vec<AssignmentTarget>, sqlx::Error> {
	let mut team_ids = Vec::new();
	let mut role_ids = Vec::new();
	let mut user_ids = Vec::new();
	for label in labels {
		if let Some(id) = label.strip_prefix("team:").and_then(|value| Uuid::parse_str(value).ok()) {
			team_ids.push(id);
		} else if let Some(id) = label.strip_prefix("role:").and_then(|value| Uuid::parse_str(value).ok()) {
			role_ids.push(id);
		} else if let Some(id) = label.strip_prefix("user:").and_then(|value| Uuid::parse_str(value).ok()) {
			user_ids.push(id);
		}
	}
	let rows = sqlx::query_as::<_, (String, Uuid, String)>(
		"SELECT 'team', id, name::text FROM teams WHERE id = ANY($1)
		 UNION ALL SELECT 'role', id, name::text FROM roles WHERE id = ANY($2)
		 UNION ALL SELECT 'user', id, username::text FROM users WHERE id = ANY($3)
		 ORDER BY 1, 3",
	)
	.bind(&team_ids)
	.bind(&role_ids)
	.bind(&user_ids)
	.fetch_all(pool)
	.await?;
	Ok(rows
		.into_iter()
		.map(|(kind, id, label)| AssignmentTarget {
			kind: AssignmentKind::from_stored(&kind),
			id: Some(id),
			label,
			inherited: false,
			owner: false,
			role: None,
		})
		.collect())
}
