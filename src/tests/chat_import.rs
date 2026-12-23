#[cfg(test)]
mod import {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::{Chat, ChatImportError, ImportWarningReason, Message, Workspace, parse_import_payload};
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

	#[test]
	fn malformed_item_in_the_middle_is_skipped_with_warning() -> TestResult {
		let payload = json!([
			{"chat": {"title": "Good One"}, "messages": [{"role": "user", "content": "hi"}]},
			{"chat": {"title": "Broken"}, "messages": "not an array"},
			{"chat": {"title": "Good Two"}, "messages": [{"role": "user", "content": "hello"}]}
		]);
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 2);
		assert_eq!(parsed.skipped_count, 1);
		assert_eq!(parsed.warnings.len(), 1);
		assert_eq!(parsed.warnings[0].reason, ImportWarningReason::Malformed);
		assert_eq!(parsed.warnings[0].index, 2);
		assert_eq!(parsed.warnings[0].title.as_deref(), Some("Broken"));
		Ok(())
	}

	#[test]
	fn oversized_chat_is_skipped_while_others_import() -> TestResult {
		let big_messages: Vec<serde_json::Value> = (0..5_001)
			.map(|i| json!({"role": "user", "content": format!("msg {i}")}))
			.collect();
		let payload = json!([
			{"chat": {"title": "Too Big"}, "messages": big_messages},
			{"chat": {"title": "Just Right"}, "messages": [{"role": "user", "content": "hi"}]}
		]);
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		assert_eq!(parsed.chats[0].title.as_deref(), Some("Just Right"));
		assert_eq!(parsed.skipped_count, 1);
		let too_many = parsed.warnings.iter().find(|w| w.reason == ImportWarningReason::TooManyMessages);
		assert!(too_many.is_some());
		assert_eq!(too_many.and_then(|w| w.count), Some(5_001));
		Ok(())
	}

	#[test]
	fn more_than_200_chats_are_accepted() -> TestResult {
		let chats: Vec<serde_json::Value> = (0..300)
			.map(|i| json!({"chat": {"title": format!("Chat {i}")}, "messages": [{"role": "user", "content": "hi"}]}))
			.collect();
		let parsed = parse_import_payload(&serde_json::to_vec(&json!(chats))?)?;
		assert_eq!(parsed.chats.len(), 300);
		assert_eq!(parsed.skipped_count, 0);
		Ok(())
	}

	#[test]
	fn null_timestamps_in_oxide_keep_strictly_increasing_order() -> TestResult {
		let payload = json!({
			"chat": {"title": "Nulls", "created_at": "2024-01-01T00:00:00Z"},
			"messages": [
				{"role": "user", "content": "first", "created_at": null},
				{"role": "assistant", "content": "second", "created_at": "2024-01-01T00:00:05Z"},
				{"role": "user", "content": "third", "created_at": null},
				{"role": "assistant", "content": "fourth", "created_at": null}
			]
		});
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		let msgs = &parsed.chats[0].messages;
		assert_eq!(msgs.len(), 4);
		for pair in msgs.windows(2) {
			assert!(pair[0].created_at < pair[1].created_at, "timestamps must be strictly increasing");
		}
		Ok(())
	}

	#[test]
	fn null_timestamps_at_start_of_chatgpt_keep_order() -> TestResult {
		let payload = json!([
			{
				"title": "Null Start",
				"create_time": 1_700_000_000.0,
				"current_node": "n3",
				"mapping": {
					"root": {"id": "root", "parent": null, "children": ["n1"], "message": null},
					"n1": {
						"id": "n1", "parent": "root", "children": ["n2"],
						"message": {"author": {"role": "user"}, "create_time": null, "content": {"parts": ["first"]}}
					},
					"n2": {
						"id": "n2", "parent": "n1", "children": ["n3"],
						"message": {"author": {"role": "assistant"}, "create_time": null, "content": {"parts": ["second"]}}
					},
					"n3": {
						"id": "n3", "parent": "n2", "children": [],
						"message": {"author": {"role": "user"}, "create_time": 1_700_000_010.0, "content": {"parts": ["third"]}}
					}
				}
			}
		]);
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		let msgs = &parsed.chats[0].messages;
		assert_eq!(msgs.len(), 3);
		for pair in msgs.windows(2) {
			assert!(pair[0].created_at < pair[1].created_at, "timestamps must be strictly increasing");
		}
		Ok(())
	}

	#[test]
	fn equal_timestamps_become_strictly_increasing() -> TestResult {
		let payload = json!({
			"chat": {"title": "Equal Times"},
			"messages": [
				{"role": "user", "content": "a", "created_at": "2024-01-01T00:00:00Z"},
				{"role": "assistant", "content": "b", "created_at": "2024-01-01T00:00:00Z"},
				{"role": "user", "content": "c", "created_at": "2024-01-01T00:00:00Z"}
			]
		});
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		let msgs = &parsed.chats[0].messages;
		assert_eq!(msgs.len(), 3);
		for pair in msgs.windows(2) {
			assert!(pair[0].created_at < pair[1].created_at, "equal timestamps must become strictly increasing");
		}
		Ok(())
	}

	#[test]
	fn cyclic_chatgpt_mapping_ends() -> TestResult {
		let payload = json!([
			{
				"title": "Cycle",
				"current_node": "a",
				"mapping": {
					"a": {
						"id": "a", "parent": "b", "children": ["b"],
						"message": {"author": {"role": "user"}, "create_time": 1.0, "content": {"parts": ["msg a"]}}
					},
					"b": {
						"id": "b", "parent": "a", "children": ["a"],
						"message": {"author": {"role": "assistant"}, "create_time": 2.0, "content": {"parts": ["msg b"]}}
					}
				}
			}
		]);
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		assert!(parsed.chats[0].messages.len() <= 2);
		Ok(())
	}

	#[test]
	fn image_only_message_gets_placeholder() -> TestResult {
		let payload = json!({
			"chat": {"title": "Images"},
			"messages": [
				{
					"role": "user",
					"content": "",
					"content_parts": [
						{"type": "image", "image_id": "img-1"},
						{"type": "file", "attachment_id": Uuid::new_v4(), "filename": "doc.pdf"}
					]
				}
			]
		});
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		let msg = &parsed.chats[0].messages[0];
		assert!(msg.content.contains("📎"));
		assert!(msg.content.contains("doc.pdf"));
		let dropped = parsed.warnings.iter().find(|w| w.reason == ImportWarningReason::ContentDropped);
		assert!(dropped.is_some());
		assert_eq!(dropped.and_then(|w| w.count), Some(2));
		Ok(())
	}

	#[test]
	fn dropped_tool_calls_are_counted() -> TestResult {
		let payload = json!({
			"chat": {"title": "Tools"},
			"messages": [
				{
					"role": "assistant",
					"content": "Let me check",
					"tool_calls": [
						{"tool_call_id": "call-1", "tool_name": "search", "input_args": {}},
						{"tool_call_id": "call-2", "tool_name": "calc", "input_args": {}}
					]
				}
			]
		});
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		let dropped = parsed.warnings.iter().find(|w| w.reason == ImportWarningReason::ContentDropped);
		assert!(dropped.is_some());
		assert_eq!(dropped.and_then(|w| w.count), Some(2));
		assert_eq!(parsed.skipped_count, 0);
		Ok(())
	}

	#[test]
	fn chatgpt_tool_role_nodes_counted_as_dropped() -> TestResult {
		let payload = json!([
			{
				"title": "Tool Nodes",
				"current_node": "n3",
				"mapping": {
					"root": {"id": "root", "parent": null, "children": ["n1"], "message": null},
					"n1": {
						"id": "n1", "parent": "root", "children": ["n2"],
						"message": {"author": {"role": "user"}, "create_time": 1.0, "content": {"parts": ["question"]}}
					},
					"n2": {
						"id": "n2", "parent": "n1", "children": ["n3"],
						"message": {"author": {"role": "tool"}, "create_time": 2.0, "content": {"parts": ["tool result"]}}
					},
					"n3": {
						"id": "n3", "parent": "n2", "children": [],
						"message": {"author": {"role": "assistant"}, "create_time": 3.0, "content": {"parts": ["answer"]}}
					}
				}
			}
		]);
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		assert_eq!(parsed.chats[0].messages.len(), 2);
		let dropped = parsed.warnings.iter().find(|w| w.reason == ImportWarningReason::ContentDropped);
		assert!(dropped.is_some());
		assert_eq!(dropped.and_then(|w| w.count), Some(1));
		Ok(())
	}

	#[test]
	fn nul_characters_are_stripped() -> TestResult {
		let payload = json!({
			"chat": {"title": "Nul\u{0}Title"},
			"messages": [
				{"role": "user", "content": "Hello\u{0}World", "reasoning_content": "Think\u{0}ing"}
			]
		});
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		assert_eq!(parsed.chats[0].title.as_deref(), Some("NulTitle"));
		assert_eq!(parsed.chats[0].messages[0].content, "HelloWorld");
		assert_eq!(parsed.chats[0].messages[0].reasoning_content.as_deref(), Some("Thinking"));
		Ok(())
	}

	#[test]
	fn chatgpt_content_text_field_imported_when_parts_missing() -> TestResult {
		let payload = json!([
			{
				"title": "Code Content",
				"current_node": "n1",
				"mapping": {
					"root": {"id": "root", "parent": null, "children": ["n1"], "message": null},
					"n1": {
						"id": "n1", "parent": "root", "children": [],
						"message": {
							"author": {"role": "assistant"},
							"create_time": 1.0,
							"content": {"content_type": "code", "text": "fn main() {}"}
						}
					}
				}
			}
		]);
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		assert_eq!(parsed.chats[0].messages[0].content, "fn main() {}");
		Ok(())
	}

	#[test]
	fn text_in_content_and_parts_not_duplicated() -> TestResult {
		let payload = json!({
			"chat": {"title": "No Dup"},
			"messages": [
				{
					"role": "user",
					"content": "Hello",
					"content_parts": [
						{"type": "text", "text": "Hello"},
						{"type": "image", "image_id": "img-1"}
					]
				}
			]
		});
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats[0].messages[0].content, "Hello");
		Ok(())
	}

	#[test]
	fn format_detected_from_first_recognisable_item() -> TestResult {
		let payload = json!([
			{"foo": "bar"},
			{"chat": {"title": "Detected"}, "messages": [{"role": "user", "content": "hi"}]}
		]);
		let parsed = parse_import_payload(&serde_json::to_vec(&payload)?)?;
		assert_eq!(parsed.chats.len(), 1);
		assert_eq!(parsed.chats[0].title.as_deref(), Some("Detected"));
		Ok(())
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

		let err = Chat::import_from_bytes(&pool, &user_id, Some(&foreign_ws.id), &payload).await.unwrap_err();
		assert!(matches!(err, ChatImportError::WorkspaceNotFound));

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

	#[sqlx::test(migrations = "./migrations")]
	async fn import_several_chats_reads_back_in_order_with_parent_chain(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let payload = serde_json::to_vec(&json!([
			{
				"chat": {"title": "Chat A"},
				"messages": [
					{"role": "user", "content": "A1", "created_at": "2024-01-01T00:00:00Z"},
					{"role": "assistant", "content": "A2", "created_at": "2024-01-01T00:00:01Z"},
					{"role": "user", "content": "A3", "created_at": "2024-01-01T00:00:02Z"}
				]
			},
			{
				"chat": {"title": "Chat B"},
				"messages": [
					{"role": "user", "content": "B1", "created_at": "2024-01-02T00:00:00Z"},
					{"role": "assistant", "content": "B2", "created_at": "2024-01-02T00:00:01Z"}
				]
			}
		]))?;

		let imported = Chat::import_from_bytes(&pool, &user_id, None, &payload).await?;
		assert_eq!(imported.imported_count, 2);
		assert_eq!(imported.chats[0].title.as_deref(), Some("Chat A"));
		assert_eq!(imported.chats[1].title.as_deref(), Some("Chat B"));
		assert_eq!(imported.chats[0].message_count, 3);
		assert_eq!(imported.chats[1].message_count, 2);

		let msgs_a = Message::list_active_by_chat(&pool, &imported.chats[0].id).await?;
		assert_eq!(msgs_a.len(), 3);
		assert_eq!(msgs_a[0].content, "A1");
		assert_eq!(msgs_a[1].content, "A2");
		assert_eq!(msgs_a[2].content, "A3");
		assert_eq!(msgs_a[0].parent_id, None);
		assert_eq!(msgs_a[1].parent_id, Some(msgs_a[0].id));
		assert_eq!(msgs_a[2].parent_id, Some(msgs_a[1].id));
		assert!(msgs_a[0].created_at < msgs_a[1].created_at);
		assert!(msgs_a[1].created_at < msgs_a[2].created_at);

		let msgs_b = Message::list_active_by_chat(&pool, &imported.chats[1].id).await?;
		assert_eq!(msgs_b.len(), 2);
		assert_eq!(msgs_b[0].content, "B1");
		assert_eq!(msgs_b[1].content, "B2");
		assert_eq!(msgs_b[0].parent_id, None);
		assert_eq!(msgs_b[1].parent_id, Some(msgs_b[0].id));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn failing_import_leaves_no_chats_behind(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		sqlx::query("ALTER TABLE messages ADD CONSTRAINT refuse_boom CHECK (content <> 'boom')").execute(&pool).await?;
		let payload = serde_json::to_vec(&json!([
			{"chat": {"title": "Fine"}, "messages": [{"role": "user", "content": "hi"}]},
			{"chat": {"title": "Fails"}, "messages": [{"role": "user", "content": "boom"}]}
		]))?;

		let result = Chat::import_from_bytes(&pool, &user_id, None, &payload).await;
		assert!(matches!(result, Err(ChatImportError::Database(_))));

		let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM chats WHERE user_id = $1").bind(user_id).fetch_one(&pool).await?;
		assert_eq!(count, 0);
		Ok(())
	}

	fn oxide_times(chat: serde_json::Value, times: &[Option<&str>]) -> TestResult<Vec<String>> {
		let messages: Vec<_> = times.iter().map(|time| json!({"role": "user", "content": "x", "created_at": time})).collect();
		let parsed = parse_import_payload(&serde_json::to_vec(&json!({"chat": chat, "messages": messages}))?)?;
		Ok(parsed.chats[0].messages.iter().map(|m| m.created_at.to_rfc3339_opts(chrono::SecondsFormat::Micros, true)).collect())
	}

	#[test]
	fn missing_times_never_move_the_known_ones() -> TestResult {
		let times = oxide_times(json!({"title": "t", "created_at": "2024-01-01T00:00:00Z"}), &[None, Some("2024-01-01T00:00:05Z"), None, Some("2024-01-01T00:00:09Z")])?;
		assert_eq!(times, ["2024-01-01T00:00:00.000000Z", "2024-01-01T00:00:05.000000Z", "2024-01-01T00:00:05.000001Z", "2024-01-01T00:00:09.000000Z"]);
		Ok(())
	}

	#[test]
	fn messages_older_than_their_chat_keep_their_times() -> TestResult {
		let times = oxide_times(json!({"title": "branch", "created_at": "2025-06-01T00:00:00Z"}), &[Some("2024-01-01T00:00:00Z"), Some("2024-01-02T00:00:00Z")])?;
		assert_eq!(times, ["2024-01-01T00:00:00.000000Z", "2024-01-02T00:00:00.000000Z"]);
		Ok(())
	}

	#[test]
	fn times_closer_than_a_microsecond_stay_apart_in_the_database() -> TestResult {
		let times = oxide_times(json!({"title": "t"}), &[Some("2024-01-01T00:00:00.000000100Z"), Some("2024-01-01T00:00:00.000000900Z")])?;
		assert_eq!(times, ["2024-01-01T00:00:00.000000Z", "2024-01-01T00:00:00.000001Z"]);
		Ok(())
	}

	#[test]
	fn times_postgres_cannot_store_count_as_missing() -> TestResult {
		let times = oxide_times(json!({"title": "t", "created_at": "-9000-01-01T00:00:00Z"}), &[Some("2024-01-01T00:00:00Z"), Some("+200000-01-01T00:00:00Z")])?;
		assert_eq!(times, ["2024-01-01T00:00:00.000000Z", "2024-01-01T00:00:00.000001Z"]);
		Ok(())
	}
}
