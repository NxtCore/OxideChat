#[cfg(test)]
mod sampling {
	use crate::types::ChatSampling;
	use serde_json::json;

	fn sampling(value: serde_json::Value) -> ChatSampling {
		serde_json::from_value(value).unwrap_or_default()
	}

	#[test]
	fn empty_and_in_range_values_are_valid() {
		assert!(ChatSampling::default().is_valid());
		let valid = sampling(json!({
			"temperature": 2.0,
			"top_p": 0.0,
			"max_tokens": 1,
			"frequency_penalty": -2.0,
			"presence_penalty": 2.0,
			"seed": -7,
			"custom": {"min_p": 0.05, "top_a": 0.1, "provider.option-x": {"nested": true}}
		}));
		assert!(valid.is_valid());
	}

	#[test]
	fn out_of_range_values_are_rejected() {
		for value in [
			json!({"temperature": 2.5}),
			json!({"temperature": -0.1}),
			json!({"top_p": 1.5}),
			json!({"frequency_penalty": -3}),
			json!({"presence_penalty": 2.1}),
			json!({"max_tokens": 0}),
		] {
			assert!(!sampling(value.clone()).is_valid(), "{value}");
		}
	}

	#[test]
	fn reserved_or_malformed_custom_keys_are_rejected() {
		for key in ["model", "Model", "messages", "stream", "tools", "allowed_providers", "Provider_Order", "", "has space", "quote\"key"] {
			let value = sampling(json!({"custom": {key: 1}}));
			assert!(!value.is_valid(), "{key}");
		}
		let long_key = "k".repeat(65);
		assert!(!sampling(json!({"custom": {long_key: 1}})).is_valid());
	}

	#[test]
	fn too_many_or_too_large_custom_fields_are_rejected() {
		let many: serde_json::Map<String, serde_json::Value> = (0..33).map(|i| (format!("field_{i}"), json!(i))).collect();
		assert!(!ChatSampling { custom: many, ..Default::default() }.is_valid());
		let large = sampling(json!({"custom": {"blob": "x".repeat(17 * 1024)}}));
		assert!(!large.is_valid());
	}

	#[test]
	fn serializes_without_unset_fields() -> Result<(), serde_json::Error> {
		let value = serde_json::to_value(sampling(json!({"temperature": 0.5})))?;
		assert_eq!(value, json!({"temperature": 0.5}));
		Ok(())
	}
}

#[cfg(test)]
mod merge {
	use crate::types::ChatSampling;
	use crate::types::chat::runner::request::{SamplingLayers, merge_sampling_with_priority};
	use serde_json::json;

	#[test]
	fn chat_values_apply_below_request_values() -> Result<(), serde_json::Error> {
		let chat: ChatSampling = serde_json::from_value(json!({"temperature": 0.3, "top_p": 0.9, "max_tokens": 200, "seed": 7}))?;
		let request: omniference::Sampling = serde_json::from_value(json!({"temperature": 1.1, "stop": []}))?;
		let merged = merge_sampling_with_priority(&SamplingLayers {
			request: Some(&request),
			chat: &chat,
			preset: None,
			config: None,
		});
		assert_eq!(merged.temperature, Some(1.1));
		assert_eq!(merged.top_p, Some(0.9));
		assert_eq!(merged.max_tokens, Some(200));
		assert_eq!(merged.seed, Some(7));
		Ok(())
	}

	#[test]
	fn an_empty_chat_sends_no_max_tokens() {
		let chat = ChatSampling::default();
		let merged = merge_sampling_with_priority(&SamplingLayers {
			request: None,
			chat: &chat,
			preset: None,
			config: None,
		});
		assert_eq!(merged.max_tokens, None);
		assert_eq!(merged.temperature, None);
	}
}

#[cfg(test)]
mod storage {
	use crate::tests::support::insert_user;
	use crate::types::{Chat, ChatSampling, Message};
	use serde_json::json;
	use sqlx::PgPool;

	type TestResult = Result<(), Box<dyn std::error::Error>>;

