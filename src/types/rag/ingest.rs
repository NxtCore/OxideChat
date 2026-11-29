//! Background ingest and deletion worker for managed knowledge bases.

use super::{
	ChunkConfig, DocumentStatus, ManagedVector, ModelTargets, OcrBilling, OcrPlan, RagConfig, RagConnection, RagError, TextChunk, VectorStore, check_embedding_allowed, check_search_language, chunk_document,
	embed_batch, has_headings,
};
use crate::types::{FileError, FileStorage, JobState};
use crate::utils::extract::{self, DocumentKind};
use chrono::{DateTime, Utc};
use futures_util::FutureExt;
use sqlx::PgPool;
use std::panic::AssertUnwindSafe;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

const POLL_INTERVAL: Duration = Duration::from_secs(15);

const HEARTBEAT: Duration = Duration::from_secs(60);

const INGEST_TIMEOUT: Duration = Duration::from_secs(30 * 60);

#[derive(Debug, sqlx::FromRow)]
struct ClaimedDocument {
	id: Uuid,
	knowledge_base_id: Uuid,
	file_id: Uuid,
	filename: String,
	mime_type: String,
	text: Option<String>,
	source_bytes: Option<Vec<u8>>,
	index_generation: i32,
	locked_at: Option<DateTime<Utc>>,
	uploaded_by: Option<Uuid>,
	reindex_by: Option<Uuid>,
	connection_id: Uuid,
}

#[derive(Debug, sqlx::FromRow)]
struct DeletingDocument {
	id: Uuid,
	knowledge_base_id: Uuid,
	connection_id: Uuid,
}

#[derive(Debug, sqlx::FromRow)]
struct ExistingChunk {
	id: Uuid,
	heading_path: Option<String>,
	content: String,
	token_count: i32,
}

/// Runs one worker loop: drains pending/deleting work and sleeps until notified or [`POLL_INTERVAL`] elapses.
pub async fn rag_ingest_worker(state: Arc<JobState>) {
	loop {
		match process_one(&state).await {
			Ok(true) => continue,
			Ok(false) => {}
			Err(error) => {
				tracing::error!(%error, "[JOBS] RAG ingest worker error");
				tokio::time::sleep(Duration::from_secs(5)).await;
				continue;
			}
		}
		tokio::select! {
			() = state.rag_ingest_notify.notified() => {}
			() = tokio::time::sleep(POLL_INTERVAL) => {}
		}
	}
}

/// Performs stuck-job recovery, failed-upload byte cleanup, and processes at most one `deleting` or `pending` document.
///
/// Returns `true` when a document was processed so callers can loop until the queue is drained.
///
/// # Errors
///
/// Returns a database error when claiming or maintenance queries fail.
pub async fn process_one(state: &JobState) -> Result<bool, sqlx::Error> {
	reap_stuck_and_cleanup(&state.db).await?;
	if let Some(doc) = claim_deleting(&state.db).await? {
		process_deleting(state, &doc).await;
		return Ok(true);
	}
	if let Some(doc) = claim_pending(&state.db).await? {
		run_claimed(state, &doc).await;
		return Ok(true);
	}
	Ok(false)
}

async fn run_claimed(state: &JobState, doc: &ClaimedDocument) {
	let work = AssertUnwindSafe(tokio::time::timeout(INGEST_TIMEOUT, ingest_document(state, doc))).catch_unwind();
	tokio::pin!(work);
	let mut beat = tokio::time::interval(HEARTBEAT);
	let outcome = loop {
		tokio::select! {
			outcome = &mut work => break outcome,
			_ = beat.tick() => {
				let _ = heartbeat(&state.db, doc).await;
			}
		}
	};
	let Some(reason) = failure_reason(doc, outcome) else {
		return;
	};
	let _ = mark_failed(&state.db, doc, reason).await;
	drop_finished_generations(state, &doc.connection_id).await;
}

