#[cfg(test)]
mod search {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{Chat, ChatListParams, ChatSearchParams, PageQuery, Workspace};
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
		let inactive_chat = Chat::create(&pool, &user_id, Some(&ws_default.id), Some("Old fork")).await?;
		sqlx::query("INSERT INTO messages (chat_id, role, content, is_active_fork) VALUES ($1, 'user', 'kubernetes inactive fork text', FALSE)")
			.bind(inactive_chat.id)
			.execute(&pool)
			.await?;
		let archived_chat = Chat::create(&pool, &user_id, Some(&ws_default.id), Some("Archived kubernetes notes")).await?;
		sqlx::query("UPDATE chats SET is_archived = TRUE WHERE id = $1").bind(archived_chat.id).execute(&pool).await?;
		sqlx::query("INSERT INTO chats (user_id, title, parent_chat_id, subagent_status) VALUES ($1, 'Kubernetes subagent', $2, 'done')")
			.bind(user_id)
			.bind(title_chat.id)
			.execute(&pool)
			.await?;
		let _other_chat = Chat::create(&pool, &other_id, None, Some("Kubernetes secret")).await?;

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
		assert!(msg_hit.highlights.snippet.as_deref().is_some_and(|s| s.to_lowercase().contains("kubernetes")));

		let ws_page = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: Some(ws_work.id), include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(ws_page.items.len(), 1);
		assert_eq!(ws_page.items[0].chat.id, msg_chat.id);

		let archived_page = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: None, include_archived: true },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(archived_page.items.len(), 3);
		assert!(archived_page.items.iter().any(|r| r.chat.id == archived_chat.id));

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

	#[sqlx::test(migrations = "./migrations")]
	async fn prefix_match_finds_longer_words(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Kubernetes deployment guide")).await?;

		let page = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kuber".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(page.items.len(), 1);
		assert_eq!(page.items[0].chat.id, chat.id);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn highlights_mark_matches_with_control_characters(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Kubernetes deployment guide")).await?;
		sqlx::query("INSERT INTO messages (chat_id, role, content, is_active_fork) VALUES ($1, 'user', 'How do I debug kubernetes pods?', TRUE)")
			.bind(chat.id)
			.execute(&pool)
			.await?;

		let page = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(page.items.len(), 1);
		let hit = &page.items[0];

		let title = hit.highlights.title.as_deref().ok_or("title highlight missing")?;
		assert!(title.contains('\u{2}'), "title should contain StartSel chr(2)");
		assert!(title.contains('\u{3}'), "title should contain StopSel chr(3)");

		let snippet = hit.highlights.snippet.as_deref().ok_or("snippet highlight missing")?;
		assert!(snippet.contains('\u{2}'), "snippet should contain StartSel chr(2)");
		assert!(snippet.contains('\u{3}'), "snippet should contain StopSel chr(3)");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn title_only_match_has_title_highlight_and_null_snippet(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Kubernetes deployment guide")).await?;

		let page = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(page.items.len(), 1);
		let hit = &page.items[0];
		assert_eq!(hit.chat.id, chat.id);
		assert!(hit.highlights.title.is_some(), "title matched so title highlight expected");
		assert!(hit.highlights.snippet.is_none(), "no message matched so snippet should be null");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn quoted_phrase_or_negation_and_punctuation_do_not_fail(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Kubernetes deployment guide")).await?;
		sqlx::query("INSERT INTO messages (chat_id, role, content, is_active_fork) VALUES ($1, 'user', 'How do I debug kubernetes pods?', TRUE)")
			.bind(chat.id)
			.execute(&pool)
			.await?;

		let phrase = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "\"kubernetes deployment\"".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(phrase.items.len(), 1);
		assert_eq!(phrase.items[0].chat.id, chat.id);

		let or_query = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes or nonexistent".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(or_query.items.len(), 1);

		let negation = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes -pods".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(negation.items.len(), 1);
		assert_eq!(negation.items[0].chat.id, chat.id);

		let negated_last = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "kubernetes -deployment".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		let _ = negated_last;

		for q in ["!!!", "---", "???", "***", "&&&"] {
			let page = Chat::search_for_user(
				&pool,
				&user_id,
				&ChatSearchParams { q: q.to_owned(), workspace_id: None, include_archived: false },
				&PageQuery { page: Some(1), size: Some(10) },
			)
			.await?;
			assert!(page.items.is_empty(), "punctuation query {q:?} should return no results");
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn large_message_of_unique_words_is_inserted_and_found(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("Large message chat")).await?;

		let mut content = String::with_capacity(1_500_000);
		let mut word_idx = 0u32;
		while content.len() < 1_500_000 {
			content.push_str(&format!("uniqueword{word_idx} "));
			word_idx += 1;
		}

		sqlx::query("INSERT INTO messages (chat_id, role, content, is_active_fork) VALUES ($1, 'user', $2, TRUE)")
			.bind(chat.id)
			.bind(&content)
			.execute(&pool)
			.await?;

		let page = Chat::search_for_user(
			&pool,
			&user_id,
			&ChatSearchParams { q: "uniqueword0".to_owned(), workspace_id: None, include_archived: false },
			&PageQuery { page: Some(1), size: Some(10) },
		)
		.await?;
		assert_eq!(page.items.len(), 1);
		assert_eq!(page.items[0].chat.id, chat.id);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn excluded_compounds_and_open_quotes_are_valid_queries(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		for title in ["rust async guide", "rust foo-bar guide", "rust foobar guide"] {
			Chat::create(&pool, &user_id, None, Some(title)).await?;
		}
		for (q, hits) in [("rust -foo-bar", 2), ("rust -\"foo bar", 2), ("-foo-bar", 2), ("rust foo-bar", 1), ("rust -foo", 2), ("rust OR", 0), ("it's", 0)] {
			let params = ChatSearchParams { q: q.to_owned(), workspace_id: None, include_archived: false };
			let page = Chat::search_for_user(&pool, &user_id, &params, &PageQuery::default()).await?;
			assert_eq!(page.items.len(), hits, "{q}");
		}
		Ok(())
	}
}