	#[sqlx::test(migrations = "./migrations")]
	async fn sampling_is_saved_per_chat_and_copied_to_branches(pool: PgPool) -> TestResult {
		let user_id = insert_user(&pool, "sampling").await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Sampling")).await?;
		let other = Chat::create(&pool, &user_id, None, Some("Other")).await?;
		assert_eq!(chat.sampling.0, ChatSampling::default());

		let sampling: ChatSampling = serde_json::from_value(json!({"temperature": 0.4, "custom": {"min_p": 0.1}}))?;
		let saved = Chat::set_sampling(&pool, &chat.id, &user_id, &sampling).await?.ok_or("chat missing")?;
		assert_eq!(saved.sampling.0, sampling);
		assert_eq!(saved.updated_at, chat.updated_at);

		let reloaded = Chat::find_by_id_and_user(&pool, &chat.id, &user_id).await?.ok_or("chat missing")?;
		assert_eq!(reloaded.sampling.0, sampling);
		let untouched = Chat::find_by_id_and_user(&pool, &other.id, &user_id).await?.ok_or("chat missing")?;
		assert_eq!(untouched.sampling.0, ChatSampling::default());

		let message = Message::create_user_message(&pool, &chat.id, "hi", None, &crate::types::ReasoningDetails::default()).await?;
		let (branch, _) = Chat::branch(&pool, &user_id, (&chat, &message), (None, Some("Branch"))).await?;
		assert_eq!(branch.sampling.0, sampling);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn other_users_cannot_change_a_chats_sampling(pool: PgPool) -> TestResult {
		let owner = insert_user(&pool, "owner").await?;
		let stranger = insert_user(&pool, "stranger").await?;
		let chat = Chat::create(&pool, &owner, None, None).await?;
		let sampling: ChatSampling = serde_json::from_value(json!({"temperature": 1.0}))?;
		assert!(Chat::set_sampling(&pool, &chat.id, &stranger, &sampling).await?.is_none());
		let reloaded = Chat::find_by_id_and_user(&pool, &chat.id, &owner).await?.ok_or("chat missing")?;
		assert_eq!(reloaded.sampling.0, ChatSampling::default());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_generated_title_never_replaces_an_existing_one(pool: PgPool) -> TestResult {
		let user_id = insert_user(&pool, "titles").await?;
		let chat = Chat::create(&pool, &user_id, None, None).await?;
		assert!(Chat::set_generated_title(&pool, &chat.id, "Generated").await?);
		assert!(!Chat::set_generated_title(&pool, &chat.id, "Second").await?);
		let reloaded = Chat::find_by_id_and_user(&pool, &chat.id, &user_id).await?.ok_or("chat missing")?;
		assert_eq!(reloaded.title.as_deref(), Some("Generated"));
		assert_eq!(reloaded.updated_at, chat.updated_at);
		Ok(())
	}
}

#[cfg(test)]
mod branch_workspace {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{Chat, User};
	use axum::body::Body;
	use axum::http::{Request, StatusCode};
	use sqlx::PgPool;
	use tower::ServiceExt;
	use uuid::Uuid;

	async fn workspace(pool: &PgPool, user_id: Uuid) -> TestResult<Uuid> {
		Ok(sqlx::query_scalar("INSERT INTO workspaces (user_id, name) VALUES ($1, 'Private') RETURNING id")
			.bind(user_id)
			.fetch_one(pool)
			.await?)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_branch_cannot_be_put_into_another_users_workspace(pool: PgPool) -> TestResult {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let user_id = create_user(&pool).await?;
		let other_id = create_user(&pool).await?;
		User::find_by_id(&pool, &user_id).await?.ok_or("user")?.set_roles(&pool, &["user".to_owned()]).await?;
		let session = Uuid::new_v4();
		User::insert_session(&pool, session, &user_id, chrono::Utc::now() + chrono::Duration::days(1)).await?;
		let own = workspace(&pool, user_id).await?;
		let foreign = workspace(&pool, other_id).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Source")).await?;
		let message_id: Uuid = sqlx::query_scalar("INSERT INTO messages (chat_id, role, content) VALUES ($1, 'user', 'hi') RETURNING id")
			.bind(chat.id)
			.fetch_one(&pool)
			.await?;

		let router = crate::routes::build_router(crate::tests::gateway::support::job_state(pool.clone()));
		let branch = |workspace_id: Uuid| {
			Request::builder()
				.method("POST")
				.uri(format!("/api/v1/chats/{}/messages/{message_id}/branch", chat.id))
				.header("content-type", "application/json")
				.header("cookie", format!("{}={session}", crate::utils::auth::SESSION_COOKIE_NAME))
				.body(Body::from(serde_json::json!({ "workspace_id": workspace_id }).to_string()))
		};
		assert_eq!(router.clone().oneshot(branch(foreign)?).await?.status(), StatusCode::NOT_FOUND);
		let foreign_chats: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chats WHERE workspace_id = $1").bind(foreign).fetch_one(&pool).await?;
		assert_eq!(foreign_chats, 0);
		assert!(router.oneshot(branch(own)?).await?.status().is_success());
		Ok(())
	}
}

#[cfg(test)]
mod guard_blocked_history {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::chat::runner::history::get_omni_messages;
	use crate::types::*;
	use sqlx::PgPool;
	use uuid::Uuid;

	#[sqlx::test(migrations = "./migrations")]
	async fn a_blocked_user_message_stays_listed_but_leaves_the_history(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Guarded")).await?;
		let mut ids = Vec::new();
		for text in ["secret", "hello"] {
			let id: Uuid = sqlx::query_scalar("INSERT INTO messages (chat_id, role, content) VALUES ($1, 'user', $2) RETURNING id")
				.bind(chat.id)
				.bind(text)
				.fetch_one(&pool)
				.await?;
			ids.push(id);
		}
		let before = Message::active_prompt_bytes(&pool, &chat.id).await?.total;
		Message::mark_guard_blocked(&pool, &ids[0]).await?;

		let listed = Message::list_active_by_chat(&pool, &chat.id).await?;
		assert_eq!(listed.len(), 2);
		assert!(listed.iter().any(|m| m.guard_blocked && m.id == ids[0]));
		assert!(ChatMessageResponse::from(listed[0].clone()).blocked);

		let history = get_omni_messages(&pool, user_id, listed, (false, false), None).await?;
		assert_eq!(history.len(), 1);
		assert!(Message::active_prompt_bytes(&pool, &chat.id).await?.total < before);
		Ok(())
	}
}

#[cfg(test)]
mod easter_eggs {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{EasterEgg, PreferencesResponse, UpdatePreferencesRequest, UserPreferences};
	use sqlx::PgPool;

	fn request(json: &str) -> serde_json::Result<UpdatePreferencesRequest> {
		serde_json::from_str(json)
	}

	#[sqlx::test]
	async fn found_eggs_are_added_and_kept_when_turned_off(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		sqlx::query("INSERT INTO user_preferences (user_id) VALUES ($1)").bind(user_id).execute(&pool).await?;
		let fresh = PreferencesResponse::from(UserPreferences::upsert(&pool, &user_id, &request("{}")?).await?);
		assert!(fresh.easter_eggs.enabled);
		assert!(fresh.easter_eggs.found.is_empty());

		UserPreferences::upsert(&pool, &user_id, &request(r#"{"easter_eggs": {"found": ["le_chonk", "nano"]}}"#)?).await?;
		let prefs = UserPreferences::upsert(&pool, &user_id, &request(r#"{"easter_eggs": {"enabled": false, "found": ["nano", "flash"]}}"#)?).await?;
		let mut found = PreferencesResponse::from(prefs).easter_eggs.found;
		found.sort_by_key(|egg| egg.as_str());
		assert_eq!(found, [EasterEgg::Flash, EasterEgg::LeChonk, EasterEgg::Nano]);

		let prefs = PreferencesResponse::from(UserPreferences::upsert(&pool, &user_id, &request(r#"{"easter_eggs": {"enabled": true}}"#)?).await?);
		assert!(prefs.easter_eggs.enabled);
		assert_eq!(prefs.easter_eggs.found.len(), 3);
		Ok(())
	}

	#[test]
	fn unknown_egg_is_rejected() {
		assert!(request(r#"{"easter_eggs": {"found": ["wumpus"]}}"#).is_err());
	}
}

#[cfg(test)]
mod search {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{Chat, ChatSearchParams, PageQuery, Workspace};
	use sqlx::PgPool;
	use uuid::Uuid;

	#[test]
	fn query_validation_rejects_empty_and_oversized() {
		let empty = ChatSearchParams { q: "   ".to_owned(), workspace_id: None, include_archived: false };
		assert!(empty.validated_query().is_none());

		let too_long = ChatSearchParams { q: "a".repeat(257), workspace_id: None, include_archived: false };
		assert!(too_long.validated_query().is_none());

		let ok = ChatSearchParams { q: "  rust tokio  ".to_owned(), workspace_id: None, include_archived: false };
		assert_eq!(ok.validated_query(), Some("rust tokio"));
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn search_matches_titles_and_active_messages_with_scoping_and_pagination(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let other_id = create_user(&pool).await?;
		let ws_default = Workspace::create(&pool, &user_id, "Default", None, None, true).await?;
		let ws_work = Workspace::create(&pool, &user_id, "Work", None, None, false).await?;

		let title_chat = Chat::create(&pool, &user_id, Some(&ws_default.id), Some("Kubernetes deployment guide")).await?;
		let msg_chat = Chat::create(&pool, &user_id, Some(&ws_work.id), Some("Weekly notes")).await?;
		sqlx::query("INSERT INTO messages (chat_id, role, content, is_active_fork) VALUES ($1, 'user', 'How do I debug kubernetes pods?', TRUE)")
			.bind(msg_chat.id)
			.execute(&pool)
			.await?;
		// Inactive fork should NOT match
		let inactive_chat = Chat::create(&pool, &user_id, Some(&ws_default.id), Some("Old fork")).await?;
		sqlx::query("INSERT INTO messages (chat_id, role, content, is_active_fork) VALUES ($1, 'user', 'kubernetes inactive fork text', FALSE)")
			.bind(inactive_chat.id)
			.execute(&pool)
			.await?;
		// Archived chat should only match when include_archived = true
		let archived_chat = Chat::create(&pool, &user_id, Some(&ws_default.id), Some("Archived kubernetes notes")).await?;
		sqlx::query("UPDATE chats SET is_archived = TRUE WHERE id = $1").bind(archived_chat.id).execute(&pool).await?;
		// Subagent chat should NEVER match
		sqlx::query("INSERT INTO chats (user_id, title, parent_chat_id, subagent_status) VALUES ($1, 'Kubernetes subagent', $2, 'done')")
			.bind(user_id)
			.bind(title_chat.id)
			.execute(&pool)
			.await?;
		// Another user's chat should NEVER match
		let _other_chat = Chat::create(&pool, &other_id, None, Some("Kubernetes secret")).await?;

		// Search all active chats for user
		let page_all = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		let ids: Vec<Uuid> = page_all.items.iter().map(|r| r.chat.id).collect();
		assert_eq!(ids.len(), 2);
		assert!(ids.contains(&title_chat.id));
		assert!(ids.contains(&msg_chat.id));
		assert!(!page_all.has_more);
		let msg_hit = page_all.items.iter().find(|r| r.chat.id == msg_chat.id).ok_or("msg hit missing")?;
		assert_eq!(msg_hit.matched_in, "message");
		assert!(msg_hit.snippet.as_deref().is_some_and(|s| s.to_lowercase().contains("kubernetes")));

		// Workspace scoping
		let ws_page = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: Some(ws_work.id), include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(ws_page.items.len(), 1);
		assert_eq!(ws_page.items[0].chat.id, msg_chat.id);

		// Include archived
		let archived_page = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: None, include_archived: true },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(archived_page.items.len(), 3);
		assert!(archived_page.items.iter().any(|r| r.chat.id == archived_chat.id));

		// Pagination with size = 1
		let p1 = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(1) },
		)
		.await?;
		assert_eq!(p1.items.len(), 1);
		assert!(p1.has_more);

		let p2 = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(2), size: Some(1) },
		)
		.await?;
		assert_eq!(p2.items.len(), 1);
		assert!(!p2.has_more);
		assert_ne!(p1.items[0].chat.id, p2.items[0].chat.id);

		// Special characters and punctuation never fail
		let punct = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "!!! & | (kubernetes) \"pods\" --".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(punct.items.len(), 1);
		assert_eq!(punct.items[0].chat.id, msg_chat.id);

		let only_punct = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "!!! --- ???".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert!(only_punct.items.is_empty());
		Ok(())
	}
}

#[cfg(test)]
mod import {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{Chat, ChatImportError, Message, Workspace, parse_import_payload};
	use serde_json::json;
	use sqlx::PgPool;
	use uuid::Uuid;

	#[test]
	fn parses_oxidechat_single_and_multi_exports() -> TestResult {
		let single = json!({
			"chat": {"id": Uuid::new_v4(), "title": "Single Chat", "is_pinned": true},
			"messages": [
				{"role": "user", "content": "Hello"},
				{"role": "assistant", "content": "Hi there!", "reasoning_content": "thought"}
			]
		});
		let parsed = parse_import_payload(&serde_json::to_vec(&single)?)?;
		assert_eq!(parsed.chats.len(), 1);
		assert_eq!(parsed.skipped_count, 0);
		assert_eq!(parsed.chats[0].title.as_deref(), Some("Single Chat"));
		assert!(parsed.chats[0].is_pinned);
		assert_eq!(parsed.chats[0].messages.len(), 2);
		assert_eq!(parsed.chats[0].messages[1].reasoning_content.as_deref(), Some("thought"));

		let multi = json!([
			single,
			{"chat": {"title": "Empty Chat"}, "messages": []}
		]);
		let parsed_multi = parse_import_payload(&serde_json::to_vec(&multi)?)?;
		assert_eq!(parsed_multi.chats.len(), 1);
		assert_eq!(parsed_multi.skipped_count, 1);
		assert_eq!(parsed_multi.warnings.len(), 1);
		Ok(())
	}

	#[test]
	fn parses_chatgpt_mapping_graph_in_chronological_order_and_skips_hidden_or_tool_nodes() -> TestResult {
		let payload = json!([
			{
				"title": "ChatGPT Migration",
				"create_time": 1_700_000_000.0,
				"update_time": 1_700_000_100.0,
				"current_node": "n4",
				"mapping": {
					"root": {"id": "root", "parent": null, "children": ["n1"], "message": null},
					"n1": {
						"id": "n1",
						"parent": "root",
						"children": ["n2", "abandoned"],
						"message": {
							"author": {"role": "system"},
							"create_time": 1_700_000_001.0,
							"content": {"content_type": "text", "parts": ["system prompt"]},
							"metadata": {"is_visually_hidden_from_conversation": true}
						}
					},
					"abandoned": {
						"id": "abandoned",
						"parent": "n1",
						"children": [],
						"message": {
							"author": {"role": "user"},
							"create_time": 1_700_000_002.0,
							"content": {"content_type": "text", "parts": ["abandoned branch"]}
						}
					},
					"n2": {
						"id": "n2",
						"parent": "n1",
						"children": ["n3"],
						"message": {
							"author": {"role": "user"},
							"create_time": 1_700_000_010.0,
							"content": {"content_type": "text", "parts": ["What is Rust?"]}
						}
					},
					"n3": {
						"id": "n3",
						"parent": "n2",
						"children": ["n4"],
						"message": {
							"author": {"role": "tool"},
							"create_time": 1_700_000_015.0,
							"content": {"content_type": "text", "parts": ["tool output"]}
						}
					},
					"n4": {
						"id": "n4",
						"parent": "n3",
						"children": [],
						"message": {
							"author": {"role": "assistant"},
							"create_time": 1_700_000_020.0,
							"content": {"content_type": "text", "parts": ["Rust is a systems language."]}
						}
					}
				}
			}
		]);
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		assert_eq!(parsed.chats[0].title.as_deref(), Some("ChatGPT Migration"));
		assert_eq!(parsed.chats[0].messages.len(), 2);
		assert_eq!(parsed.chats[0].messages[0].role, "user");
		assert_eq!(parsed.chats[0].messages[0].content, "What is Rust?");
		assert_eq!(parsed.chats[0].messages[1].role, "assistant");
		assert_eq!(parsed.chats[0].messages[1].content, "Rust is a systems language.");
		Ok(())
	}

	#[test]
	fn rejects_malformed_and_unsupported_payloads() {
		assert!(matches!(parse_import_payload(b"{not json"), Err(ChatImportError::InvalidJson)));
		assert!(matches!(parse_import_payload(b"{\"foo\": \"bar\"}"), Err(ChatImportError::UnsupportedFormat)));
		assert!(matches!(parse_import_payload(b"[]"), Err(ChatImportError::EmptyImport)));
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn import_persists_chats_with_fresh_ids_and_enforces_workspace_ownership(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let other_id = create_user(&pool).await?;
		let own_ws = Workspace::create(&pool, &user_id, "Mine", None, None, true).await?;
		let foreign_ws = Workspace::create(&pool, &other_id, "Theirs", None, None, true).await?;

		let original_id = Uuid::new_v4();
		let payload = serde_json::to_vec(&json!({
			"chat": {"id": original_id, "title": "Imported Conversation"},
			"messages": [
				{"role": "user", "content": "First question"},
				{"role": "assistant", "content": "First answer"}
			]
		}))?;

		// Foreign workspace must fail with WorkspaceNotFound
		let err = Chat::import_from_bytes(&pool, &user_id, Some(&foreign_ws.id), &payload).await.unwrap_err();
		assert!(matches!(err, ChatImportError::WorkspaceNotFound));

		// Own workspace succeeds with fresh UUID and linked parent_id chain
		let imported = Chat::import_from_bytes(&pool, &user_id, Some(&own_ws.id), &payload).await?;
		assert_eq!(imported.imported_count, 1);
		assert_eq!(imported.skipped_count, 0);
		let created = &imported.chats[0];
		assert_ne!(created.id, original_id);
		assert_eq!(created.workspace_id, Some(own_ws.id));
		assert_eq!(created.title.as_deref(), Some("Imported Conversation"));
		assert_eq!(created.message_count, 2);

		let msgs = Message::list_active_by_chat(&pool, &created.id).await?;
		assert_eq!(msgs.len(), 2);
		assert_eq!(msgs[0].role, "user");
		assert_eq!(msgs[0].parent_id, None);
		assert_eq!(msgs[1].role, "assistant");
		assert_eq!(msgs[1].parent_id, Some(msgs[0].id));
		Ok(())
	}
}

#[cfg(test)]
mod perf_regressions {
	use crate::tests::support::{TestResult, insert_user};
	use crate::types::chat::runner::history::get_omni_messages;
	use crate::types::{Chat, Message, RunningTurns, set_image_caption, store_from_data_uri};
	use sqlx::PgPool;

	const PNG_1X1: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

	async fn insert_msg(pool: &PgPool, chat_id: &uuid::Uuid, role: &str, content: &str, parent_id: Option<&uuid::Uuid>) -> Result<Message, sqlx::Error> {
		sqlx::query_as::<_, Message>(
			"INSERT INTO messages (chat_id, role, content, parent_id) VALUES ($1, $2, $3, $4) RETURNING *",
		)
		.bind(chat_id)
		.bind(role)
		.bind(content)
		.bind(parent_id)
		.fetch_one(pool)
		.await
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn branch_copies_messages_in_order_with_parents_timestamps_knowledge_and_pins(pool: PgPool) -> TestResult {
		let user = insert_user(&pool, "branch_copy").await?;
		let src = Chat::create(&pool, &user, None, Some("Source")).await?;
		let (_, model_id) = crate::tests::gateway::support::create_provider_model(&pool, "Branch Provider", "branch-model").await?;
		let connection_id: uuid::Uuid = sqlx::query_scalar("INSERT INTO rag_connections (name, kind, mode) VALUES ('Branch connection', 'pgvector', 'managed') RETURNING id")
			.fetch_one(&pool)
			.await?;
		let knowledge_base_id: uuid::Uuid = sqlx::query_scalar(
			"INSERT INTO knowledge_bases (name, connection_id, scope, owner_id, created_by) VALUES ('Branch base', $1, 'personal', $2, $2) RETURNING id",
		)
		.bind(connection_id)
		.bind(user)
		.fetch_one(&pool)
		.await?;
		sqlx::query("INSERT INTO chat_knowledge_sources (chat_id, knowledge_base_id) VALUES ($1, $2)")
			.bind(src.id)
			.bind(knowledge_base_id)
			.execute(&pool)
			.await?;
		sqlx::query("INSERT INTO chat_knowledge_bases (chat_id, knowledge_base_id) VALUES ($1, $2)")
			.bind(src.id)
			.bind(knowledge_base_id)
			.execute(&pool)
			.await?;
		crate::types::route_pins::RoutePin::pin_chat(&pool, &src.id, &model_id, None).await?;

		let m1 = insert_msg(&pool, &src.id, "user", "first", None).await?;
		let m2 = insert_msg(&pool, &src.id, "assistant", "second", Some(&m1.id)).await?;
		let m3 = insert_msg(&pool, &src.id, "user", "third", Some(&m2.id)).await?;
		let m4 = insert_msg(&pool, &src.id, "assistant", "fourth", Some(&m3.id)).await?;

		let (branch, source_messages) = Chat::branch(&pool, &user, (&src, &m4), (None, Some("Dest"))).await?;
		assert_eq!(source_messages.iter().map(|m| m.id).collect::<Vec<_>>(), vec![m1.id, m2.id, m3.id, m4.id]);
		assert_eq!(branch.title.as_deref(), Some("Dest"));
		assert_eq!(branch.branched_from_chat_id, Some(src.id));
		assert_eq!(branch.branched_from_message_id, Some(m4.id));

		let mut tx = pool.begin().await?;
		assert!(Message::copy_to_chat_in(&mut *tx, &branch.id, &[]).await?.is_empty());
		tx.commit().await?;

		let copied = Message::list_active_by_chat(&pool, &branch.id).await?;
		assert_eq!(copied.len(), 4);
		assert_eq!(copied.iter().map(|m| m.content.as_str()).collect::<Vec<_>>(), ["first", "second", "third", "fourth"]);
		assert_eq!(copied[0].parent_id, None);
		assert_eq!(copied[1].parent_id, Some(copied[0].id));
		assert_eq!(copied[2].parent_id, Some(copied[1].id));
		assert_eq!(copied[3].parent_id, Some(copied[2].id));
		assert_eq!(copied[0].created_at, m1.created_at);
		assert_eq!(copied[2].created_at, m3.created_at);
		assert_eq!(copied[3].created_at, m4.created_at);

		let branch_sources: Vec<uuid::Uuid> = sqlx::query_scalar("SELECT knowledge_base_id FROM chat_knowledge_sources WHERE chat_id = $1")
			.bind(branch.id)
			.fetch_all(&pool)
			.await?;
		assert_eq!(branch_sources, vec![knowledge_base_id]);
		assert_eq!(crate::types::rag::KnowledgeBase::chat_ids(&pool, &branch.id).await?, vec![knowledge_base_id]);
		let pin = crate::types::route_pins::RoutePin::guard_for_chat(&pool, &branch.id).await?.ok_or("branch lost the pin")?;
		assert_eq!(pin.model_id, Some(model_id));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn with_messages_returns_active_fork_counts_and_empty_chat(pool: PgPool) -> TestResult {
		let user = insert_user(&pool, "chat_open").await?;
		let turns = RunningTurns::default();

		let empty = Chat::create(&pool, &user, None, Some("Empty")).await?;
		let empty_resp = Chat::with_messages(&pool, &empty.id, &user, &turns).await?.ok_or("missing empty chat")?;
		assert!(empty_resp.messages.is_empty());
		assert_eq!(empty_resp.chat.message_count, 0);
		assert_eq!(empty_resp.chat.last_message_at, None);

		let chat = Chat::create(&pool, &user, None, Some("Populated")).await?;
		let m1 = insert_msg(&pool, &chat.id, "user", "hi", None).await?;
		let alt = insert_msg(&pool, &chat.id, "user", "alt", None).await?;
		sqlx::query("UPDATE messages SET is_active_fork = false WHERE id = $1").bind(alt.id).execute(&pool).await?;
		let _m2 = insert_msg(&pool, &chat.id, "assistant", "hello", Some(&m1.id)).await?;

		let resp = Chat::with_messages(&pool, &chat.id, &user, &turns).await?.ok_or("missing chat")?;
		assert_eq!(resp.messages.len(), 2);
		assert_eq!(resp.messages[0].sibling_count, 2);
		assert_eq!(resp.chat.message_count, 3);
		assert!(resp.chat.last_message_at.is_some());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn get_omni_messages_hydrates_multiple_images_and_captions(pool: PgPool) -> TestResult {
		use crate::types::MessagePart;

		let user = insert_user(&pool, "history_imgs").await?;
		let chat = Chat::create(&pool, &user, None, Some("Images")).await?;
		let data_uri = format!("data:image/png;base64,{PNG_1X1}");
		let mut parts = Vec::new();
		for i in 0..5 {
			let img = store_from_data_uri(&pool, &data_uri, Some(user), None).await?;
			set_image_caption(&pool, img.id, &format!("caption-{i}")).await?;
			parts.push(MessagePart::Image { image_id: img.id.to_string() });
		}
		let mut msg = insert_msg(&pool, &chat.id, "assistant", "", None).await?;
		msg.content_parts = Some(serde_json::to_value(&parts)?);

		let vision = get_omni_messages(&pool, user, vec![msg.clone()], (true, false), None).await?;
		assert_eq!(vision.len(), 1);
		let image_parts = vision[0].parts.iter().filter(|p| matches!(p, omniference::types::ContentPart::ImageUrl { .. })).count();
		assert_eq!(image_parts, 4);
		let vision_text: String = vision[0]
			.parts
			.iter()
			.filter_map(|p| match p {
				omniference::types::ContentPart::Text(t) => Some(t.as_str()),
				_ => None,
			})
			.collect();
		assert!(vision_text.contains("caption-0"), "oldest image should fall back to caption: {vision_text}");

		let non_vision = get_omni_messages(&pool, user, vec![msg], (false, false), None).await?;
		let text: String = non_vision[0]
			.parts
			.iter()
			.filter_map(|p| match p {
				omniference::types::ContentPart::Text(t) => Some(t.as_str()),
				_ => None,
			})
			.collect();
		for i in 0..5 {
			assert!(text.contains(&format!("caption-{i}")), "missing caption-{i} in {text}");
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_failed_branch_keeps_no_new_chat_or_messages(pool: PgPool) -> TestResult {
		let user = insert_user(&pool, "branch_atomic").await?;
		let src = Chat::create(&pool, &user, None, Some("Source")).await?;
		let first = insert_msg(&pool, &src.id, "user", "first", None).await?;
		let second = insert_msg(&pool, &src.id, "assistant", "explode", Some(&first.id)).await?;
		sqlx::query(
			"CREATE FUNCTION fail_branch_copy_trigger() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'branch copy failed'; END; $$ LANGUAGE plpgsql",
		)
		.execute(&pool)
		.await?;
		sqlx::query("CREATE TRIGGER fail_branch_copy BEFORE INSERT ON messages FOR EACH ROW EXECUTE FUNCTION fail_branch_copy_trigger()")
			.execute(&pool)
			.await?;

		let result = Chat::branch(&pool, &user, (&src, &second), (None, Some("Dest"))).await;
		assert!(result.is_err());
		let chats: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chats WHERE user_id = $1").bind(user).fetch_one(&pool).await?;
		assert_eq!(chats, 1);
		let copied: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE chat_id <> $1").bind(src.id).fetch_one(&pool).await?;
		assert_eq!(copied, 0);
		let kept: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE chat_id = $1").bind(src.id).fetch_one(&pool).await?;
		assert_eq!(kept, 2);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn branching_at_a_user_message_copies_only_the_messages_before_it(pool: PgPool) -> TestResult {
		let user = insert_user(&pool, "branch_user_message").await?;
		let src = Chat::create(&pool, &user, None, Some("Source")).await?;
		let first = insert_msg(&pool, &src.id, "user", "first", None).await?;
		let second = insert_msg(&pool, &src.id, "assistant", "second", Some(&first.id)).await?;
		let third = insert_msg(&pool, &src.id, "user", "third", Some(&second.id)).await?;
		let _fourth = insert_msg(&pool, &src.id, "assistant", "fourth", Some(&third.id)).await?;

		let (branch, source_messages) = Chat::branch(&pool, &user, (&src, &third), (None, Some("Dest"))).await?;
		assert_eq!(source_messages.iter().map(|m| m.id).collect::<Vec<_>>(), vec![first.id, second.id]);
		let copied = Message::list_active_by_chat(&pool, &branch.id).await?;
		assert_eq!(copied.iter().map(|m| m.content.as_str()).collect::<Vec<_>>(), ["first", "second"]);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn repeated_images_and_pdfs_in_a_history_are_each_sent_in_full(pool: PgPool) -> TestResult {
		use crate::types::{ChatAttachment, CostDetails, ReasoningDetails, RequestSettings, StreamingUserMessageCreate, UsageDetails};
		const PDF: &[u8] = include_bytes!("fixtures/two_pages.pdf");

		crate::config::Config::init(&pool).await?;
		let user = insert_user(&pool, "history_repeat").await?;
		let chat = Chat::create(&pool, &user, None, Some("Repeat")).await?;
		let image = store_from_data_uri(&pool, &format!("data:image/png;base64,{PNG_1X1}"), Some(user), None).await?;
		let pdf = ChatAttachment::upload(&pool, &user, "report.pdf.txt", b"Hello page one").await.map_err(|error| error.to_string())?;
		sqlx::query("UPDATE files SET data = $1, filename = 'report.pdf', mime_type = 'application/pdf' WHERE id = $2")
			.bind(PDF)
			.bind(pdf.id)
			.execute(&pool)
			.await?;
		let parts = serde_json::json!([
			{"type": "image", "image_id": image.id.to_string()},
			{"type": "image", "image_id": image.id.to_string()},
			{"type": "file", "attachment_id": pdf.id, "filename": "report.pdf"},
			{"type": "file", "attachment_id": pdf.id, "filename": "report.pdf"}
		]);
		Message::create_streaming_user(
			&pool,
			StreamingUserMessageCreate {
				chat_id: &chat.id,
				content: "look",
				content_parts: Some(&parts),
				model_id: None,
				reasoning_details: &ReasoningDetails::default(),
				usage_details: &UsageDetails::default(),
				cost_details: &CostDetails::default(),
				request_settings: &RequestSettings::default(),
				parent_id: None,
			},
		)
		.await?;
		let messages = Message::list_active_by_chat(&pool, &chat.id).await?;
		let expected_image = format!("data:image/png;base64,{PNG_1X1}");
		let expected_pdf = ChatAttachment::encode_pdf_data_uri(PDF);
		let check = |history: Vec<omniference::types::Message>| {
			let image_uris: Vec<&str> = history[0]
				.parts
				.iter()
				.filter_map(|part| match part {
					omniference::types::ContentPart::ImageUrl { url, mime } => {
						assert_eq!(mime.as_deref(), Some("image/png"));
						Some(url.as_str())
					}
					_ => None,
				})
				.collect();
			assert_eq!(image_uris, vec![expected_image.as_str(), expected_image.as_str()]);
			let pdf_data: Vec<&str> = history[0]
				.parts
				.iter()
				.filter_map(|part| match part {
					omniference::types::ContentPart::File { filename, file_data, .. } => {
						assert_eq!(filename.as_deref(), Some("report.pdf"));
						file_data.as_deref()
					}
					_ => None,
				})
				.collect();
			assert_eq!(pdf_data, vec![expected_pdf.as_str(), expected_pdf.as_str()]);
		};

		let history = get_omni_messages(&pool, user, messages.clone(), (true, true), None).await?;
		check(history);

		let prefetched = ChatAttachment::find_for_user(&pool, &user, &[pdf.id]).await?;
		let history = get_omni_messages(&pool, user, messages, (true, true), Some(&prefetched)).await?;
		check(history);
		Ok(())
	}
}
