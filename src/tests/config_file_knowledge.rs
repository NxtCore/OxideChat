#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, config_variable, create_user, insert_user, start_with_file as start};
	use crate::types::config_file::{ConfigFileEntries, KnowledgePart, load, refresh_references};
	use crate::types::rag::{
		ConnectionKind, ConnectionMode, EmbeddingSettings, KnowledgeActor, KnowledgeBase, KnowledgeScope, ModelTargets, OcrMode, RagConfig, RagConnection, RagError,
		SaveConnectionRequest, SaveKnowledgeBaseRequest, UpdateRagSetupRequest,
	};
	use crate::types::{AppError, AssignmentKind, AssignmentRole, ReplaceAssignmentsRequest};
	use crate::utils::response::ErrorCode;
	use sqlx::PgPool;
	use uuid::Uuid;

	const PROVIDER: &str = "providers:\n  main: { name: Main, kind: OPENAI_COMPAT, base_url: 'https://llm.example.com/v1' }\n";
	const STORAGE: &str = "knowledge:\n  storage: store\n  connections:\n    store: { kind: pgvector, mode: managed, embedding: { model: main/embed, vector_size: 3 } }\n";
	const SOURCE: &str = "source: { connection: docs, collection: handbook, vector: text, distance: dot, embedding: { model: main/embed, dimensions: 3 }, fields: { text: content, title: meta.title }, filter: { lang: de, year: 2026, public: true }, access_field: groups }";

	async fn audit_rows(pool: &PgPool) -> Result<i64, sqlx::Error> {
		sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'config_updated'").fetch_one(pool).await
	}

	async fn insert_model(pool: &PgPool, model: &str) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar(
			r#"INSERT INTO models (provider_id, model_id, display_name, capabilities, input_modalities, output_modalities, is_enabled)
			SELECT id, $1, $1, '[]', '["text"]', '["text"]', true FROM providers RETURNING id"#,
		)
		.bind(model)
		.fetch_one(pool)
		.await
	}

	async fn upload(pool: &PgPool, base: &KnowledgeBase, owner: &Uuid) -> TestResult {
		let file: Uuid = sqlx::query_scalar("INSERT INTO files (user_id, kind, source, filename, mime_type, size_bytes, text) VALUES ($1, 'document', 'knowledge', 'a.txt', 'text/plain', 5, 'hello') RETURNING id")
			.bind(owner)
			.fetch_one(pool)
			.await?;
		sqlx::query("INSERT INTO rag_documents (knowledge_base_id, file_id, index_generation, status) VALUES ($1, $2, 1, 'ready')")
			.bind(base.id)
			.bind(file)
			.execute(pool)
			.await?;
		Ok(())
	}

	async fn admin(pool: &PgPool) -> TestResult<KnowledgeActor> {
		Ok(KnowledgeActor::basic(create_user(pool).await?, true, true))
	}

	async fn base(pool: &PgPool, name: &str) -> TestResult<KnowledgeBase> {
		let bases = KnowledgeBase::list(pool, &KnowledgeActor::basic(Uuid::nil(), true, true)).await?;
		Ok(bases.into_iter().find(|base| base.name == name).ok_or("no such knowledge base")?)
	}

	async fn connection(pool: &PgPool, name: &str) -> TestResult<RagConnection> {
		let connections = RagConnection::list(pool).await?;
		Ok(connections.into_iter().find(|connection| connection.name == name).ok_or("no such connection")?)
	}

	async fn sharing(pool: &PgPool, base: &KnowledgeBase) -> TestResult<Vec<(AssignmentKind, String, Option<AssignmentRole>)>> {
		let assignments = base.assignments(pool, &KnowledgeActor::basic(Uuid::nil(), true, true)).await?;
		let mut shares: Vec<_> = assignments.targets.into_iter().map(|target| (target.kind, target.label, target.role)).collect();
		shares.sort_unstable_by_key(|(kind, label, _)| (kind.as_str(), label.clone()));
		Ok(shares)
	}

	async fn targets(pool: &PgPool, base: &KnowledgeBase) -> Result<Option<ModelTargets>, sqlx::Error> {
		Ok(ModelTargets::load(pool, &[base.id]).await?.remove(&base.id))
	}

	fn is_refused<T>(result: Result<T, RagError>) -> bool {
		matches!(result, Err(RagError::ManagedByConfigFile))
	}

	fn sources(rest: &str) -> String {
		format!("{PROVIDER}knowledge:\n  connections:\n    docs: {{ kind: qdrant, mode: read_only, url: 'https://qdrant.example.com', secret: {{ env: KEY }} }}\n{rest}")
	}

	mod storage {
		use super::*;

		#[sqlx::test]
		async fn it_gets_its_models_once_they_exist(pool: PgPool) -> TestResult {
			let file = format!(
				"{PROVIDER}knowledge:\n  storage: store\n  chunking: {{ size: 300 }}\n  reranker: {{ model: main/rank, top_n: 4, min_score: 0.2 }}\n  document_reading: {{ mode: fallback, model: main/ocr, system_prompt: ' Read it ' }}\n  connections:\n    store: {{ name: Documents, kind: pgvector, mode: managed, embedding: {{ model: main/embed, vector_size: 3, shorten: true }} }}\n"
			);
			start(&pool, &file).await?;
			let stored = connection(&pool, "Documents").await?;
			assert_eq!((stored.kind, stored.mode, stored.url.as_deref(), stored.embedding_settings()), (ConnectionKind::Pgvector, ConnectionMode::Managed, None, None));
			let config = RagConfig::get(&pool).await?;
			assert_eq!((config.default_connection_id, config.chunk_size, config.chunk_overlap_percent), (Some(stored.id), 300, 15));
			assert_eq!((config.reranker_model_id, config.reranker_top_n, config.reranker_min_score), (None, 4, Some(0.2)));
			assert_eq!((config.ocr_mode, config.ocr_model_id, config.ocr_system_prompt.as_deref()), (OcrMode::Fallback, None, Some("Read it")));

			let (embed, rank, ocr) = (insert_model(&pool, "embed").await?, insert_model(&pool, "rank").await?, insert_model(&pool, "ocr").await?);
			refresh_references(&pool).await?;
			let config = RagConfig::get(&pool).await?;
			assert_eq!((config.reranker_model_id, config.ocr_model_id), (Some(rank), Some(ocr)));
			let complete = connection(&pool, "Documents").await?;
			assert_eq!((complete.embedding_settings(), complete.vector_size), (Some(EmbeddingSettings { model_id: embed, dimensions: Some(3) }), Some(3)));

			let rows = audit_rows(&pool).await?;
			start(&pool, &file).await?;
			refresh_references(&pool).await?;
			let again = connection(&pool, "Documents").await?;
			assert_eq!((audit_rows(&pool).await?, again.index_generation), (rows, complete.index_generation), "nothing is written twice");

			start(&pool, &file.replace("main/embed", "main/missing")).await?;
			assert_eq!(connection(&pool, "Documents").await?.embedding_settings(), complete.embedding_settings(), "the old model stays until the new one exists");
			Ok(())
		}

		#[sqlx::test]
		async fn another_model_indexes_every_document_again(pool: PgPool) -> TestResult {
			let file = format!("{PROVIDER}{STORAGE}  bases: {{ guide: {{}} }}\n");
			start(&pool, &file).await?;
			insert_model(&pool, "embed").await?;
			let other = insert_model(&pool, "other").await?;
			refresh_references(&pool).await?;
			let guide = base(&pool, "guide").await?;
			let owner = create_user(&pool).await?;
			upload(&pool, &guide, &owner).await?;
			let status = async || sqlx::query_as::<_, (String, Option<Uuid>)>("SELECT status::text, reindex_by FROM rag_documents").fetch_one(&pool).await;
			let before = connection(&pool, "store").await?.index_generation;
			start(&pool, &file).await?;
			assert_eq!(status().await?.0, "ready");

			start(&pool, &file.replace("main/embed", "main/other")).await?;
			let changed = connection(&pool, "store").await?;
			assert_eq!((changed.embedding_model_id, changed.index_generation), (Some(other), before + 1));
			assert_eq!(status().await?, ("pending".to_owned(), None), "billed to who uploaded it");

			let moved = file.replace("mode: managed,", "mode: managed, url: 'postgresql://app@db.example.com/vectors',");
			let error = start(&pool, &moved).await.err().ok_or("the address changed")?.to_string();
			assert!(error.contains("knowledge.connections.store"), "{error}");
			Ok(())
		}

		#[sqlx::test]
		async fn a_model_that_a_knowledge_base_does_not_allow_is_not_taken(pool: PgPool) -> TestResult {
			let file = format!("{PROVIDER}{STORAGE}  bases: {{ guide: {{ allowed_models: {{ models: [main/embed] }} }} }}\n");
			start(&pool, &file).await?;
			let embed = insert_model(&pool, "embed").await?;
			insert_model(&pool, "other").await?;
			refresh_references(&pool).await?;
			start(&pool, &file.replace("embedding: { model: main/embed", "embedding: { model: main/other")).await?;
			assert_eq!(connection(&pool, "store").await?.embedding_model_id, Some(embed));
			start(&pool, &file.replace("main/embed", "main/other")).await?;
			assert_ne!(connection(&pool, "store").await?.embedding_model_id, Some(embed), "the limits change first");
			Ok(())
		}

		#[sqlx::test]
		async fn it_is_locked_part_by_part(pool: PgPool) -> TestResult {
			start(&pool, &format!("{PROVIDER}{STORAGE}")).await?;
			let admin = admin(&pool).await?;
			let stored = connection(&pool, "store").await?;
			let request = SaveConnectionRequest {
				name: "Mine".to_owned(),
				kind: stored.kind,
				mode: stored.mode,
				url: None,
				secret: None,
				embedding: None,
			};
			assert!(is_refused(stored.update(&pool, &admin.user_id, &request, None).await));
			assert!(is_refused(RagConnection::delete(&pool, &admin.user_id, &stored.id).await));
			let setup = RagConfig::setup(&pool).await?;
			assert!(setup.connections[0].managed_by_config_file);
			let mut save = UpdateRagSetupRequest {
				reranker: setup.reranker,
				defaults: setup.defaults,
				chunking: Some(setup.chunking),
				ocr: None,
			};
			save.reranker.top_n = 9;
			RagConfig::save(&pool, &admin.user_id, &save).await?;
			assert_eq!(RagConfig::get(&pool).await?.reranker_top_n, 9, "what the file leaves out can change");
			save.defaults.connection_id = None;
			assert!(is_refused(RagConfig::save(&pool, &admin.user_id, &save).await));
			assert!(matches!(AppError::from(RagError::ManagedByConfigFile).code(), ErrorCode::ManagedByConfigFile));

			load(&pool, None, &config_variable).await?;
			RagConfig::save(&pool, &admin.user_id, &save).await?;
			assert!(RagConnection::delete(&pool, &admin.user_id, &stored.id).await?);
			Ok(())
		}

		#[sqlx::test]
		async fn kind_and_mode_stay(pool: PgPool) -> TestResult {
			start(&pool, &sources("")).await?;
			let changed = sources("").replace("kind: qdrant", "kind: pgvector").replace("https://qdrant.example.com", "postgresql://app@db.example.com/vectors");
			let error = start(&pool, &changed).await.err().ok_or("the kind changed")?.to_string();
			assert!(error.contains("`knowledge.connections.docs`") && error.contains("another `name`"), "{error}");
			assert_eq!(connection(&pool, "docs").await?.kind, ConnectionKind::Qdrant);

			let before = connection(&pool, "docs").await?.secret;
			start(&pool, &sources("")).await?;
			assert_eq!(connection(&pool, "docs").await?.secret, before, "an equal secret is not encrypted again");
			start(&pool, &sources("").replace("env: KEY", "env: NEW_KEY")).await?;
			assert_ne!(connection(&pool, "docs").await?.secret, before);
			Ok(())
		}
	}

	mod bases {
		use super::*;

		#[sqlx::test]
		async fn a_source_is_complete_once_its_model_exists(pool: PgPool) -> TestResult {
			let file = sources(&format!("  bases:\n    handbook: {{ name: Handbook, description: ' Rules ', {SOURCE} }}\n"));
			start(&pool, &file).await?;
			let stored = base(&pool, "Handbook").await?;
			assert_eq!((stored.scope, stored.description.as_deref(), stored.connection_name.as_str()), (KnowledgeScope::Installation, Some("Rules"), "docs"));
			let view = stored.external_view().ok_or("no source")?;
			assert_eq!((view.embedding, view.filter.len(), view.access.as_deref()), (EmbeddingSettings { model_id: Uuid::nil(), dimensions: Some(3) }, 3, Some("groups")));
			assert!(sharing(&pool, &stored).await?.is_empty() && targets(&pool, &stored).await?.is_none(), "nobody can use it, and every model may read it");

			let embed = insert_model(&pool, "embed").await?;
			refresh_references(&pool).await?;
			let complete = base(&pool, "Handbook").await?;
			assert_eq!(complete.external_view().map(|view| view.embedding.model_id), Some(embed));

			let rows = audit_rows(&pool).await?;
			start(&pool, &file).await?;
			assert_eq!(audit_rows(&pool).await?, rows, "nothing is written twice");
			start(&pool, &file.replace("handbook,", "handbook_v2,")).await?;
			let moved = base(&pool, "Handbook").await?;
			let view = moved.external_view().ok_or("no source")?;
			assert_eq!((moved.id, view.collection.as_str(), view.embedding.model_id), (complete.id, "handbook_v2", embed));
			Ok(())
		}

		#[sqlx::test]
		async fn sharing_and_models_follow_the_file(pool: PgPool) -> TestResult {
			let file = format!(
				"{PROVIDER}teams: {{ dev: {{ name: Development }}, ops: {{}} }}\nroles: {{ writers: {{ name: Writers, permissions: [] }} }}\n{STORAGE}  bases:\n    guide:\n      search_language: german\n      shared_with: {{ teams: [dev, ops, later], editors: {{ teams: [ops], roles: [writers] }} }}\n      allowed_models: {{ models: [main/embed, main/chat] }}\n"
			);
			start(&pool, &file).await?;
			let guide = base(&pool, "guide").await?;
			let shares = [
				(AssignmentKind::Role, "Writers".to_owned(), Some(AssignmentRole::Editor)),
				(AssignmentKind::Team, "Development".to_owned(), Some(AssignmentRole::Viewer)),
				(AssignmentKind::Team, "ops".to_owned(), Some(AssignmentRole::Editor)),
			];
			assert_eq!((guide.search_language.as_str(), sharing(&pool, &guide).await?), ("german", shares.to_vec()));
			let none = ModelTargets { removed: true, ..ModelTargets::default() };
			assert_eq!(targets(&pool, &guide).await?, Some(none), "while no model is known, none may read it");

			let chat = insert_model(&pool, "chat").await?;
			sqlx::query("INSERT INTO teams (name) VALUES ('Later')").execute(&pool).await?;
			refresh_references(&pool).await?;
			assert_eq!(sharing(&pool, &guide).await?.len(), 4);
			assert_eq!(targets(&pool, &guide).await?, Some(ModelTargets { models: vec![chat], ..ModelTargets::default() }));
			let rows = audit_rows(&pool).await?;
			start(&pool, &file).await?;
			assert_eq!(audit_rows(&pool).await?, rows, "nothing is written twice");

			let everyone = format!("{PROVIDER}{STORAGE}  bases: {{ guide: {{ shared_with: {{ everyone: true }} }} }}\n");
			start(&pool, &everyone).await?;
			let guide = base(&pool, "guide").await?;
			assert_eq!(sharing(&pool, &guide).await?.iter().map(|share| share.0).collect::<Vec<_>>(), [AssignmentKind::Everyone]);
			assert_eq!(targets(&pool, &guide).await?.map(|targets| targets.models), Some(vec![chat]), "the settings pages take over what the file leaves out");
			Ok(())
		}

		#[sqlx::test]
		async fn it_takes_over_its_namesake_and_releases_what_left_the_file(pool: PgPool) -> TestResult {
			start(&pool, &format!("{PROVIDER}{STORAGE}")).await?;
			let embed = insert_model(&pool, "embed").await?;
			refresh_references(&pool).await?;
			let admin = admin(&pool).await?;
			let save = |scope| SaveKnowledgeBaseRequest {
				name: "Guide".to_owned(),
				scope: Some(scope),
				..Default::default()
			};
			let owner = KnowledgeActor {
				create_personal: true,
				..KnowledgeActor::basic(insert_user(&pool, "owner").await?, false, false)
			};
			let personal = KnowledgeBase::create_managed(&pool, &owner, &save(KnowledgeScope::Personal)).await?;
			let shared = KnowledgeBase::create_managed(&pool, &admin, &save(KnowledgeScope::Installation)).await?;
			let file = format!("{PROVIDER}{STORAGE}  bases: {{ guide: {{ description: New, shared_with: {{ everyone: true }} }}, open: {{}} }}\n");
			start(&pool, &file).await?;
			let taken = KnowledgeBase::find(&pool, &admin, &shared).await?.ok_or("missing")?;
			assert_eq!((taken.name.as_str(), taken.description.as_deref(), taken.shared_with_everyone), ("guide", Some("New"), true));
			assert_eq!(KnowledgeBase::find(&pool, &owner, &personal).await?.ok_or("missing")?.description, None, "a personal one is never meant");
			upload(&pool, &taken, &admin.user_id).await?;
			sqlx::query("UPDATE knowledge_bases SET shared_with_everyone = true WHERE name = 'open'").execute(&pool).await?;

			start(&pool, PROVIDER).await?;
			let released = base(&pool, "guide").await?;
			assert!(!released.shared_with_everyone && released.document_count == 1, "nobody can use it, but its documents stay");
			assert!(base(&pool, "open").await?.shared_with_everyone, "the file did not set who can use this one");
			assert_eq!(connection(&pool, "store").await?.embedding_model_id, Some(embed));
			assert!(ConfigFileEntries::knowledge_parts(&pool).await?.is_empty());
			Ok(())
		}

		#[sqlx::test]
		async fn it_is_locked_part_by_part(pool: PgPool) -> TestResult {
			start(&pool, &format!("{PROVIDER}{STORAGE}  bases: {{ open: {{}}, closed: {{ shared_with: {{}}, allowed_models: {{ providers: [main] }} }} }}\n")).await?;
			let admin = admin(&pool).await?;
			let open = base(&pool, "open").await?;
			let closed = base(&pool, "closed").await?;
			let parts = ConfigFileEntries::knowledge_parts(&pool).await?;
			assert_eq!(parts.get(&open.id), Some(&vec![KnowledgePart::Settings]));
			assert_eq!(parts.get(&closed.id), Some(&vec![KnowledgePart::Settings, KnowledgePart::Sharing, KnowledgePart::Models]));
			let rename = SaveKnowledgeBaseRequest { name: "Mine".to_owned(), ..Default::default() };
			let nobody = ReplaceAssignmentsRequest { targets: Vec::new() };
			for base in [&open, &closed] {
				assert!(is_refused(base.update(&pool, &admin, &rename, None).await));
				assert!(is_refused(base.delete(&pool, &admin).await));
			}
			assert!(is_refused(closed.replace_assignments(&pool, &admin, &nobody).await));
			assert!(is_refused(closed.replace_model_access(&pool, &admin, &ModelTargets::default()).await));
			assert!(closed.assignments(&pool, &admin).await?.kinds.is_empty() && !open.assignments(&pool, &admin).await?.kinds.is_empty());
			assert!(!closed.model_access(&pool, &admin).await?.can_edit && open.model_access(&pool, &admin).await?.can_edit);
			open.replace_assignments(&pool, &admin, &nobody).await?;
			open.replace_model_access(&pool, &admin, &ModelTargets::default()).await?;

			load(&pool, None, &config_variable).await?;
			closed.update(&pool, &admin, &rename, None).await?;
			Ok(())
		}

		#[sqlx::test]
		async fn it_needs_a_connection_and_keeps_its_kind(pool: PgPool) -> TestResult {
			start(&pool, &format!("{PROVIDER}knowledge: {{ bases: {{ guide: {{}} }} }}\n")).await?;
			assert!(base(&pool, "guide").await.is_err(), "nothing stores its documents");
			let uploads = format!("{PROVIDER}{STORAGE}  bases: {{ guide: {{}} }}\n");
			start(&pool, &uploads).await?;
			assert_eq!(base(&pool, "guide").await?.connection_name, "store");
			start(&pool, &sources("")).await?;
			let error = start(&pool, &sources(&format!("  bases: {{ guide: {{ {SOURCE} }} }}\n"))).await.err().ok_or("it got a source")?.to_string();
			assert!(error.contains("`knowledge.bases.guide`"), "{error}");
			Ok(())
		}

		#[sqlx::test]
		async fn presets_search_them(pool: PgPool) -> TestResult {
			let file = |knowledge: &str| format!("{PROVIDER}tools: {{ knowledge_search: {{}} }}\n{STORAGE}  bases: {{ guide: {{}}, rules: {{}} }}\npresets: {{ helper: {{ model: main/chat, tools: [knowledge_search]{knowledge} }} }}\n");
			let attached = async || sqlx::query_scalar::<_, String>("SELECT kb.name FROM preset_knowledge_bases p JOIN knowledge_bases kb ON kb.id = p.knowledge_base_id ORDER BY kb.name").fetch_all(&pool).await;
			start(&pool, &file(", knowledge: [rules, guide, by-hand]")).await?;
			assert_eq!(attached().await?, ["guide", "rules"]);
			insert_model(&pool, "embed").await?;
			refresh_references(&pool).await?;
			let admin = admin(&pool).await?;
			for scope in [KnowledgeScope::Personal, KnowledgeScope::Installation] {
				let save = SaveKnowledgeBaseRequest { name: "By-Hand".to_owned(), scope: Some(scope), ..Default::default() };
				KnowledgeBase::create_managed(&pool, &KnowledgeActor { create_personal: true, ..admin.clone() }, &save).await?;
			}
			refresh_references(&pool).await?;
			crate::types::config_file::refresh_presets(&pool).await?;
			assert_eq!(attached().await?, ["By-Hand", "guide", "rules"]);
			let rows = audit_rows(&pool).await?;
			start(&pool, &file(", knowledge: [rules, guide, by-hand]")).await?;
			assert_eq!(audit_rows(&pool).await?, rows, "nothing is written twice");
			start(&pool, &file("")).await?;
			assert!(attached().await?.is_empty());
			Ok(())
		}
	}
}
