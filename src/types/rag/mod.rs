//! Knowledge (RAG): connections to vector stores and the models that index and rerank knowledge.

mod access;
pub mod chunker;
mod config_file;
mod documents;
mod ingest;
mod knowledge_bases;
mod model_access;
mod models;
mod ocr;
mod repository;
mod requests;
mod responses;
mod retrieval;
mod store;
mod view;

pub use access::*;
pub use chunker::{ChunkConfig, DEFAULT_CHUNK_TOKENS, DEFAULT_OVERLAP_PERCENT, TextChunk, chunk_document, has_headings};
#[cfg(test)]
pub use chunker::sha256_hex;
pub use config_file::*;
pub use documents::*;
pub use ingest::*;
pub use knowledge_bases::*;
pub use model_access::*;
pub use models::*;
pub use ocr::*;
pub use requests::*;
pub use responses::*;
pub use retrieval::*;
pub use store::*;
pub use view::*;

use serde::{Deserialize, Serialize};
use uuid::Uuid;

/// Overrides the address and password of the default managed connection.
pub const ENV_PGVECTOR_URL: &str = "RAG_PGVECTOR_URL";

/// Which vector store a connection talks to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ConnectionKind {
	Pgvector,
	Qdrant,
}

/// Whether `OxideChat` writes to a connection or only searches a collection another pipeline fills.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ConnectionMode {
	Managed,
	ReadOnly,
}

/// When uploads are read by the OCR model: never, only for PDF pages without text (and images), or for every PDF page.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum OcrMode {
	#[default]
	Off,
	Fallback,
	Always,
}

/// Who owns a managed knowledge base; external knowledge bases are always `installation`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum KnowledgeScope {
	Personal,
	Team,
	#[default]
	Installation,
}

/// Supported PostgreSQL full-text search configurations (`regconfig`) for managed knowledge bases.
pub const SEARCH_LANGUAGES: &[&str] = &[
	"simple", "english", "german", "french", "spanish", "italian", "portuguese", "dutch", "swedish", "norwegian", "danish", "finnish", "russian", "turkish",
	"hungarian", "romanian", "greek", "arabic", "indonesian", "irish", "lithuanian", "nepali", "serbian", "tamil", "yiddish",
];

/// Validates `language` against [`SEARCH_LANGUAGES`] and returns its canonical static name.
///
/// # Errors
///
/// Returns `RagError::InvalidLanguage` for any unsupported configuration name.
pub fn check_search_language(language: &str) -> Result<&'static str, RagError> {
	let lower = language.trim().to_ascii_lowercase();
	SEARCH_LANGUAGES.iter().copied().find(|known| *known == lower).ok_or(RagError::InvalidLanguage)
}

/// Lifecycle state of a managed document.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum DocumentStatus {
	Pending,
	Processing,
	Ready,
	Failed,
	Deleting,
}

/// A stored connection; `secret` is encrypted.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct RagConnection {
	pub id: Uuid,
	pub name: String,
	pub kind: ConnectionKind,
	pub mode: ConnectionMode,
	pub url: Option<String>,
	pub secret: Option<String>,
	pub embedding_model_id: Option<Uuid>,
	pub dimensions: Option<i32>,
	pub vector_size: Option<i32>,
	pub index_generation: i32,
}

/// The installation's knowledge settings (single row).
#[derive(Debug, Clone, PartialEq, sqlx::FromRow)]
pub struct RagConfig {
	pub reranker_model_id: Option<Uuid>,
	pub reranker_top_n: i32,
	pub reranker_min_score: Option<f64>,
	pub default_connection_id: Option<Uuid>,
	pub chunk_size: i32,
	pub chunk_overlap_percent: i32,
	pub ocr_mode: OcrMode,
	pub ocr_model_id: Option<Uuid>,
	/// `None` uses [`DEFAULT_OCR_PROMPT`].
	pub ocr_system_prompt: Option<String>,
}