fn failure_reason(doc: &ClaimedDocument, outcome: std::thread::Result<Result<Result<(), &'static str>, tokio::time::error::Elapsed>>) -> Option<&'static str> {
	let (reason, aborted) = match outcome {
		Ok(Ok(Ok(()))) => return None,
		Ok(Ok(Err(reason))) => (reason, None),
		Ok(Err(_)) => ("timed_out", Some("timed out")),
		Err(_) => ("extract_failed", Some("panicked")),
	};
	if let Some(aborted) = aborted {
		tracing::error!(document_id = %doc.id, aborted, "[JOBS] RAG ingest aborted a document");
	}
	Some(reason)
}

async fn heartbeat(pool: &PgPool, doc: &ClaimedDocument) -> Result<(), sqlx::Error> {
	sqlx::query("UPDATE rag_documents SET updated_at = NOW() WHERE id = $1 AND status = 'processing' AND locked_at = $2")
		.bind(doc.id)
		.bind(doc.locked_at)
		.execute(pool)
		.await?;
	Ok(())
}

async fn reap_stuck_and_cleanup(pool: &PgPool) -> Result<(), sqlx::Error> {
	sqlx::query(
		"UPDATE rag_documents SET status = 'pending', locked_at = NULL, updated_at = NOW()
		 WHERE status = 'processing' AND updated_at < NOW() - INTERVAL '10 minutes'",
	)
	.execute(pool)
	.await?;
	sqlx::query(
		"UPDATE rag_documents SET locked_at = NULL, updated_at = NOW()
		 WHERE status = 'deleting' AND locked_at < NOW() - INTERVAL '10 minutes'",
	)
	.execute(pool)
	.await?;
	sqlx::query(
		"UPDATE files f SET data = NULL
		 FROM rag_documents d
		 WHERE d.file_id = f.id AND d.status = 'failed' AND f.data IS NOT NULL AND d.updated_at < NOW() - INTERVAL '7 days'",
	)
	.execute(pool)
	.await?;
	Ok(())
}

async fn claim_deleting(pool: &PgPool) -> Result<Option<DeletingDocument>, sqlx::Error> {
	let mut tx = pool.begin().await?;
	let row: Option<DeletingDocument> = sqlx::query_as(
		"SELECT d.id, d.knowledge_base_id, kb.connection_id
		 FROM rag_documents d
		 JOIN knowledge_bases kb ON kb.id = d.knowledge_base_id
		 WHERE d.status = 'deleting' AND d.locked_at IS NULL
		 ORDER BY d.updated_at ASC, d.id ASC
		 LIMIT 1
		 FOR UPDATE OF d SKIP LOCKED",
	)
	.fetch_optional(&mut *tx)
	.await?;
	if let Some(doc) = &row {
		sqlx::query("UPDATE rag_documents SET locked_at = NOW() WHERE id = $1").bind(doc.id).execute(&mut *tx).await?;
	}
	tx.commit().await?;
	Ok(row)
}

async fn process_deleting(state: &JobState, doc: &DeletingDocument) {
	if let Err(error) = finish_deleting(state, doc).await {
		tracing::warn!(document_id = %doc.id, %error, "failed to finish deleting document; will retry");
	}
}

async fn finish_deleting(state: &JobState, doc: &DeletingDocument) -> Result<(), String> {
	delete_document_vectors(state, doc).await?;
	remove_deleted_document(&state.db, doc).await.map_err(|error| error.to_string())?;
	drop_finished_generations(state, &doc.connection_id).await;
	Ok(())
}

async fn delete_document_vectors(state: &JobState, doc: &DeletingDocument) -> Result<(), String> {
	let config = RagConfig::get(&state.db).await.map_err(|error| error.to_string())?;
	let Some(connection) = RagConnection::find(&state.db, &doc.connection_id).await.map_err(|error| error.to_string())? else {
		return Ok(());
	};
	let env_url = config.env_url_for(&connection);
	let store = VectorStore::connect(&connection, &state.db, env_url.as_deref())
		.await
		.map_err(|error| error.to_string())?;
	store
		.delete_managed_document(&connection.id, &doc.id)
		.await
		.map_err(|error| error.to_string())
}

async fn remove_deleted_document(pool: &PgPool, doc: &DeletingDocument) -> Result<(), sqlx::Error> {
	let mut tx = pool.begin().await?;
	let file_id: Option<Uuid> = sqlx::query_scalar("DELETE FROM rag_documents WHERE id = $1 RETURNING file_id")
		.bind(doc.id)
		.fetch_optional(&mut *tx)
		.await?;
	sqlx::query("DELETE FROM files WHERE id = $1").bind(file_id).execute(&mut *tx).await?;
	sqlx::query(
		"DELETE FROM knowledge_bases kb
		 WHERE kb.id = $1 AND kb.deleted_at IS NOT NULL
		   AND NOT EXISTS (SELECT 1 FROM rag_documents d WHERE d.knowledge_base_id = kb.id)",
	)
	.bind(doc.knowledge_base_id)
	.execute(&mut *tx)
	.await?;
	tx.commit().await
}

async fn claim_pending(pool: &PgPool) -> Result<Option<ClaimedDocument>, sqlx::Error> {
	let mut tx = pool.begin().await?;
	let mut row: Option<ClaimedDocument> = sqlx::query_as(
		"SELECT d.id, d.knowledge_base_id, d.file_id, f.filename, f.mime_type, f.text, f.data AS source_bytes, d.index_generation, d.locked_at,
		        f.user_id AS uploaded_by, d.reindex_by, kb.connection_id
		 FROM rag_documents d
		 JOIN files f ON f.id = d.file_id
		 JOIN knowledge_bases kb ON kb.id = d.knowledge_base_id
		 WHERE d.status = 'pending' AND kb.deleted_at IS NULL
		 ORDER BY d.created_at ASC, d.id ASC
		 LIMIT 1
		 FOR UPDATE OF d SKIP LOCKED",
	)
	.fetch_optional(&mut *tx)
	.await?;
	if let Some(doc) = &mut row {
		let claimed: DateTime<Utc> =
			sqlx::query_scalar("UPDATE rag_documents SET status = 'processing', locked_at = NOW(), error = NULL, updated_at = NOW() WHERE id = $1 RETURNING locked_at")
				.bind(doc.id)
				.fetch_one(&mut *tx)
				.await?;
		doc.locked_at = Some(claimed);
	}
	tx.commit().await?;
	Ok(row)
}

struct IngestTarget<'a> {
	config: RagConfig,
	connection: RagConnection,
	embedding: super::EmbeddingSettings,
	billing_user: Uuid,
	store: VectorStore<'a>,
}

