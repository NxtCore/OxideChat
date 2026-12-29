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
	fn chat_prompt_accepts_unicode_and_rejects_oversized_or_invalid_text() {
		assert!(sampling(json!({"system_prompt": "ü".repeat(50_000)})).is_valid());
		assert!(!sampling(json!({"system_prompt": "x".repeat(50_001)})).is_valid());
		assert!(!sampling(json!({"system_prompt": "x\0y"})).is_valid());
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

		let sampling: ChatSampling = serde_json::from_value(json!({"system_prompt": "Keep it short.", "temperature": 0.4, "custom": {"min_p": 0.1}}))?;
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
mod temporary_chats {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{Chat, ChatAttachment, ChatListParams, ChatSearchParams, CreateChatRequest, Message, PageQuery, ReasoningDetails, TemporaryChatSettings, UpdateChatRequest, Workspace, delete_unreferenced_images, store_image};
	use chrono::{DateTime, Utc};
	use sqlx::PgPool;

	#[sqlx::test(migrations = "./migrations")]
	async fn temporary_chats_are_hidden_from_lists_and_workspace_counts_until_saved(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let workspace = Workspace::create(&pool, &user_id, "Default", None, None, true).await?;

		let saved = Chat::create(&pool, &user_id, Some(&workspace.id), Some("Saved")).await?;
		let temp = Chat::create_from_request(
			&pool,
			&user_id,
			&CreateChatRequest {
				workspace_id: Some(workspace.id),
				title: Some("Saved elsewhere".to_owned()),
				is_temporary: true,
			},
			TemporaryChatSettings::default(),
		)
		.await?;
		assert!(temp.is_temporary);
		assert!(temp.expires_at.is_some());

		let listed = Chat::list_by_user(
			&pool,
			&user_id,
			&ChatListParams {
				include_archived: true,
				..ChatListParams::default()
			},
			50,
			0,
		)
		.await?;
		assert_eq!(listed.len(), 1);
		assert_eq!(listed[0].id, saved.id);

		let ws_listed = Chat::list_by_user(
			&pool,
			&user_id,
			&ChatListParams {
				workspace_id: Some(workspace.id),
				..ChatListParams::default()
			},
			50,
			0,
		)
		.await?;
		assert_eq!(ws_listed.len(), 1);

		let ws_count = Workspace::find_with_count(&pool, &workspace.id, &user_id).await?.ok_or("workspace missing")?;
		assert_eq!(ws_count.chat_count, 1);

		let all_ws = Workspace::list_with_counts(&pool, &user_id).await?;
		assert_eq!(all_ws[0].chat_count, 1);

		assert!(!Chat::set_generated_title(&pool, &temp.id, "Auto Title").await?);

		let archive = UpdateChatRequest { is_archived: Some(true), ..Default::default() };
		Chat::update(&pool, &temp.id, &user_id, &archive).await?;
		let archived = Chat::list_by_user(&pool, &user_id, &ChatListParams { archived_only: true, ..Default::default() }, 50, 0).await?;
		assert!(archived.is_empty());
		let search = ChatSearchParams { q: "saved".to_owned(), workspace_id: None, include_archived: true };
		let found = Chat::search_for_user(&pool, &user_id, &search, &PageQuery::default()).await?;
		assert_eq!(found.items.iter().map(|item| item.chat.id).collect::<Vec<_>>(), [saved.id]);

		let save = UpdateChatRequest { title: Some("Kept".to_owned()), is_archived: Some(false), is_temporary: Some(false), ..Default::default() };
		let converted = Chat::update(&pool, &temp.id, &user_id, &save).await?.ok_or("temp chat missing")?;
		assert_eq!(converted.workspace_id, Some(workspace.id));
		assert!(!converted.is_temporary);
		assert!(converted.expires_at.is_none());

		let listed_after = Chat::list_by_user(&pool, &user_id, &ChatListParams::default(), 50, 0).await?;
		assert_eq!(listed_after.len(), 2);
		let ws_after = Workspace::find_with_count(&pool, &workspace.id, &user_id).await?.ok_or("workspace missing")?;
		assert_eq!(ws_after.chat_count, 2);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn expired_temporary_chats_purge_with_cascading_messages(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let active_temp = temporary_chat(&pool, &user_id, TemporaryChatSettings::default()).await?;
		let expired_temp = temporary_chat(&pool, &user_id, TemporaryChatSettings::default()).await?;
		let saved = Chat::create(&pool, &user_id, None, Some("Saved")).await?;

		Message::create_user_message(&pool, &expired_temp.id, "ephemeral secret", None, &ReasoningDetails::default()).await?;
		Message::create_user_message(&pool, &active_temp.id, "still active", None, &ReasoningDetails::default()).await?;

		sqlx::query("UPDATE chats SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1")
			.bind(expired_temp.id)
			.execute(&pool)
			.await?;

		let purged = Chat::purge_expired_temporary(&pool).await?;
		assert_eq!(purged, 1);

		assert!(Chat::find_by_id_and_user(&pool, &expired_temp.id, &user_id).await?.is_none());
		let orphaned_messages: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE chat_id = $1")
			.bind(expired_temp.id)
			.fetch_one(&pool)
			.await?;
		assert_eq!(orphaned_messages, 0);

		assert!(Chat::find_by_id_and_user(&pool, &active_temp.id, &user_id).await?.is_some());
		assert!(Chat::find_by_id_and_user(&pool, &saved.id, &user_id).await?.is_some());
		Ok(())
	}

	#[test]
	fn retention_is_limited_to_30_days() {
		let valid = |retention_hours| TemporaryChatSettings { retention_hours }.is_valid();
		assert!(TemporaryChatSettings::default().is_valid());
		assert!(valid(1) && valid(720));
		assert!(!valid(0) && !valid(721));
	}

	/// An untitled temporary chat of the user.
	pub(super) async fn temporary_chat(pool: &PgPool, user_id: &uuid::Uuid, settings: TemporaryChatSettings) -> Result<Chat, sqlx::Error> {
		Chat::create_from_request(pool, user_id, &CreateChatRequest { workspace_id: None, title: None, is_temporary: true }, settings).await
	}

	/// Whole hours until the chat expires, `None` for a saved one.
	async fn hours_left(pool: &PgPool, id: &uuid::Uuid) -> Result<Option<i64>, sqlx::Error> {
		let expires_at: Option<DateTime<Utc>> = sqlx::query_scalar("SELECT expires_at FROM chats WHERE id = $1").bind(id).fetch_one(pool).await?;
		Ok(expires_at.map(|at| ((at - Utc::now()).num_seconds() + 1800).div_euclid(3600)))
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn every_message_restarts_the_retention_up_to_30_days(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let ten = TemporaryChatSettings { retention_hours: 10 };
		let temp = temporary_chat(&pool, &user_id, ten).await?;
		let saved = Chat::create(&pool, &user_id, None, None).await?;
		assert_eq!(hours_left(&pool, &temp.id).await?, Some(10));

		sqlx::query("UPDATE chats SET expires_at = NOW() + INTERVAL '1 hour' WHERE id = $1").bind(temp.id).execute(&pool).await?;
		temp.renew_temporary(&pool, ten).await?;
		assert_eq!(hours_left(&pool, &temp.id).await?, Some(10));

		sqlx::query("UPDATE chats SET expires_at = NOW() + INTERVAL '1 hour' WHERE id = $1").bind(temp.id).execute(&pool).await?;
		let agent_id: uuid::Uuid = sqlx::query_scalar("INSERT INTO chats (user_id, parent_chat_id, subagent_status) VALUES ($1, $2, 'done') RETURNING id")
			.bind(user_id)
			.bind(temp.id)
			.fetch_one(&pool)
			.await?;
		let agent = Chat::find_by_id_and_user(&pool, &agent_id, &user_id).await?.ok_or("subagent missing")?;
		agent.renew_temporary(&pool, ten).await?;
		assert_eq!(hours_left(&pool, &temp.id).await?, Some(10));
		assert_eq!(hours_left(&pool, &agent_id).await?, None);

		sqlx::query("UPDATE chats SET created_at = NOW() - INTERVAL '716 hours' WHERE id = $1").bind(temp.id).execute(&pool).await?;
		temp.renew_temporary(&pool, ten).await?;
		assert_eq!(hours_left(&pool, &temp.id).await?, Some(4));

		saved.renew_temporary(&pool, ten).await?;
		assert_eq!(hours_left(&pool, &saved.id).await?, None);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn only_a_shorter_retention_applies_to_existing_chats(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let temp = temporary_chat(&pool, &user_id, TemporaryChatSettings { retention_hours: 24 }).await?;
		Chat::shorten_temporary(&pool, TemporaryChatSettings { retention_hours: 100 }).await?;
		assert_eq!(hours_left(&pool, &temp.id).await?, Some(24));
		Chat::shorten_temporary(&pool, TemporaryChatSettings { retention_hours: 20 }).await?;
		assert_eq!(hours_left(&pool, &temp.id).await?, Some(20));

		sqlx::query("UPDATE chats SET created_at = NOW() - INTERVAL '9 hours' WHERE id = $1").bind(temp.id).execute(&pool).await?;
		let message = Message::create_user_message(&pool, &temp.id, "hello", None, &ReasoningDetails::default()).await?;
		sqlx::query("UPDATE messages SET created_at = NOW() - INTERVAL '3 hours' WHERE id = $1").bind(message.id).execute(&pool).await?;
		Chat::shorten_temporary(&pool, TemporaryChatSettings { retention_hours: 5 }).await?;
		assert_eq!(hours_left(&pool, &temp.id).await?, Some(2), "the time since the last message counts");
		Chat::shorten_temporary(&pool, TemporaryChatSettings { retention_hours: 1 }).await?;
		assert_eq!(Chat::purge_expired_temporary(&pool).await?, 1, "a chat idle for longer is due at once");
		Ok(())
	}

	async fn message_with_parts(pool: &PgPool, chat_id: &uuid::Uuid, parts: serde_json::Value) -> Result<uuid::Uuid, sqlx::Error> {
		sqlx::query_scalar("INSERT INTO messages (chat_id, role, content, content_parts) VALUES ($1, 'user', 'text', $2) RETURNING id")
			.bind(chat_id)
			.bind(parts)
			.fetch_one(pool)
			.await
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn purging_removes_tool_data_and_images_but_keeps_images_other_chats_show(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let temp = temporary_chat(&pool, &user_id, TemporaryChatSettings::default()).await?;
		let saved = Chat::create(&pool, &user_id, None, Some("Saved")).await?;
		let only_temp = store_image(&pool, b"only temp", "image/png", Some(user_id), Some("imagegen")).await?.id;
		let shown_twice = store_image(&pool, b"both", "image/png", Some(user_id), Some("upload")).await?.id;
		let by_tool = store_image(&pool, b"tool", "image/png", Some(user_id), Some("imagegen")).await?.id;
		let icon = store_image(&pool, b"icon", "image/png", Some(user_id), Some("icon")).await?.id;
		let part = |id: uuid::Uuid| serde_json::json!({"type": "image", "image_id": id.to_string()});
		let secret = message_with_parts(&pool, &temp.id, serde_json::json!([part(only_temp), part(shown_twice)])).await?;
		let kept = message_with_parts(&pool, &saved.id, serde_json::json!([part(shown_twice)])).await?;
		for (message_id, output) in [(secret, serde_json::json!({"text": "secret result"})), (kept, serde_json::json!({"image_id": by_tool}))] {
			sqlx::query("INSERT INTO tool_executions (message_id, tool_call_id, input_args, output) VALUES ($1, 'call', '{}', $2)")
				.bind(message_id)
				.bind(output)
				.execute(&pool)
				.await?;
		}
		sqlx::query("UPDATE files SET created_at = NOW() - INTERVAL '2 days'").execute(&pool).await?;

		delete_unreferenced_images(&pool).await?;
		let files: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM files").fetch_one(&pool).await?;
		assert_eq!(files, 4);

		sqlx::query("UPDATE chats SET expires_at = NOW() WHERE is_temporary").execute(&pool).await?;
		assert_eq!(Chat::purge_expired_temporary(&pool).await?, 1);
		delete_unreferenced_images(&pool).await?;
		ChatAttachment::delete_unreferenced(&pool).await?;

		let tool_rows: Vec<uuid::Uuid> = sqlx::query_scalar("SELECT message_id FROM tool_executions").fetch_all(&pool).await?;
		assert_eq!(tool_rows, [kept]);
		let mut left: Vec<uuid::Uuid> = sqlx::query_scalar("SELECT id FROM files").fetch_all(&pool).await?;
		let mut expected = vec![shown_twice, by_tool, icon];
		left.sort();
		expected.sort();
		assert_eq!(left, expected);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_branch_of_a_temporary_chat_starts_with_its_remaining_time(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let temp = temporary_chat(&pool, &user_id, TemporaryChatSettings::default()).await?;
		let saved = Chat::create(&pool, &user_id, None, None).await?;
		let secret = Message::create_user_message(&pool, &temp.id, "secret", None, &ReasoningDetails::default()).await?;
		let plain = Message::create_user_message(&pool, &saved.id, "plain", None, &ReasoningDetails::default()).await?;

		let (branch, _) = Chat::branch(&pool, &user_id, (&temp, &secret), (None, None)).await?;
		assert!(branch.is_temporary);
		assert_eq!(branch.expires_at, temp.expires_at);
		assert_eq!(branch.created_at, temp.created_at, "branching does not extend the longest life of a temporary chat");
		let (branch, _) = Chat::branch(&pool, &user_id, (&saved, &plain), (None, None)).await?;
		assert!(!branch.is_temporary);
		assert!(branch.created_at > saved.created_at);
		Ok(())
	}
}

#[cfg(test)]
mod snapshot_shares {
	use super::temporary_chats::temporary_chat;
	use crate::tests::gateway::support::create_provider_model;
	use crate::tests::support::{TestResult, create_user};
	use crate::utils::auth::random_token;
	use crate::types::{
		Chat, ChatShare, ChatShareError, Message, SHARE_TOKEN_BYTES, ReasoningDetails, ShareVisibility, TemporaryChatSettings, UpdateChatShareRequest, User,
	};
	use base64::Engine;
	use base64::engine::general_purpose::URL_SAFE_NO_PAD;
	use sqlx::PgPool;

	#[test]
	fn generated_tokens_have_at_least_128_bits_of_entropy() -> TestResult {
		let token = random_token::<SHARE_TOKEN_BYTES>();
		let decoded = URL_SAFE_NO_PAD.decode(&token)?;
		assert!(decoded.len() >= 16, "expected >= 128 bits, got {} bytes", decoded.len());
		assert_ne!(token, random_token::<SHARE_TOKEN_BYTES>());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn temporary_chats_cannot_be_shared(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let temp = temporary_chat(&pool, &user_id, TemporaryChatSettings::default()).await?;

		let err = ChatShare::create_or_update(&pool, &temp.id, &user_id, ShareVisibility::Public)
			.await
			.expect_err("temporary chat must not be shareable");
		assert!(matches!(err, ChatShareError::TemporaryChatNotShareable));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn snapshot_captures_only_active_fork_and_redacts_internal_metadata(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Research Thread")).await?;
		let original = Message::create_user_message(&pool, &chat.id, "Original draft", None, &ReasoningDetails::default()).await?;
		let _edited = Message::create_fork(&pool, &chat.id, &original, "Active prompt").await?;

		let share = ChatShare::create_or_update(&pool, &chat.id, &user_id, ShareVisibility::Public).await?;

		Message::create_user_message(&pool, &chat.id, "Later follow-up", None, &ReasoningDetails::default()).await?;

		let viewed = ChatShare::fetch_by_token(&pool, &share.token, false).await?;
		assert_eq!(viewed.snapshot.title.as_deref(), Some("Research Thread"));
		assert_eq!(viewed.snapshot.messages.len(), 1);
		assert_eq!(viewed.snapshot.messages[0].content, "Active prompt");

		let serialized = serde_json::to_string(&viewed)?;
		assert!(!serialized.contains(&user_id.to_string()));
		assert!(!serialized.contains(&chat.id.to_string()));
		assert!(!serialized.contains("cost_details"));
		assert!(!serialized.contains("Original draft"));

		let refreshed = ChatShare::update_for_chat(
			&pool,
			&chat.id,
			&user_id,
			&UpdateChatShareRequest {
				visibility: None,
				refresh_snapshot: true,
			},
		)
		.await?;
		assert_eq!(refreshed.token, share.token);
		let viewed_after = ChatShare::fetch_by_token(&pool, &share.token, false).await?;
		assert_eq!(viewed_after.snapshot.messages.len(), 2);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn snapshot_names_what_it_leaves_out(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, None).await?;
		let user_parts = serde_json::json!([
			{"type": "image", "image_id": "11111111-1111-1111-1111-111111111111"},
			{"type": "file", "attachment_id": "22222222-2222-2222-2222-222222222222", "filename": "plan.pdf"},
		]);
		sqlx::query("INSERT INTO messages (chat_id, role, content, content_parts) VALUES ($1, 'user', '', $2)").bind(chat.id).bind(user_parts).execute(&pool).await?;
		let answer_parts = serde_json::json!([
			{"type": "reasoning", "text": "hidden thought"},
			{"type": "text", "text": "Let me look."},
			{"type": "tool_call", "id": "call", "name": "websearch", "arguments": "{\"query\":\"hidden query\"}"},
			{"type": "tool_result", "tool_call_id": "call"},
			{"type": "text", "text": "Found it."},
		]);
		for (content, parts, marker) in [
			("Let me look.Found it.", Some(answer_parts), serde_json::json!({"interactive_ui_provider_id": chat.id})),
			("", None, serde_json::json!({})),
		] {
			sqlx::query("INSERT INTO messages (chat_id, role, content, reasoning_content, content_parts, request_settings) VALUES ($1, 'assistant', $2, 'hidden thought', $3, $4)")
				.bind(chat.id)
				.bind(content)
				.bind(parts)
				.bind(marker)
				.execute(&pool)
				.await?;
		}

		let share = ChatShare::create_or_update(&pool, &chat.id, &user_id, ShareVisibility::Public).await?;
		let messages = ChatShare::fetch_by_token(&pool, &share.token, false).await?.snapshot.messages;
		assert_eq!(messages.len(), 2, "an answer without anything to show is left out");
		assert_eq!((messages[0].image_count, messages[0].file_names.as_slice()), (1, ["plan.pdf".to_owned()].as_slice()));
		assert_eq!(messages[1].content, "Let me look.\n\nFound it.");
		assert!(messages[1].interactive_ui);
		assert!(!serde_json::to_string(&messages)?.contains("hidden"));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_shared_branch_leaves_out_blocked_messages_and_names_the_routed_model(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, None).await?;
		let (_, asked) = create_provider_model(&pool, "Asked Provider", "asked-model").await?;
		let (_, answered) = create_provider_model(&pool, "Routed Provider", "routed-model").await?;
		let blocked = Message::create_user_message(&pool, &chat.id, "customer secret", None, &ReasoningDetails::default()).await?;
		Message::mark_guard_blocked(&pool, &blocked.id).await?;
		Message::create_user_message(&pool, &chat.id, "harmless", None, &ReasoningDetails::default()).await?;
		let answer: uuid::Uuid = sqlx::query_scalar(
			"INSERT INTO messages (chat_id, role, content, model_id, routed_model_id, request_settings) VALUES ($1, 'assistant', 'answer', $2, $3, $4) RETURNING id",
		)
		.bind(chat.id)
		.bind(asked)
		.bind(answered)
		.bind(serde_json::json!({"model_key": "asked-model"}))
		.fetch_one(&pool)
		.await?;
		let answer = Message::find_by_id_and_chat(&pool, &answer, &chat.id).await?.ok_or("answer missing")?;
		let (branch, _) = Chat::branch(&pool, &user_id, (&chat, &answer), (None, None)).await?;

		for id in [chat.id, branch.id] {
			let share = ChatShare::create_or_update(&pool, &id, &user_id, ShareVisibility::Public).await?;
			let messages = ChatShare::fetch_by_token(&pool, &share.token, false).await?.snapshot.messages;
			assert_eq!(messages.iter().map(|message| message.content.as_str()).collect::<Vec<_>>(), ["harmless", "answer"]);
			assert_eq!(messages[1].model_key.as_deref(), Some("routed-model"));
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn parallel_requests_share_a_chat_once(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, None).await?;
		let create = || ChatShare::create_or_update(&pool, &chat.id, &user_id, ShareVisibility::Public);
		let (first, second, third) = tokio::try_join!(create(), create(), create())?;
		assert_eq!(first.token, second.token);
		assert_eq!(second.token, third.token);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn visibility_revocation_and_chat_delete_cascade(pool: PgPool) -> TestResult {
		let owner_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &owner_id, None, Some("Team Notes")).await?;
		Message::create_user_message(&pool, &chat.id, "Hello team", None, &ReasoningDetails::default()).await?;

		let share = ChatShare::create_or_update(&pool, &chat.id, &owner_id, ShareVisibility::Authenticated).await?;
		assert!(matches!(ChatShare::fetch_by_token(&pool, &share.token, false).await, Err(ChatShareError::NotAuthenticated)));
		assert!(ChatShare::fetch_by_token(&pool, &share.token, true).await.is_ok());

		assert!(matches!(ChatShare::fetch_by_token(&pool, "unknown-token-value", false).await, Err(ChatShareError::NotFound)));

		ChatShare::update_for_chat(
			&pool,
			&chat.id,
			&owner_id,
			&UpdateChatShareRequest {
				visibility: Some(ShareVisibility::Public),
				refresh_snapshot: false,
			},
		)
		.await?;
		assert!(ChatShare::fetch_by_token(&pool, &share.token, false).await.is_ok());

		sqlx::query("UPDATE users SET disabled_at = NOW() WHERE id = $1").bind(owner_id).execute(&pool).await?;
		assert!(matches!(ChatShare::fetch_by_token(&pool, &share.token, true).await, Err(ChatShareError::NotFound)));
		sqlx::query("UPDATE users SET disabled_at = NULL WHERE id = $1").bind(owner_id).execute(&pool).await?;
		assert!(ChatShare::fetch_by_token(&pool, &share.token, true).await.is_ok());

		ChatShare::revoke_for_chat(&pool, &chat.id, &owner_id).await?;
		let snapshots: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chat_shares").fetch_one(&pool).await?;
		assert_eq!(snapshots, 0);
		assert!(matches!(ChatShare::fetch_by_token(&pool, &share.token, true).await, Err(ChatShareError::NotFound)));

		let second = ChatShare::create_or_update(&pool, &chat.id, &owner_id, ShareVisibility::Public).await?;
		assert_ne!(second.token, share.token);
		assert_eq!(Chat::delete(&pool, &chat.id, &owner_id).await?, vec![chat.id]);
		assert!(matches!(ChatShare::fetch_by_token(&pool, &second.token, false).await, Err(ChatShareError::NotFound)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn share_routes_enforce_session_and_temporary_chat_guardrails(pool: PgPool) -> TestResult {
		use axum::{body::Body, http::{Request, StatusCode}};
		use tower::ServiceExt;
		use uuid::Uuid;

		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let owner_id = create_user(&pool).await?;
		User::find_by_id(&pool, &owner_id).await?.ok_or("owner")?.set_roles(&pool, &["user".to_owned()]).await?;
		let session = Uuid::new_v4();
		User::insert_session(&pool, session, &owner_id, chrono::Utc::now() + chrono::Duration::days(1)).await?;
		let cookie = format!("{}={session}", crate::utils::auth::SESSION_COOKIE_NAME);

		let saved_chat = Chat::create(&pool, &owner_id, None, Some("Shared Doc")).await?;
		Message::create_user_message(&pool, &saved_chat.id, "Visible message", None, &ReasoningDetails::default()).await?;
		let temp_chat = temporary_chat(&pool, &owner_id, TemporaryChatSettings::default()).await?;

		let router = crate::routes::build_router(crate::tests::gateway::support::job_state(pool.clone()));

		let temp_req = Request::builder()
			.method("POST")
			.uri(format!("/api/v1/chats/{}/share", temp_chat.id))
			.header("content-type", "application/json")
			.header("cookie", &cookie)
			.body(Body::from(r#"{"visibility":"public"}"#))?;
		assert_eq!(router.clone().oneshot(temp_req).await?.status(), StatusCode::BAD_REQUEST);

		let create_req = Request::builder()
			.method("POST")
			.uri(format!("/api/v1/chats/{}/share", saved_chat.id))
			.header("content-type", "application/json")
			.header("cookie", &cookie)
			.body(Body::from(r#"{"visibility":"authenticated"}"#))?;
		let create_res = router.clone().oneshot(create_req).await?;
		assert_eq!(create_res.status(), StatusCode::CREATED);
		let body_bytes = axum::body::to_bytes(create_res.into_body(), 1024 * 64).await?;
		let created: serde_json::Value = serde_json::from_slice(&body_bytes)?;
		let token = created["token"].as_str().ok_or("missing token")?;

		let anon_req = Request::builder().method("GET").uri(format!("/api/v1/shares/{token}")).body(Body::empty())?;
		assert_eq!(router.clone().oneshot(anon_req).await?.status(), StatusCode::UNAUTHORIZED);

		let auth_req = Request::builder()
			.method("GET")
			.uri(format!("/api/v1/shares/{token}"))
			.header("cookie", &cookie)
			.body(Body::empty())?;
		assert_eq!(router.clone().oneshot(auth_req).await?.status(), StatusCode::OK);

		let patch_req = Request::builder()
			.method("PATCH")
			.uri(format!("/api/v1/chats/{}/share", saved_chat.id))
			.header("content-type", "application/json")
			.header("cookie", &cookie)
			.body(Body::from(r#"{"visibility":"public"}"#))?;
		assert_eq!(router.clone().oneshot(patch_req).await?.status(), StatusCode::OK);

		let public_req = Request::builder().method("GET").uri(format!("/api/v1/shares/{token}")).body(Body::empty())?;
		assert_eq!(router.clone().oneshot(public_req).await?.status(), StatusCode::OK);

		let revoke_req = Request::builder()
			.method("DELETE")
			.uri(format!("/api/v1/chats/{}/share", saved_chat.id))
			.header("cookie", &cookie)
			.body(Body::empty())?;
		assert_eq!(router.clone().oneshot(revoke_req).await?.status(), StatusCode::NO_CONTENT);

		let revoked_req = Request::builder().method("GET").uri(format!("/api/v1/shares/{token}")).body(Body::empty())?;
		assert_eq!(router.oneshot(revoked_req).await?.status(), StatusCode::NOT_FOUND);
		Ok(())
	}
}

#[cfg(test)]
mod chat_style {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{ChatStyle, PreferencesResponse, UpdatePreferencesRequest, UserPreferences};
	use sqlx::PgPool;

	#[sqlx::test]
	async fn a_picked_style_survives_other_changes(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		sqlx::query("INSERT INTO user_preferences (user_id) VALUES ($1)").bind(user_id).execute(&pool).await?;
		for (json, expected) in [("{}", ChatStyle::Log), (r#"{"chat_style": "inspector"}"#, ChatStyle::Inspector), (r#"{"use_remend": false}"#, ChatStyle::Inspector)] {
			let prefs = UserPreferences::upsert(&pool, &user_id, &serde_json::from_str(json)?).await?;
			assert_eq!(PreferencesResponse::from(prefs).chat_style, expected);
		}
		Ok(())
	}

	#[test]
	fn an_unknown_style_is_rejected() {
		assert!(serde_json::from_str::<UpdatePreferencesRequest>(r#"{"chat_style": "sentence"}"#).is_err());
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