/// Why knowledge settings or a connection could not be saved; `reason()` is translated as `rag.error.<reason>`.
#[derive(Debug, thiserror::Error)]
pub enum RagError {
	#[error("invalid name")]
	InvalidName,
	#[error("invalid url")]
	InvalidUrl,
	#[error("the url contains a password")]
	UrlHasPassword,
	#[error("the connection needs a url")]
	UrlRequired,
	#[error("managed connections must use pgvector")]
	ManagedNeedsPgvector,
	#[error("API keys are only sent over https")]
	InsecureSecret,
	#[error("read-only connections have no embedding model")]
	ReadOnlyHasModel,
	#[error("invalid dimensions")]
	InvalidDimensions,
	#[error("not an embedding model")]
	NotEmbeddingModel,
	#[error("not a reranking model")]
	NotRerankingModel,
	#[error("not an OCR model or a chat model that reads images")]
	NotOcrModel,
	#[error("document reading needs a model")]
	OcrModelRequired,
	#[error("invalid document reading instructions")]
	InvalidOcrPrompt,
	#[error("images can only be read while document reading is set up and allowed")]
	OcrUnavailable,
	#[error("document reading failed: {0}")]
	OcrFailed(String),
	#[error("the model or its provider is missing or disabled")]
	ModelUnavailable,
	#[error("the test embedding failed: {0}")]
	EmbeddingFailed(String),
	#[error("the model returned vectors of another size")]
	DimensionsMismatch,
	#[error("the budget is used up")]
	BudgetExceeded,
	#[error("the default connection must be managed")]
	DefaultNotManaged,
	#[error("invalid top_n")]
	InvalidTopN,
	#[error("invalid collection")]
	InvalidCollection,
	#[error("invalid field")]
	InvalidField,
	#[error("invalid filter")]
	InvalidFilter,
	#[error("knowledge bases of this kind need a read-only connection")]
	NotReadOnly,
	#[error("the collection has no vector of that name")]
	VectorNotFound,
	#[error("the model's vectors do not have the collection's size")]
	CollectionDimensionsMismatch,
	#[error("the vector store could not be read: {0}")]
	Store(#[from] StoreError),
	#[error("knowledge bases still use the connection")]
	ConnectionInUse,
	#[error("invalid assignment")]
	InvalidAssignment,
	#[error("invalid query")]
	InvalidQuery,
	#[error("invalid access label")]
	InvalidLabel,
	#[error("invalid model access")]
	InvalidModelAccess,
	#[error("the model access does not allow the embedding model")]
	EmbeddingModelNotAllowed,
	#[error("upstream providers need a routing provider")]
	UpstreamNeedsProvider,
	#[error("invalid description")]
	InvalidDescription,
	#[error("no default managed connection configured")]
	NoDefaultConnection,
	#[error("the managed connection has no embedding model")]
	ConnectionNotReady,
	#[error("documents belong only to managed knowledge bases")]
	NotManaged,
	#[error("invalid scope")]
	InvalidScope,
	#[error("invalid search language")]
	InvalidLanguage,
	#[error("invalid chunking settings")]
	InvalidChunking,
	#[error("unsupported file type")]
	UnsupportedFile,
	#[error("file exceeds 25 MiB limit")]
	FileTooLarge,
	#[error("file is empty")]
	EmptyFile,
	#[error("upload rate limit exceeded")]
	RateLimited,
	#[error("storage quota exceeded")]
	StorageQuotaExceeded,
	#[error("invalid filename")]
	InvalidFilename,
	#[error("document cannot be retried")]
	CannotRetry,
	#[error("knowledge bases on this connection forbid the embedding model")]
	ConnectionModelConflict(Vec<String>),
	#[error("not allowed")]
	Forbidden,
	#[error("the secret must be entered again for a new host")]
	SecretRequiredForNewHost,
	#[error("the address cannot change while documents are stored on the connection")]
	ConnectionHasDocuments,
	#[error("the configuration file sets this")]
	ManagedByConfigFile,
	#[error("connection not found")]
	NotFound,
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

impl From<crate::types::FileError> for RagError {
	fn from(error: crate::types::FileError) -> Self {
		use crate::types::FileError;
		match error {
			FileError::RateLimited => Self::RateLimited,
			FileError::QuotaExceeded => Self::StorageQuotaExceeded,
			FileError::Database(error) => Self::Database(error),
			_ => Self::UnsupportedFile,
		}
	}
}

impl RagError {
	/// `instead` when the database refused `error` for a foreign key, otherwise the database error.
	#[must_use]
	pub fn foreign_key_or(error: sqlx::Error, instead: Self) -> Self {
		if error.as_database_error().is_some_and(sqlx::error::DatabaseError::is_foreign_key_violation) {
			instead
		} else {
			Self::Database(error)
		}
	}

	/// The translation suffix shown to admins and users.
	#[must_use]
	pub const fn reason(&self) -> &'static str {
		match self {
			Self::InvalidName => "invalid_name",
			Self::InvalidUrl => "invalid_url",
			Self::UrlHasPassword => "url_has_password",
			Self::UrlRequired => "url_required",
			Self::ManagedNeedsPgvector => "managed_needs_pgvector",
			Self::InsecureSecret => "insecure_secret",
			Self::ReadOnlyHasModel => "read_only_has_model",
			Self::InvalidDimensions => "invalid_dimensions",
			Self::NotEmbeddingModel => "not_embedding_model",
			Self::NotRerankingModel => "not_reranking_model",
			Self::NotOcrModel => "not_ocr_model",
			Self::OcrModelRequired => "ocr_model_required",
			Self::InvalidOcrPrompt => "invalid_ocr_prompt",
			Self::OcrUnavailable => "ocr_unavailable",
			Self::OcrFailed(_) => "ocr_failed",
			Self::ModelUnavailable => "model_unavailable",
			Self::EmbeddingFailed(_) => "embedding_failed",
			Self::DimensionsMismatch => "dimensions_mismatch",
			Self::BudgetExceeded => "budget_exceeded",
			Self::DefaultNotManaged => "default_not_managed",
			Self::InvalidTopN => "invalid_top_n",
			Self::InvalidCollection => "invalid_collection",
			Self::InvalidField => "invalid_field",
			Self::InvalidFilter => "invalid_filter",
			Self::NotReadOnly => "not_read_only",
			Self::VectorNotFound => "vector_not_found",
			Self::CollectionDimensionsMismatch => "collection_dimensions_mismatch",
			Self::Store(_) => "store_failed",
			Self::ConnectionInUse => "connection_in_use",
			Self::InvalidAssignment => "invalid_assignment",
			Self::InvalidQuery => "invalid_query",
			Self::InvalidLabel => "invalid_label",
			Self::InvalidModelAccess => "invalid_model_access",
			Self::EmbeddingModelNotAllowed => "embedding_model_not_allowed",
			Self::UpstreamNeedsProvider => "upstream_needs_provider",
			Self::InvalidDescription => "invalid_description",
			Self::NoDefaultConnection => "no_default_connection",
			Self::ConnectionNotReady => "connection_not_ready",
			Self::NotManaged => "not_managed",
			Self::InvalidScope => "invalid_scope",
			Self::InvalidLanguage => "invalid_language",
			Self::InvalidChunking => "invalid_chunking",
			Self::UnsupportedFile => "unsupported_file",
			Self::FileTooLarge => "file_too_large",
			Self::EmptyFile => "empty_file",
			Self::RateLimited => "rate_limited",
			Self::StorageQuotaExceeded => "storage_quota_exceeded",
			Self::InvalidFilename => "invalid_filename",
			Self::CannotRetry => "cannot_retry",
			Self::ConnectionModelConflict(_) => "connection_model_conflict",
			Self::Forbidden => "forbidden",
			Self::SecretRequiredForNewHost => "secret_required_for_new_host",
			Self::ConnectionHasDocuments => "connection_has_documents",
			Self::ManagedByConfigFile => "managed_by_config_file",
			Self::NotFound => "not_found",
			Self::Database(_) => "database",
		}
	}
}
