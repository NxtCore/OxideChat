use super::yaml::{Fields, Node};
use super::{Exporter, LeftOutReason, own_name, word};
use crate::types::config_file::entries::EntityKind;
use crate::types::rag::{ConnectionMode, Distance, ExternalView, KnowledgeBase, KnowledgeShare, ModelTargets, OcrMode, RagConfig, RagConnection, StoredKnowledgeBase};
use std::collections::HashMap;
use uuid::Uuid;

/// What the database assumes for the size of a piece and how much the next one repeats.
const USUAL_CHUNKING: (i32, i32) = (400, 15);
const USUAL_TOP_N: i32 = 6;
/// The language of knowledge bases that did not choose one.
const ANY_LANGUAGE: &str = "simple";

/// Who can use a knowledge base and which models may read it.
struct BaseAccess {
	everyone: bool,
	shares: Vec<KnowledgeShare>,
	models: Option<ModelTargets>,
}

impl Exporter<'_> {
	pub(super) async fn knowledge(&mut self) -> Result<Fields, sqlx::Error> {
		let connections: Vec<RagConnection> = sqlx::query_as("SELECT * FROM rag_connections ORDER BY created_at, id").fetch_all(&mut *self.tx).await?;
		let mut section = Fields::default();
		let mut usable = Vec::with_capacity(connections.len());
		for connection in connections {
			if connection.mode == ConnectionMode::Managed && self.embedding(&connection).is_none() {
				self.leave_out_entry(LeftOutReason::ConnectionModel, EntityKind::KnowledgeConnection, &connection.id, &connection.name);
				continue;
			}
			usable.push(connection.id);
			if let Some(key) = self.key(EntityKind::KnowledgeConnection, &connection.id) {
				let fields = self.connection(&key, &connection);
				section = section.set(key, fields);
			}
		}
		let settings = self.knowledge_settings(&usable).await?;
		Ok(settings.filled("connections", section.sorted()).filled("bases", self.knowledge_bases().await?.sorted()))
	}

	async fn knowledge_settings(&mut self, usable: &[Uuid]) -> Result<Fields, sqlx::Error> {
		let config = RagConfig::read(&mut *self.tx).await?;
		let left = |key: &str| !self.skipped.settings.contains(key);
		let storage = config.default_connection_id.filter(|id| usable.contains(id) && left("knowledge_storage"));
		let has_chunking = (config.chunk_size, config.chunk_overlap_percent) != USUAL_CHUNKING && left("knowledge_chunking");
		let chunking = Fields::default().set("size", config.chunk_size).set("overlap_percent", config.chunk_overlap_percent);
		let has_reranker = (config.reranker_model_id, config.reranker_top_n, config.reranker_min_score) != (None, USUAL_TOP_N, None) && left("knowledge_reranker");
		let reranker = Fields::default()
			.maybe("model", self.model(config.reranker_model_id))
			.set("top_n", config.reranker_top_n)
			.maybe("min_score", config.reranker_min_score);
		let has_reading = config.ocr_mode != OcrMode::Off && left("knowledge_document_reading");
		let reading = Fields::default()
			.set("mode", word(config.ocr_mode))
			.maybe("model", self.model(config.ocr_model_id))
			.maybe("system_prompt", config.ocr_system_prompt.as_deref());
		Ok(Fields::default()
			.maybe("storage", storage.and_then(|id| self.names.key(EntityKind::KnowledgeConnection, &id)))
			.maybe("chunking", has_chunking.then_some(chunking))
			.maybe("reranker", has_reranker.then_some(reranker))
			.maybe("document_reading", has_reading.then_some(reading)))
	}

	fn connection(&mut self, key: &str, connection: &RagConnection) -> Fields {
		Fields::default()
			.maybe("name", own_name(&connection.name, key))
			.set("kind", word(connection.kind))
			.set("mode", word(connection.mode))
			.maybe("url", connection.url.as_deref())
			.maybe("secret", connection.secret.as_ref().map(|_| self.secret(key, "secret")))
			.maybe("embedding", self.embedding(connection))
	}

	/// The model for uploaded documents of a managed connection.
	fn embedding(&self, connection: &RagConnection) -> Option<Fields> {
		let model = self.model(connection.embedding_model_id)?;
		let fields = Fields::default()
			.set("model", model)
			.set("vector_size", connection.vector_size?)
			.unless("shorten", connection.dimensions.is_some(), &false);
		(connection.mode == ConnectionMode::Managed).then_some(fields)
	}

	async fn knowledge_bases(&mut self) -> Result<Fields, sqlx::Error> {
		let bases = KnowledgeBase::list_stored(&mut *self.tx).await?;
		let ids: Vec<Uuid> = bases.iter().map(|base| base.id).collect();
		let mut models = ModelTargets::load(&mut *self.tx, &ids).await?;
		let open: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM knowledge_bases WHERE shared_with_everyone").fetch_all(&mut *self.tx).await?;
		let mut shares: HashMap<Uuid, Vec<KnowledgeShare>> = KnowledgeShare::by_base(&mut *self.tx).await?;
		let mut section = Fields::default();
		for base in bases {
			let access = BaseAccess {
				everyone: open.contains(&base.id),
				shares: shares.remove(&base.id).unwrap_or_default(),
				models: models.remove(&base.id),
			};
			if let Some(key) = self.key(EntityKind::KnowledgeBase, &base.id) {
				match self.knowledge_base(&key, &base, &access) {
					Some(fields) => section = section.set(key, fields),
					None => self.leave_out_entry(LeftOutReason::KnowledgeModels, EntityKind::KnowledgeBase, &base.id, &base.name),
				}
			}
		}
		Ok(section)
	}

	/// `None` when only models that no longer exist may read it: without them, the file would open it for every model.
	fn knowledge_base(&mut self, key: &str, base: &StoredKnowledgeBase, access: &BaseAccess) -> Option<Fields> {
		let models = match &access.models {
			Some(targets) => Some(self.allowed_models(targets)?),
			None => None,
		};
		let source = base.view.as_ref().map(|view| self.source(&base.connection_id, view));
		let fields = Fields::default()
			.maybe("name", own_name(&base.name, key))
			.maybe("description", base.description.as_deref())
			.maybe("search_language", Some(base.search_language.as_str()).filter(|language| source.is_none() && *language != ANY_LANGUAGE))
			.maybe("source", source);
		let has_users = access.shares.iter().any(|share| share.kind == "user");
		if has_users {
			self.leave_out(LeftOutReason::KnowledgeShares, &base.name);
		}
		let sharing = if has_users { Fields::default() } else { self.sharing(access) };
		Some(fields.filled("shared_with", sharing).maybe("allowed_models", models))
	}

	fn source(&self, connection_id: &Uuid, view: &ExternalView) -> Fields {
		let embedding = Fields::default().maybe("model", self.model(Some(view.embedding.model_id))).maybe("dimensions", view.embedding.dimensions);
		let fields = Fields::default()
			.set("text", view.fields.text.as_str())
			.maybe("title", view.fields.title.as_deref())
			.maybe("url", view.fields.url.as_deref())
			.maybe("section", view.fields.section.as_deref());
		let filter = view.filter.iter().fold(Fields::default(), |filter, field| filter.set(field.field.as_str(), Node::from(field.value.clone())));
		Fields::default()
			.maybe("connection", self.names.key(EntityKind::KnowledgeConnection, connection_id))
			.set("collection", view.collection.as_str())
			.maybe("vector", view.vector_name.as_deref())
			.maybe("distance", (view.distance != Distance::Cosine).then(|| word(view.distance)))
			.set("embedding", embedding)
			.set("fields", fields)
			.filled("filter", filter)
			.maybe("access_field", view.access.as_deref())
	}

	fn sharing(&self, access: &BaseAccess) -> Fields {
		let named = |kind: EntityKind, word: &str, is_editor: bool| {
			let shares = access.shares.iter().filter(|share| share.kind == word && share.is_editor == is_editor);
			self.named(&shares.map(|share| share.id).collect::<Vec<_>>(), |names, id| names.key(kind, id))
		};
		let editors = Fields::default()
			.filled("teams", named(EntityKind::Team, "team", true))
			.filled("roles", named(EntityKind::Role, "role", true));
		Fields::default()
			.unless("everyone", access.everyone, &false)
			.filled("teams", named(EntityKind::Team, "team", false))
			.filled("roles", named(EntityKind::Role, "role", false))
			.filled("editors", editors)
	}

	fn allowed_models(&self, targets: &ModelTargets) -> Option<Fields> {
		let providers = self.named(&targets.providers, |names, id| names.key(EntityKind::Provider, id));
		let models = self.named(&targets.models, super::names::Names::model);
		let fields = Fields::default()
			.filled("providers", providers.clone())
			.filled("models", models.clone())
			.filled("upstream_providers", targets.upstream_providers.clone());
		(!(providers.is_empty() && models.is_empty())).then_some(fields)
	}
}