async fn prepare_ingest_target<'a>(state: &'a JobState, doc: &ClaimedDocument) -> Result<IngestTarget<'a>, &'static str> {
	let config = RagConfig::get(&state.db).await.map_err(|_| "store_failed")?;
	let connection = RagConnection::find(&state.db, &doc.connection_id)
		.await
		.map_err(|_| "store_failed")?
		.ok_or("connection_not_ready")?;
	let embedding = connection.embedding_settings().ok_or("connection_not_ready")?;
	let dimensions = connection.vector_size.and_then(|size| u32::try_from(size).ok()).ok_or("connection_not_ready")?;
	let targets = ModelTargets::load(&state.db, &[doc.knowledge_base_id])
		.await
		.map_err(|_| "store_failed")?
		.remove(&doc.knowledge_base_id)
		.unwrap_or_default();
	check_embedding_allowed(&state.db, &targets, &embedding.model_id)
		.await
		.map_err(|_| "embedding_model_not_allowed")?;
	let billing_user = doc.reindex_by.or(doc.uploaded_by).ok_or("embedding_failed")?;
	let env_url = config.env_url_for(&connection);
	let store = VectorStore::connect(&connection, &state.db, env_url.as_deref()).await.map_err(|_| "store_failed")?;
	store
		.ensure_managed(&connection.id, connection.index_generation, dimensions)
		.await
		.map_err(|_| "store_failed")?;
	Ok(IngestTarget {
		config,
		connection,
		embedding,
		billing_user,
		store,
	})
}

