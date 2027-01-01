use super::tools::given;
use super::{Checker, MAX_NAME_LEN};
use crate::types::config_file::ConfigFile;
use crate::types::config_file::knowledge::{
	AllowedModelsSection, ConnectionSection, KnowledgeBaseSection, KnowledgeSection, SharingSection, SourceSection, StorageEmbeddingSection, WantedKnowledgeBase, WantedKnowledgeSetting,
};
use crate::types::config_file::problem::{FieldPath, Finding, closest};
use crate::types::rag::{ConnectionKind, ConnectionMode, EmbeddingSettings, ExternalView, FieldFilter, FieldMapping, ManagedKnowledgeBase, OcrMode, RagError, SaveConnectionRequest};
use crate::types::{MAX_ALLOWED_PROVIDERS, valid_slug};
use std::collections::BTreeMap;
use uuid::Uuid;

/// The `knowledge` section with every reference replaced. What it names is apart, since it may not exist yet.
#[derive(Default)]
pub struct ResolvedKnowledge {
	pub settings: Vec<WantedKnowledgeSetting>,
	pub connections: BTreeMap<String, ResolvedConnection>,
	pub bases: BTreeMap<String, ResolvedKnowledgeBase>,
}

pub struct ResolvedConnection {
	pub connection: SaveConnectionRequest,
	pub embedding: Option<StorageEmbeddingSection>,
}

#[derive(Debug)]
pub struct ResolvedKnowledgeBase {
	pub base: ManagedKnowledgeBase,
	/// The connection of its source; the storage of uploaded documents when there is none.
	pub connection: Option<String>,
	pub wanted: WantedKnowledgeBase,
}

