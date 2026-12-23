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