async fn ingest_document(state: &JobState, doc: &ClaimedDocument) -> Result<(), &'static str> {
	let target = prepare_ingest_target(state, doc).await?;
	let existing_chunks = load_existing_chunks(&state.db, &doc.id).await.map_err(|_| "store_failed")?;
	if doc.source_bytes.is_none() && doc.index_generation < target.connection.index_generation && !existing_chunks.is_empty() {
		let ctx = ReindexContext {
			doc,
			connection: &target.connection,
			store: &target.store,
			billing_user: &target.billing_user,
		};
		reindex_existing_chunks(state, &ctx, &existing_chunks).await?;
	} else {
		index_fresh_document(state, doc, &target).await?;
	}
	drop_finished_generations(state, &target.connection.id).await;
	Ok(())
}

async fn index_fresh_document(state: &JobState, doc: &ClaimedDocument, target: &IngestTarget<'_>) -> Result<(), &'static str> {
	let text = extract_or_reuse_text(state, doc, target).await?;
	let config = ChunkConfig {
		headings: has_headings(&doc.filename, &doc.mime_type),
		pages: doc.mime_type == DocumentKind::Pdf.mime_type(),
		..target.config.chunk_config()
	};
	let chunks = chunk_document(&text, config);
	if chunks.is_empty() {
		return Err("empty");
	}
	let inputs: Vec<String> = chunks.iter().map(|chunk| chunk.embed_text(&doc.filename)).collect();
	let vectors = embed_batch(state, &target.billing_user, &target.embedding, &inputs, "rag_ingest")
		.await
		.map_err(rag_doc_error)?;
	let Some((chunk_ids, latest_access)) = store_chunks(&state.db, doc, &chunks).await.map_err(|_| "store_failed")? else {
		return Ok(());
	};
	let total_tokens: i32 = chunks.iter().map(|chunk| chunk.token_count).fold(0i32, i32::saturating_add);
	let chunk_count = i32::try_from(chunks.len()).unwrap_or(i32::MAX);
	let rows: Vec<ManagedVector> = chunk_ids
		.into_iter()
		.zip(vectors)
		.map(|(chunk_id, embedding)| ManagedVector {
			chunk_id,
			knowledge_base_id: doc.knowledge_base_id,
			document_id: doc.id,
			embedding,
		})
		.collect();
	let written = WrittenVectors {
		doc,
		connection: &target.connection,
		store: &target.store,
		chunk_count,
		token_count: total_tokens,
	};
	write_vectors(&state.db, &written, rows, latest_access).await
}

struct WrittenVectors<'a> {
	doc: &'a ClaimedDocument,
	connection: &'a RagConnection,
	store: &'a VectorStore<'a>,
	chunk_count: i32,
	token_count: i32,
}

