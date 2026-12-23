#[cfg(test)]
mod tests {
	use crate::types::{Chat, Workspace, WorkspaceDeleteAction};
	use crate::tests::support::insert_user;
	use sqlx::PgPool;
	use uuid::Uuid;

	async fn create_user(pool: &PgPool, suffix: &str) -> Uuid {
		insert_user(pool, &format!("user_{suffix}")).await.unwrap()
	}

	async fn insert_message(pool: &PgPool, chat_id: &Uuid) {
		sqlx::query("INSERT INTO messages (chat_id, role, content) VALUES ($1, 'user', 'hi')")
			.bind(chat_id)
			.execute(pool)
			.await
			.unwrap();
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn move_disposition_reassigns_chats(pool: PgPool) {
		let user = create_user(&pool, "move").await;
		let from = Workspace::create(&pool, &user, "From", None, None, false).await.unwrap();
		let to = Workspace::create(&pool, &user, "To", None, None, false).await.unwrap();
		let chat = Chat::create(&pool, &user, Some(&from.id), Some("c")).await.unwrap();

		let deleted = Workspace::delete_with_chat_disposition(&pool, &from.id, &user, WorkspaceDeleteAction::Move, Some(&to.id))
			.await
			.unwrap();
		assert_eq!(deleted, Some(vec![]));

		let reloaded = Chat::find_by_id_and_user(&pool, &chat.id, &user).await.unwrap().unwrap();
		assert_eq!(reloaded.workspace_id, Some(to.id));
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn archive_disposition_archives_and_unassigns(pool: PgPool) {
		let user = create_user(&pool, "archive").await;
		let ws = Workspace::create(&pool, &user, "Ws", None, None, false).await.unwrap();
		let chat = Chat::create(&pool, &user, Some(&ws.id), Some("c")).await.unwrap();

		let deleted = Workspace::delete_with_chat_disposition(&pool, &ws.id, &user, WorkspaceDeleteAction::Archive, None)
			.await
			.unwrap();
		assert_eq!(deleted, Some(vec![]));

		let reloaded = Chat::find_by_id_and_user(&pool, &chat.id, &user).await.unwrap().unwrap();
		assert!(reloaded.is_archived);
		assert_eq!(reloaded.workspace_id, None);
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn update_color_clears_only_on_explicit_null(pool: PgPool) {
		let user = create_user(&pool, "color").await;
		let ws = Workspace::create(&pool, &user, "Ws", None, Some("#3b82f6"), false).await.unwrap();

		let kept = Workspace::update(&pool, &ws.id, &user, Some("Renamed"), None, None, None, None)
			.await
			.unwrap()
			.unwrap();
		assert_eq!(kept.color.as_deref(), Some("#3b82f6"));

		let recolored = Workspace::update(&pool, &ws.id, &user, None, None, Some(Some("#ef4444")), None, None)
			.await
			.unwrap()
			.unwrap();
		assert_eq!(recolored.color.as_deref(), Some("#ef4444"));

		let cleared = Workspace::update(&pool, &ws.id, &user, None, None, Some(None), None, None).await.unwrap().unwrap();
		assert_eq!(cleared.color, None);
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn delete_disposition_removes_chats_and_messages(pool: PgPool) {
		let user = create_user(&pool, "delete").await;
		let ws = Workspace::create(&pool, &user, "Ws", None, None, false).await.unwrap();
		let chat = Chat::create(&pool, &user, Some(&ws.id), Some("c")).await.unwrap();
		insert_message(&pool, &chat.id).await;
		let subagent: Uuid = sqlx::query_scalar("INSERT INTO chats (user_id, title, parent_chat_id, subagent_status) VALUES ($1, 'Sub', $2, 'done') RETURNING id")
			.bind(user)
			.bind(chat.id)
			.fetch_one(&pool)
			.await
			.unwrap();

		let mut deleted = Workspace::delete_with_chat_disposition(&pool, &ws.id, &user, WorkspaceDeleteAction::Delete, None)
			.await
			.unwrap()
			.unwrap();
		deleted.sort();
		let mut expected = vec![chat.id, subagent];
		expected.sort();
		assert_eq!(deleted, expected);
		assert_eq!(Workspace::delete_with_chat_disposition(&pool, &ws.id, &user, WorkspaceDeleteAction::Delete, None).await.unwrap(), None);

		assert!(Chat::find_by_id_and_user(&pool, &chat.id, &user).await.unwrap().is_none());
		let remaining: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE chat_id = $1")
			.bind(chat.id)
			.fetch_one(&pool)
			.await
			.unwrap();
		assert_eq!(remaining, 0);
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn workspace_chat_counts_are_user_scoped_and_exclude_archived_and_subagents(pool: PgPool) {
		let user_a = create_user(&pool, "counts_a").await;
		let user_b = create_user(&pool, "counts_b").await;

		let default_a = Workspace::create(&pool, &user_a, "Default A", None, None, true).await.unwrap();
		let project_a = Workspace::create(&pool, &user_a, "Project A", None, None, false).await.unwrap();
		let empty_a = Workspace::create(&pool, &user_a, "Empty A", None, None, false).await.unwrap();
		let default_b = Workspace::create(&pool, &user_b, "Default B", None, None, true).await.unwrap();

		let _unassigned_a = Chat::create(&pool, &user_a, None, Some("Unassigned")).await.unwrap();
		let _direct_default_a = Chat::create(&pool, &user_a, Some(&default_a.id), Some("Direct")).await.unwrap();
		let parent_a = Chat::create(&pool, &user_a, Some(&project_a.id), Some("Project")).await.unwrap();
		let archived_a = Chat::create(&pool, &user_a, Some(&project_a.id), Some("Archived")).await.unwrap();
		sqlx::query("UPDATE chats SET is_archived = true WHERE id = $1").bind(archived_a.id).execute(&pool).await.unwrap();
		sqlx::query("INSERT INTO chats (user_id, workspace_id, title, parent_chat_id, subagent_status) VALUES ($1, $2, 'Sub', $3, 'done')")
			.bind(user_a)
			.bind(project_a.id)
			.bind(parent_a.id)
			.execute(&pool)
			.await
			.unwrap();
		let _other_user_chat = Chat::create(&pool, &user_b, None, Some("Other")).await.unwrap();

		let list_a = Workspace::list_with_counts(&pool, &user_a).await.unwrap();
		let by_id: std::collections::HashMap<Uuid, i64> = list_a.iter().map(|w| (w.id, w.chat_count)).collect();
		assert_eq!(by_id.get(&default_a.id), Some(&2));
		assert_eq!(by_id.get(&project_a.id), Some(&1));
		assert_eq!(by_id.get(&empty_a.id), Some(&0));

		assert_eq!(Workspace::find_with_count(&pool, &default_a.id, &user_a).await.unwrap().unwrap().chat_count, 2);
		assert_eq!(Workspace::find_with_count(&pool, &project_a.id, &user_a).await.unwrap().unwrap().chat_count, 1);
		assert_eq!(Workspace::find_with_count(&pool, &empty_a.id, &user_a).await.unwrap().unwrap().chat_count, 0);
		assert_eq!(Workspace::find_with_count(&pool, &default_b.id, &user_b).await.unwrap().unwrap().chat_count, 1);
	}
}
