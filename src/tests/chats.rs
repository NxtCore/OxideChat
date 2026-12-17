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
		let branch = Chat::create_branched(&pool, &user_id, None, Some("Branch"), &chat.id, &message.id).await?;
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

		let history = get_omni_messages(&pool, user_id, listed, (false, false)).await?;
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