async fn write_vectors(pool: &PgPool, target: &WrittenVectors<'_>, rows: Vec<ManagedVector>, access: Option<Vec<String>>) -> Result<(), &'static str> {
	target
		.store
		.upsert_managed(&target.connection.id, target.connection.index_generation, access.as_deref(), rows)
		.await
		.map_err(|_| "store_failed")?;
	let current: Option<(DocumentStatus, Option<Vec<String>>)> = sqlx::query_as("SELECT status, access FROM rag_documents WHERE id = $1")
		.bind(target.doc.id)
		.fetch_optional(pool)
		.await
		.map_err(|_| "store_failed")?;
	match current {
		None | Some((DocumentStatus::Deleting, _)) => {
			return target.store.delete_managed_document(&target.connection.id, &target.doc.id).await.map_err(|_| "store_failed");
		}
		Some((_, latest)) if latest != access => {
			target
				.store
				.update_managed_access(&target.connection.id, &target.doc.id, latest.as_deref())
				.await
				.map_err(|_| "store_failed")?;
		}
		Some(_) => {}
	}
	finalize_ready(pool, target).await.map_err(|_| "store_failed")
}

async fn extract_or_reuse_text(state: &JobState, doc: &ClaimedDocument, target: &IngestTarget<'_>) -> Result<String, &'static str> {
	let Some(bytes) = &doc.source_bytes else {
		return doc.text.clone().filter(|text| !text.trim().is_empty()).ok_or("empty");
	};
	let text = read_document(state, doc, target, bytes).await?;
	let pages = if doc.mime_type == DocumentKind::Pdf.mime_type() { extract::page_count(&text) } else { None };
	store_text(state, doc, &text, pages).await.map_err(|error| match error {
		FileError::QuotaExceeded => "quota_exceeded",
		_ => "store_failed",
	})?;
	Ok(text)
}

async fn read_document(state: &JobState, doc: &ClaimedDocument, target: &IngestTarget<'_>, bytes: &[u8]) -> Result<String, &'static str> {
	let plan = OcrPlan::load(&state.db, &target.config, &doc.knowledge_base_id).await.map_err(|_| "store_failed")?;
	let reader = plan.zip(doc.uploaded_by);
	if doc.mime_type.starts_with("image/") {
		let (plan, user_id) = reader.ok_or("ocr_unavailable")?;
		let text = plan.read_image(OcrBilling { state, user_id: &user_id }, &doc.mime_type, bytes).await.map_err(ocr_error)?;
		return extract::checked_text(&text).map_err(|error| error.reason());
	}
	let kind = DocumentKind::from_mime(&doc.mime_type).ok_or("extract_failed")?;
	let Some((plan, user_id)) = reader.filter(|_| kind == DocumentKind::Pdf) else {
		return extract::extract(kind, bytes).await.map_err(|error| error.reason());
	};
	read_pdf(&plan, OcrBilling { state, user_id: &user_id }, &doc.id, bytes).await
}

async fn read_pdf(plan: &OcrPlan, billing: OcrBilling<'_>, document_id: &Uuid, bytes: &[u8]) -> Result<String, &'static str> {
	let mut pages = extract::pdf_pages(bytes).await.map_err(|error| error.reason())?;
	let wanted = plan.pages_to_read(&pages);
	let (read, error) = if wanted.is_empty() { Default::default() } else { plan.read_pdf_pages(billing, bytes, &wanted).await };
	for (page, text) in read {
		let text = text.replace('\0', "");
		if !text.trim().is_empty()
			&& let Some(slot) = pages.get_mut(page.saturating_sub(1) as usize)
		{
			*slot = text;
		}
	}
	let failure = error.map(|error| {
		tracing::warn!(%document_id, %error, "[JOBS] OCR failed; keeping the extracted text");
		ocr_error(error)
	});
	match extract::checked_text(&extract::join_pages(&pages)) {
		Err(FileError::Empty) => Err(failure.unwrap_or("empty")),
		other => other.map_err(|error| error.reason()),
	}
}

fn ocr_error(error: RagError) -> &'static str {
	match error {
		RagError::BudgetExceeded => "budget_exceeded",
		RagError::OcrUnavailable => "ocr_unavailable",
		RagError::Database(_) => "store_failed",
		_ => "ocr_failed",
	}
}

async fn store_text(state: &JobState, doc: &ClaimedDocument, text: &str, pages: Option<i32>) -> Result<(), FileError> {
	let mut tx = match &doc.uploaded_by {
		Some(user_id) => FileStorage::begin_extracted(&state.db, user_id, &doc.file_id, text.len()).await?,
		None => state.db.begin().await?,
	};
	let claimed = sqlx::query("UPDATE rag_documents SET page_count = $2, updated_at = NOW() WHERE id = $1 AND locked_at = $3")
		.bind(doc.id)
		.bind(pages)
		.bind(doc.locked_at)
		.execute(&mut *tx)
		.await?;
	if claimed.rows_affected() == 0 {
		return Err(FileError::Storage("claim lost".to_owned()));
	}
	sqlx::query("UPDATE files SET text = $2, token_count = $3, data = NULL WHERE id = $1")
		.bind(doc.file_id)
		.bind(text)
		.bind(crate::types::estimate_tokens(text))
		.execute(&mut *tx)
		.await?;
	tx.commit().await?;
	Ok(())
}

async fn load_existing_chunks(pool: &PgPool, document_id: &Uuid) -> Result<Vec<ExistingChunk>, sqlx::Error> {
	sqlx::query_as("SELECT id, heading_path, content, token_count FROM rag_chunks WHERE document_id = $1 ORDER BY ordinal ASC")
		.bind(document_id)
		.fetch_all(pool)
		.await
}

struct ReindexContext<'a> {
	doc: &'a ClaimedDocument,
	connection: &'a RagConnection,
	store: &'a VectorStore<'a>,
	billing_user: &'a Uuid,
}

async fn reindex_existing_chunks(state: &JobState, ctx: &ReindexContext<'_>, chunks: &[ExistingChunk]) -> Result<(), &'static str> {
	let embedding = ctx.connection.embedding_settings().ok_or("connection_not_ready")?;
	let inputs: Vec<String> = chunks
		.iter()
		.map(|chunk| match &chunk.heading_path {
			Some(path) if !path.is_empty() => format!("{} › {path}\n\n{}", ctx.doc.filename, chunk.content),
			_ => format!("{}\n\n{}", ctx.doc.filename, chunk.content),
		})
		.collect();
	let vectors = embed_batch(state, ctx.billing_user, &embedding, &inputs, "rag_ingest").await.map_err(rag_doc_error)?;
	let current_access: Option<Option<Vec<String>>> = sqlx::query_scalar("SELECT access FROM rag_documents WHERE id = $1 AND status = 'processing' AND locked_at = $2")
		.bind(ctx.doc.id)
		.bind(ctx.doc.locked_at)
		.fetch_optional(&state.db)
		.await
		.map_err(|_| "store_failed")?;
	let Some(access) = current_access else {
		return Ok(());
	};
	let rows: Vec<ManagedVector> = chunks
		.iter()
		.zip(vectors)
		.map(|(chunk, embedding)| ManagedVector {
			chunk_id: chunk.id,
			knowledge_base_id: ctx.doc.knowledge_base_id,
			document_id: ctx.doc.id,
			embedding,
		})
		.collect();
	let written = WrittenVectors {
		doc: ctx.doc,
		connection: ctx.connection,
		store: ctx.store,
		chunk_count: i32::try_from(chunks.len()).unwrap_or(i32::MAX),
		token_count: chunks.iter().map(|chunk| chunk.token_count).fold(0i32, i32::saturating_add),
	};
	write_vectors(&state.db, &written, rows, access).await
}

async fn store_chunks(pool: &PgPool, doc: &ClaimedDocument, chunks: &[TextChunk]) -> Result<Option<(Vec<Uuid>, Option<Vec<String>>)>, sqlx::Error> {
	let mut tx = pool.begin().await?;
	let current: Option<(DocumentStatus, Option<Vec<String>>, String)> = sqlx::query_as(
		"SELECT d.status, d.access, kb.search_language
		 FROM rag_documents d JOIN knowledge_bases kb ON kb.id = d.knowledge_base_id
		 WHERE d.id = $1 AND d.locked_at = $2
		 FOR UPDATE OF d FOR SHARE OF kb",
	)
	.bind(doc.id)
	.bind(doc.locked_at)
	.fetch_optional(&mut *tx)
	.await?;
	let Some((DocumentStatus::Processing, access, language)) = current else {
		return Ok(None);
	};
	let language = check_search_language(&language).unwrap_or("simple");
	sqlx::query("DELETE FROM rag_chunks WHERE document_id = $1").bind(doc.id).execute(&mut *tx).await?;
	let ordinals: Vec<i32> = chunks.iter().map(|chunk| chunk.ordinal).collect();
	let headings: Vec<Option<&str>> = chunks.iter().map(|chunk| chunk.heading_path.as_deref()).collect();
	let pages: Vec<Option<i32>> = chunks.iter().map(|chunk| chunk.page).collect();
	let contents: Vec<&str> = chunks.iter().map(|chunk| chunk.content.as_str()).collect();
	let hashes: Vec<&str> = chunks.iter().map(|chunk| chunk.content_hash.as_str()).collect();
	let tokens: Vec<i32> = chunks.iter().map(|chunk| chunk.token_count).collect();
	let inserted: Vec<(i32, Uuid)> = sqlx::query_as(
		"INSERT INTO rag_chunks (document_id, knowledge_base_id, ordinal, heading_path, page, content, content_hash, token_count, search, access)
		 SELECT $1, $2, c.ordinal, c.heading_path, c.page, c.content, c.content_hash, c.token_count, to_tsvector($9::regconfig, c.content), $10
		 FROM UNNEST($3::int4[], $4::text[], $5::int4[], $6::text[], $7::text[], $8::int4[]) AS c(ordinal, heading_path, page, content, content_hash, token_count)
		 RETURNING ordinal, id",
	)
	.bind(doc.id)
	.bind(doc.knowledge_base_id)
	.bind(&ordinals)
	.bind(&headings)
	.bind(&pages)
	.bind(&contents)
	.bind(&hashes)
	.bind(&tokens)
	.bind(language)
	.bind(access.as_deref())
	.fetch_all(&mut *tx)
	.await?;
	tx.commit().await?;
	let by_ordinal: std::collections::HashMap<i32, Uuid> = inserted.into_iter().collect();
	let ids = ordinals.iter().filter_map(|ordinal| by_ordinal.get(ordinal).copied()).collect();
	Ok(Some((ids, access)))
}

async fn finalize_ready(pool: &PgPool, written: &WrittenVectors<'_>) -> Result<(), sqlx::Error> {
	sqlx::query(
		"UPDATE rag_documents
		 SET status = 'ready', chunk_count = $2, token_count = $3, index_generation = $4, reindex_by = NULL, locked_at = NULL, error = NULL, updated_at = NOW()
		 WHERE id = $1 AND status = 'processing' AND locked_at = $5",
	)
	.bind(written.doc.id)
	.bind(written.chunk_count)
	.bind(written.token_count)
	.bind(written.connection.index_generation)
	.bind(written.doc.locked_at)
	.execute(pool)
	.await?;
	Ok(())
}

async fn mark_failed(pool: &PgPool, doc: &ClaimedDocument, reason: &'static str) -> Result<(), sqlx::Error> {
	sqlx::query(
		"UPDATE rag_documents SET status = 'failed', error = $2, locked_at = NULL, updated_at = NOW()
		 WHERE id = $1 AND status = 'processing' AND locked_at = $3",
	)
	.bind(doc.id)
	.bind(reason)
	.bind(doc.locked_at)
	.execute(pool)
	.await?;
	Ok(())
}

async fn drop_finished_generations(state: &JobState, connection_id: &Uuid) {
	let Ok(Some(connection)) = RagConnection::find(&state.db, connection_id).await else {
		return;
	};
	if !matches!(connection.is_reindexing(&state.db).await, Ok(false)) {
		return;
	}
	let Ok(config) = RagConfig::get(&state.db).await else {
		return;
	};
	let env_url = config.env_url_for(&connection);
	if let Ok(store) = VectorStore::connect(&connection, &state.db, env_url.as_deref()).await {
		let _ = store.drop_old_managed_tables(&connection.id, connection.index_generation).await;
	}
}

fn rag_doc_error(error: RagError) -> &'static str {
	match error {
		RagError::BudgetExceeded => "budget_exceeded",
		RagError::EmbeddingModelNotAllowed => "embedding_model_not_allowed",
		RagError::ConnectionNotReady => "connection_not_ready",
		RagError::Store(_) => "store_failed",
		_ => "embedding_failed",
	}
}
