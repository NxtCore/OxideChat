use super::reference::ConfigText;
use crate::types::rag::{ConnectionKind, ConnectionMode, Distance, MAX_DIMENSIONS, MAX_OCR_PROMPT_CHARS, OcrMode, SEARCH_LANGUAGES};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;

const fn top_n() -> u32 {
	6
}

const fn chunk_size() -> u32 {
	400
}

const fn overlap_percent() -> u32 {
	15
}

/// Knowledge bases that models can search, and where their contents are stored. `tools.knowledge_search` turns the
/// search on.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct KnowledgeSection {
	/// The managed connection that new knowledge bases store uploaded documents in, by its key in `connections`.
	#[schemars(with = "String")]
	pub storage: Option<String>,
	#[schemars(with = "ChunkingSection")]
	pub chunking: Option<ChunkingSection>,
	#[schemars(with = "RerankerSection")]
	pub reranker: Option<RerankerSection>,
	#[schemars(with = "DocumentReadingSection")]
	pub document_reading: Option<DocumentReadingSection>,
	/// Databases with vectors. The key names the connection in this file and must stay the same.
	pub connections: BTreeMap<String, ConnectionSection>,
	/// What models can search. The key names the knowledge base in this file and must stay the same.
	pub bases: BTreeMap<String, KnowledgeBaseSection>,
}

/// How uploaded documents are cut into pieces.
#[derive(Debug, Clone, Copy, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ChunkingSection {
	/// Tokens of a piece.
	#[serde(default = "chunk_size")]
	#[schemars(range(min = 100, max = 2000))]
	pub size: u32,
	/// How much of a piece the next one repeats.
	#[serde(default = "overlap_percent")]
	#[schemars(range(min = 0, max = 50))]
	pub overlap_percent: u32,
}

/// Sorts what a search finds by relevance.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RerankerSection {
	/// A reranking model, as `<provider>/<model>`; nothing is sorted without one.
	#[serde(default)]
	#[schemars(with = "String")]
	pub model: Option<String>,
	/// How many results are kept.
	#[serde(default = "top_n")]
	#[schemars(range(min = 1, max = 50))]
	pub top_n: u32,
	/// Results with a lower score are dropped; the scale is the one of the model.
	#[serde(default)]
	#[schemars(with = "f64")]
	pub min_score: Option<f64>,
}