impl Checker<'_> {
	pub(super) fn knowledge(&mut self, path: &FieldPath, file: &ConfigFile) -> ResolvedKnowledge {
		let section = &file.knowledge;
		let connections_path = path.join("connections");
		self.names(
			&connections_path,
			"connection",
			MAX_NAME_LEN,
			section.connections.iter().map(|(key, connection)| (key.as_str(), connection.name.as_deref())),
		);
		let mut connections = BTreeMap::new();
		for (key, connection) in &section.connections {
			let resolved = self.connection(&connections_path.join(key.as_str()), key, connection, file);
			connections.extend(resolved.map(|resolved| (key.clone(), resolved)));
		}
		let bases_path = path.join("bases");
		self.names(&bases_path, "knowledge base", MAX_NAME_LEN, section.bases.iter().map(|(key, base)| (key.as_str(), base.name.as_deref())));
		let mut bases = BTreeMap::new();
		for (key, base) in &section.bases {
			bases.insert(key.clone(), self.knowledge_base(&bases_path.join(key.as_str()), key, base, file));
		}
		ResolvedKnowledge {
			settings: self.knowledge_settings(path, section, file),
			connections,
			bases,
		}
	}

	fn knowledge_settings(&mut self, path: &FieldPath, section: &KnowledgeSection, file: &ConfigFile) -> Vec<WantedKnowledgeSetting> {
		if let Some(storage) = &section.storage {
			self.connection_reference(&path.join("storage"), storage, ConnectionMode::Managed, section);
		}
		if let Some(model) = section.reranker.as_ref().and_then(|reranker| reranker.model.as_ref()) {
			self.model_reference(&path.join("reranker").join("model"), model, &file.providers);
		}
		if let Some(reading) = &section.document_reading {
			let path = path.join("document_reading");
			match &reading.model {
				Some(model) => self.model_reference(&path.join("model"), model, &file.providers),
				None if reading.mode != OcrMode::Off => self.error(&path, "The model that reads documents is missing.", "Add `model`, or set `mode: off`."),
				None => {}
			}
		}
		let storage = section.storage.clone().map(WantedKnowledgeSetting::Storage);
		let chunking = section.chunking.map(|chunking| WantedKnowledgeSetting::Chunking {
			size: chunking.size,
			overlap_percent: chunking.overlap_percent,
		});
		let reranker = section.reranker.clone().map(WantedKnowledgeSetting::Reranker);
		let reading = section.document_reading.clone().map(WantedKnowledgeSetting::DocumentReading);
		[storage, chunking, reranker, reading].into_iter().flatten().collect()
	}

	fn connection(&mut self, path: &FieldPath, key: &str, section: &ConnectionSection, file: &ConfigFile) -> Option<ResolvedConnection> {
		self.key(path, key);
		let url = self.text(&path.join("url"), section.url.as_ref());
		let secret = self.secret(&path.join("secret"), section.secret.as_ref());
		let embedding_path = path.join("embedding");
		match &section.embedding {
			Some(_) if section.mode == ConnectionMode::ReadOnly => {
				self.error(&embedding_path, "A read-only connection has no model of its own.", "Move it to the `source` of the knowledge bases that use it.");
			}
			Some(embedding) => self.model_reference(&embedding_path.join("model"), &embedding.model, &file.providers),
			None if section.mode == ConnectionMode::Managed && !self.is_broken(&embedding_path) => {
				self.error(path, "The model for the documents is missing.", "Add `embedding` with a `model` and its `vector_size`.");
			}
			None => {}
		}
		if self.is_broken(path) {
			return None;
		}
		let connection = SaveConnectionRequest {
			name: section.name.as_deref().unwrap_or(key).trim().to_owned(),
			kind: section.kind,
			mode: section.mode,
			url: url.as_deref().and_then(|url| given(Some(&url.to_owned()))),
			secret,
			embedding: None,
		};
		if let Err(error) = connection.validate(connection.kind, connection.mode, false) {
			self.connection_error(path, &error);
			return None;
		}
		Some(ResolvedConnection {
			connection,
			embedding: section.embedding.clone(),
		})
	}

	fn connection_error(&mut self, path: &FieldPath, error: &RagError) {
		let url = path.join("url");
		match error {
			RagError::ManagedNeedsPgvector => self.error(&path.join("mode"), "OxideChat only stores documents in PostgreSQL.", "Use `kind: pgvector` or `mode: read_only`."),
			RagError::UrlRequired => self.error(path, "The address is missing.", "Add `url`."),
			RagError::UrlHasPassword => self.error(&url, "The address contains a password.", "Move the password to `secret`."),
			RagError::InsecureSecret => self.error(&url, "The API key would be sent without encryption.", "Use an address with `https://`."),
			_ => self.error(
				&url,
				"This is not the address of such a database.",
				"Use `postgresql://user@host:5432/database` with no parameter but `sslmode`, or `https://host:6333` for Qdrant.",
			),
		}
	}

	/// Checks the name of a connection, which must have this mode.
	fn connection_reference(&mut self, path: &FieldPath, name: &str, mode: ConnectionMode, section: &KnowledgeSection) {
		if let Some(connection) = section.connections.get(name) {
			if connection.mode != mode {
				let needed = if mode == ConnectionMode::Managed { "managed" } else { "read_only" };
				self.error(path, format!("The connection `{name}` has another mode."), format!("Use a connection with `mode: {needed}`."));
			}
			return;
		}
		let fix = closest(name, section.connections.keys().map(String::as_str)).map_or_else(
			|| "Add it under `knowledge.connections`, or make sure a connection with this name exists in the settings pages.".to_owned(),
			|suggestion| format!("Did you mean `{suggestion}`?"),
		);
		self.add(path, Finding::warning("unknown_connection", format!("The connection `{name}` is not in this file."), fix));
	}

	fn knowledge_base(&mut self, path: &FieldPath, key: &str, section: &KnowledgeBaseSection, file: &ConfigFile) -> ResolvedKnowledgeBase {
		self.key(path, key);
		if let Some(source) = &section.source {
			self.source(&path.join("source"), source, file);
			if section.search_language.is_some() {
				let message = "The language has no effect on a knowledge base with a `source`.";
				self.add(&path.join("search_language"), Finding::warning("ignored", message, "Remove it."));
			}
		}
		if let Some(sharing) = &section.shared_with {
			self.sharing(&path.join("shared_with"), sharing, file);
		}
		if let Some(allowed) = &section.allowed_models {
			self.allowed_models(&path.join("allowed_models"), allowed, file);
			self.allowed_embedding(path, section, allowed, file);
		}
		ResolvedKnowledgeBase {
			base: ManagedKnowledgeBase {
				name: section.name.as_deref().unwrap_or(key).trim().to_owned(),
				description: given(section.description.as_ref()),
				search_language: section.search_language.clone().filter(|_| section.source.is_none()).unwrap_or_else(|| "simple".to_owned()),
				view: section.source.as_ref().map(view),
			},
			connection: section.source.as_ref().map(|source| source.connection.clone()),
			wanted: WantedKnowledgeBase {
				embedding: section.source.as_ref().map(|source| source.embedding.model.clone()),
				shared_with: section.shared_with.clone(),
				allowed_models: section.allowed_models.clone(),
			},
		}
	}

	fn source(&mut self, path: &FieldPath, source: &SourceSection, file: &ConfigFile) {
		self.connection_reference(&path.join("connection"), &source.connection, ConnectionMode::ReadOnly, &file.knowledge);
		self.model_reference(&path.join("embedding").join("model"), &source.embedding.model, &file.providers);
		let is_qdrant = file.knowledge.connections.get(&source.connection).is_some_and(|connection| connection.kind == ConnectionKind::Qdrant);
		for (field, value) in &source.filter {
			let is_decimal = value.0.as_number().is_some_and(|number| !number.is_i64() && !number.is_u64());
			if is_qdrant && is_decimal {
				self.error(&path.join("filter").join(field.as_str()), "Qdrant cannot search for decimal numbers.", "Use text, a whole number, `true` or `false`.");
			}
		}
		if !self.is_broken(path) && view(source).validate().is_err() {
			self.error(path, "The names of the collection or its fields are not allowed.", "Use names that are not empty and have up to 200 characters.");
		}
	}

	fn sharing(&mut self, path: &FieldPath, sharing: &SharingSection, file: &ConfigFile) {
		let editors = path.join("editors");
		for (path, teams, roles) in [(path, &sharing.teams, &sharing.roles), (&editors, &sharing.editors.teams, &sharing.editors.roles)] {
			for (index, team) in teams.iter().enumerate() {
				self.team_reference(&path.join("teams").join(index), team, &file.teams);
			}
			for (index, role) in roles.iter().enumerate() {
				self.role_reference(&path.join("roles").join(index), role, file);
			}
		}
	}

	fn role_reference(&mut self, path: &FieldPath, role: &str, file: &ConfigFile) {
		if file.roles.contains_key(role) {
			return;
		}
		let fix = closest(role, file.roles.keys().map(String::as_str)).map_or_else(
			|| "Add it under `roles`, or make sure a role with this name exists in the settings pages.".to_owned(),
			|suggestion| format!("Did you mean `{suggestion}`?"),
		);
		self.add(path, Finding::warning("unknown_role", format!("The role `{role}` is not in this file."), fix));
	}

	fn allowed_models(&mut self, path: &FieldPath, allowed: &AllowedModelsSection, file: &ConfigFile) {
		if allowed.providers.is_empty() && allowed.models.is_empty() && !self.is_broken(path) {
			self.error(path, "No model may read the knowledge base.", "Name `providers` or `models`, or remove `allowed_models` to allow every model.");
		}
		for (index, provider) in allowed.providers.iter().enumerate() {
			self.provider_reference(&path.join("providers").join(index), provider, &file.providers);
		}
		for (index, model) in allowed.models.iter().enumerate() {
			self.model_reference(&path.join("models").join(index), model, &file.providers);
		}
		let upstream = path.join("upstream_providers");
		if allowed.upstream_providers.len() > MAX_ALLOWED_PROVIDERS {
			self.error(&upstream, format!("There are more than {MAX_ALLOWED_PROVIDERS} upstream providers."), "Remove some of them.");
		}
		for (index, slug) in allowed.upstream_providers.iter().enumerate() {
			if !valid_slug(slug.trim()) {
				self.error(&upstream.join(index), "This is not the slug of an upstream provider.", "Use the slug the routing provider lists, such as `deepinfra`.");
			}
		}
	}

	/// Warns when the list does not name the model that turns questions into vectors, since nothing can be found then. The
	/// list may name its provider in another way than the file, so this is not certain.
	fn allowed_embedding(&mut self, path: &FieldPath, section: &KnowledgeBaseSection, allowed: &AllowedModelsSection, file: &ConfigFile) {
		let knowledge = &file.knowledge;
		let storage = || knowledge.connections.get(knowledge.storage.as_ref()?)?.embedding.as_ref().map(|embedding| &embedding.model);
		let Some(model) = section.source.as_ref().map(|source| &source.embedding.model).or_else(storage) else {
			return;
		};
		let provider = model.split_once('/').map_or("", |(provider, _)| provider);
		let is_empty = allowed.models.is_empty() && allowed.providers.is_empty();
		if !is_empty && !allowed.models.contains(model) && !allowed.providers.iter().any(|allowed| allowed == provider) {
			let message = format!("The embedding model `{model}` is not allowed, so nothing can be found.");
			self.add(&path.join("allowed_models"), Finding::warning("embedding_not_allowed", message, format!("Add `{model}` to `models`.")));
		}
	}

	pub(super) fn knowledge_references(&mut self, path: &FieldPath, names: &[String], tools: &[String], file: &ConfigFile) {
		let bases = &file.knowledge.bases;
		for (index, name) in names.iter().enumerate() {
			if bases.contains_key(name) {
				continue;
			}
			let fix = closest(name, bases.keys().map(String::as_str)).map_or_else(
				|| "Add it under `knowledge.bases`, or make sure a shared knowledge base with this name exists in the settings pages.".to_owned(),
				|suggestion| format!("Did you mean `{suggestion}`?"),
			);
			self.add(&path.join(index), Finding::warning("unknown_knowledge_base", format!("The knowledge base `{name}` is not in this file."), fix));
		}
		if !names.is_empty() && !tools.iter().any(|tool| tool == "knowledge_search") {
			self.add(path, Finding::warning("ignored", "The preset does not search its knowledge bases.", "Add `knowledge_search` to its `tools`."));
		}
	}
}

fn view(source: &SourceSection) -> ExternalView {
	let filter = source.filter.iter().map(|(field, value)| FieldFilter {
		field: field.clone(),
		value: value.0.clone(),
	});
	ExternalView {
		connection_id: Uuid::nil(),
		collection: source.collection.trim().to_owned(),
		vector_name: source.vector.clone(),
		distance: source.distance,
		embedding: EmbeddingSettings {
			model_id: Uuid::nil(),
			dimensions: source.embedding.dimensions,
		},
		fields: FieldMapping {
			text: source.fields.text.clone(),
			title: source.fields.title.clone(),
			url: source.fields.url.clone(),
			section: source.fields.section.clone(),
		},
		filter: filter.collect(),
		access: source.access_field.clone(),
	}
}
