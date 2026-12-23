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

#[cfg(test)]
mod list {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{Chat, ChatListParams};
	use sqlx::PgPool;
	use uuid::Uuid;

	#[test]
	fn an_incomplete_cursor_is_refused() {
		assert!(matches!(ChatListParams::default().cursor(), Ok(None)));
		let partial = ChatListParams { before_id: Some(Uuid::new_v4()), before_pinned: Some(false), ..Default::default() };
		assert!(partial.cursor().is_err());
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn cursor_paging_returns_each_chat_exactly_once_when_page_one_chat_is_archived(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let mut all_ids = Vec::new();
		for i in 0..6 {
			let chat = Chat::create(&pool, &user_id, None, Some(&format!("Chat {i}"))).await?;
			sqlx::query("UPDATE chats SET updated_at = NOW() + ($1 || ' seconds')::interval WHERE id = $2")
				.bind(i)
				.bind(chat.id)
				.execute(&pool)
				.await?;
			all_ids.push(chat.id);
		}

		let page1 = Chat::list_by_user(&pool, &user_id, &ChatListParams::default(), 3, 0).await?;
		assert_eq!(page1.len(), 3);
		let last = page1.last().ok_or("page 1 empty")?;
		let cursor = ChatListParams {
			before_pinned: Some(last.is_pinned),
			before_updated_at: Some(last.updated_at),
			before_id: Some(last.id),
			..Default::default()
		};

		sqlx::query("UPDATE chats SET is_archived = TRUE WHERE id = $1").bind(page1[0].id).execute(&pool).await?;

		let page2 = Chat::list_by_user(&pool, &user_id, &cursor, 10, 0).await?;
		let page1_ids: Vec<Uuid> = page1.iter().map(|c| c.id).collect();
		let mut seen: Vec<Uuid> = page1_ids.into_iter().chain(page2.iter().map(|c| c.id)).collect();
		seen.sort();
		all_ids.sort();
		assert_eq!(seen, all_ids);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn cursor_paging_returns_each_chat_exactly_once_when_page_one_chat_is_deleted(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let mut all_ids = Vec::new();
		for i in 0..6 {
			let chat = Chat::create(&pool, &user_id, None, Some(&format!("Chat {i}"))).await?;
			sqlx::query("UPDATE chats SET updated_at = NOW() + ($1 || ' seconds')::interval WHERE id = $2")
				.bind(i)
				.bind(chat.id)
				.execute(&pool)
				.await?;
			all_ids.push(chat.id);
		}

		let page1 = Chat::list_by_user(&pool, &user_id, &ChatListParams::default(), 3, 0).await?;
		assert_eq!(page1.len(), 3);
		let last = page1.last().ok_or("page 1 empty")?;
		let cursor = ChatListParams {
			before_pinned: Some(last.is_pinned),
			before_updated_at: Some(last.updated_at),
			before_id: Some(last.id),
			..Default::default()
		};

		sqlx::query("DELETE FROM chats WHERE id = $1").bind(page1[0].id).execute(&pool).await?;

		let page2 = Chat::list_by_user(&pool, &user_id, &cursor, 10, 0).await?;
		let page1_ids: Vec<Uuid> = page1.iter().map(|c| c.id).collect();
		let mut seen: Vec<Uuid> = page1_ids.into_iter().chain(page2.iter().map(|c| c.id)).collect();
		seen.sort();
		all_ids.sort();
		assert_eq!(seen, all_ids);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn equal_updated_at_values_order_by_id_desc(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let fixed_time = chrono::Utc::now();
		for i in 0..3 {
			let chat = Chat::create(&pool, &user_id, None, Some(&format!("Chat {i}"))).await?;
			sqlx::query("UPDATE chats SET updated_at = $1 WHERE id = $2")
				.bind(fixed_time)
				.bind(chat.id)
				.execute(&pool)
				.await?;
		}

		let listed = Chat::list_by_user(&pool, &user_id, &ChatListParams::default(), 10, 0).await?;
		assert_eq!(listed.len(), 3);
		for window in listed.windows(2) {
			assert!(window[0].id > window[1].id, "expected id DESC tie-breaker");
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn archived_only_lists_only_archived_chats(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let active = Chat::create(&pool, &user_id, None, Some("Active")).await?;
		let archived = Chat::create(&pool, &user_id, None, Some("Archived")).await?;
		sqlx::query("UPDATE chats SET is_archived = TRUE WHERE id = $1").bind(archived.id).execute(&pool).await?;

		let params = ChatListParams { archived_only: true, ..Default::default() };
		let listed = Chat::list_by_user(&pool, &user_id, &params, 10, 0).await?;
		assert_eq!(listed.len(), 1);
		assert_eq!(listed[0].id, archived.id);
		assert_ne!(listed[0].id, active.id);

		let params_both = ChatListParams { archived_only: true, include_archived: true, ..Default::default() };
		let listed_both = Chat::list_by_user(&pool, &user_id, &params_both, 10, 0).await?;
		assert_eq!(listed_both.len(), 1, "archived_only wins over include_archived");
		assert_eq!(listed_both[0].id, archived.id);
		Ok(())
	}
}