/// Lets a model read scanned documents and images.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct DocumentReadingSection {
	/// `fallback` reads images and PDF pages without text, `always` every PDF page and `off` nothing.
	#[schemars(with = "String", extend("enum" = ["off", "fallback", "always"]))]
	pub mode: OcrMode,
	/// An OCR model, or a chat model that takes images, as `<provider>/<model>`. Not needed for `off`.
	#[serde(default)]
	#[schemars(with = "String")]
	pub model: Option<String>,
	/// Instructions for a chat model; the usual ones when left out.
	#[serde(default)]
	#[schemars(with = "String", length(max = MAX_OCR_PROMPT_CHARS))]
	pub system_prompt: Option<String>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ConnectionSection {
	/// Name shown to administrators; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 100))]
	pub name: Option<String>,
	#[schemars(with = "String", extend("enum" = ["pgvector", "qdrant"]))]
	pub kind: ConnectionKind,
	/// `managed` stores documents that are uploaded in the settings pages, `read_only` searches what another program stored.
	#[schemars(with = "String", extend("enum" = ["managed", "read_only"]))]
	pub mode: ConnectionMode,
	/// Address without a password. A managed connection without one uses the database of the server.
	#[serde(default)]
	#[schemars(with = "ConfigText")]
	pub url: Option<ConfigText>,
	/// Password of the database or API key of Qdrant.
	#[serde(default)]
	#[schemars(with = "ConfigText")]
	pub secret: Option<ConfigText>,
	/// The model that turns uploaded documents into vectors. Needed for `managed`. Another model makes every document be
	/// indexed again, which costs money.
	#[serde(default)]
	#[schemars(with = "StorageEmbeddingSection")]
	pub embedding: Option<StorageEmbeddingSection>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct StorageEmbeddingSection {
	/// An embedding model, as `<provider>/<model>`.
	pub model: String,
	/// How many numbers a vector of the model has, such as 1536.
	#[schemars(range(min = 1, max = MAX_DIMENSIONS))]
	pub vector_size: u32,
	/// Asks the model for vectors of this size, for models that can shorten them.
	#[serde(default)]
	pub shorten: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct KnowledgeBaseSection {
	/// Name shown to users and models; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 100))]
	pub name: Option<String>,
	/// What it contains. The model reads this to choose where to search.
	#[serde(default)]
	#[schemars(with = "String", length(max = 2000))]
	pub description: Option<String>,
	/// Language of uploaded documents for the search by words; `simple` fits every language.
	#[serde(default)]
	#[schemars(with = "String", extend("enum" = SEARCH_LANGUAGES))]
	pub search_language: Option<String>,
	/// A collection that another program fills. Without it, documents are uploaded in the settings pages.
	#[serde(default)]
	#[schemars(with = "SourceSection")]
	pub source: Option<SourceSection>,
	/// Who can use it. When left out, this is set in the settings pages, and nobody can use a new one at first.
	#[serde(default)]
	#[schemars(with = "SharingSection")]
	pub shared_with: Option<SharingSection>,
	/// The models that may read it. When left out, this is set in the settings pages, and every model may read a new one.
	#[serde(default)]
	#[schemars(with = "AllowedModelsSection")]
	pub allowed_models: Option<AllowedModelsSection>,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SourceSection {
	/// A connection with `mode: read_only`, by its key in `connections` or its name.
	pub connection: String,
	/// Collection of Qdrant, or `schema.table` of PostgreSQL.
	#[schemars(length(min = 1, max = 255))]
	pub collection: String,
	/// Name of the vector in Qdrant, or its column in PostgreSQL. Qdrant also has collections with one unnamed vector.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 200))]
	pub vector: Option<String>,
	/// How the collection compares vectors.
	#[serde(default)]
	#[schemars(with = "String", extend("enum" = ["cosine", "dot", "euclid", "manhattan"]))]
	pub distance: Distance,
	pub embedding: SourceEmbeddingSection,
	pub fields: FieldsSection,
	/// Only records whose fields have these values are searched.
	#[serde(default)]
	#[schemars(length(max = 10))]
	pub filter: BTreeMap<String, FilterValue>,
	/// Field that lists who may read a record. Teams and roles get these labels in the settings pages.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 200))]
	pub access_field: Option<String>,
}

/// Text, a number, or `true` and `false`.
#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(transparent)]
#[schemars(transparent)]
pub struct FilterValue(#[schemars(extend("type" = ["string", "number", "boolean"]))] pub Value);

/// The model that the other program made the vectors with.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SourceEmbeddingSection {
	/// As `<provider>/<model>`.
	pub model: String,
	/// Size to ask the model for, when the vectors were shortened.
	#[serde(default)]
	#[schemars(with = "u32", range(min = 1, max = MAX_DIMENSIONS))]
	pub dimensions: Option<u32>,
}

/// Where a record has its contents. Dots reach into objects, such as `metadata.title`.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FieldsSection {
	#[schemars(length(min = 1, max = 200))]
	pub text: String,
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 200))]
	pub title: Option<String>,
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 200))]
	pub url: Option<String>,
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 200))]
	pub section: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct SharingSection {
	pub everyone: bool,
	pub teams: Vec<String>,
	pub roles: Vec<String>,
	/// Who can also upload documents.
	pub editors: EditorsSection,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct EditorsSection {
	pub teams: Vec<String>,
	pub roles: Vec<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct AllowedModelsSection {
	/// Every model of these providers.
	pub providers: Vec<String>,
	/// Single models, as `<provider>/<model>`.
	pub models: Vec<String>,
	/// Limits routing providers to these upstream providers, such as `deepinfra`.
	pub upstream_providers: Vec<String>,
}

/// What a knowledge base names, since it may only exist later.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WantedKnowledgeBase {
	/// The embedding model of a source.
	pub embedding: Option<String>,
	pub shared_with: Option<SharingSection>,
	pub allowed_models: Option<AllowedModelsSection>,
}

/// A part of the `knowledge` section that is not an entry, as the file names it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WantedKnowledgeSetting {
	Storage(String),
	Chunking { size: u32, overlap_percent: u32 },
	Reranker(RerankerSection),
	DocumentReading(DocumentReadingSection),
}

impl WantedKnowledgeSetting {
	/// The key that the settings pages know it by.
	#[must_use]
	pub const fn key(&self) -> &'static str {
		match self {
			Self::Storage(_) => "knowledge_storage",
			Self::Chunking { .. } => "knowledge_chunking",
			Self::Reranker(_) => "knowledge_reranker",
			Self::DocumentReading(_) => "knowledge_document_reading",
		}
	}
}
