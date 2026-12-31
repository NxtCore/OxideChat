#[cfg(test)]
mod tests {
	use crate::config::Config;
	use crate::tests::support::{TestResult, create_user};
	use crate::utils::response::ErrorCode;
	use crate::types::{
		AppError,
		AssignmentKind, AssignmentRef, Chat, CostDetails, INTERACTIVE_UI_PROMPT, InteractiveUiSettings, Message, ReasoningDetails, ReplaceAssignmentsRequest, RequestSettings,
		StreamingUserMessageCreate, UsageDetails, validate_ui_state,
	};
	use serde_json::json;
	use sqlx::PgPool;
	use uuid::Uuid;

	#[test]
	fn validate_ui_state_checks_structure_keys_and_limits() {
		assert!(validate_ui_state(&json!({})));
		assert!(validate_ui_state(&json!({"amount": 250, "tax": true, "plan": "pro", "items": [1, 2, 3]})));
		assert!(!validate_ui_state(&json!([])));
		assert!(!validate_ui_state(&json!("not-an-object")));
		assert!(!validate_ui_state(&json!({"__proto__": {"polluted": true}})));
		assert!(!validate_ui_state(&json!({"nested": {"constructor": 1}})));
		assert!(!validate_ui_state(&json!({"prototype": true})));

		let huge = "x".repeat(40 * 1024);
		assert!(!validate_ui_state(&json!({"blob": huge})));

		let deep = json!({"a": {"b": {"c": {"d": {"e": {"f": {"g": 1}}}}}}});
		assert!(!validate_ui_state(&deep));
	}

	#[test]
	fn rerouted_requests_lose_the_interactive_ui_prompt() {
		use omniference::types::{ChatRequestIR, ContentPart, Message as OmniMessage, Role};
		let system = |text: String| OmniMessage { role: Role::System, parts: vec![ContentPart::Text(text)], name: None, is_error: None };
		let mut request = ChatRequestIR { messages: vec![system(format!("Be brief.\n\n{INTERACTIVE_UI_PROMPT}"))], ..Default::default() };
		crate::types::drop_interactive_ui_prompt(&mut request);
		assert!(matches!(request.messages[0].parts.first(), Some(ContentPart::Text(text)) if text == "Be brief."));

		let mut only = ChatRequestIR { messages: vec![system(INTERACTIVE_UI_PROMPT.to_owned())], ..Default::default() };
		crate::types::drop_interactive_ui_prompt(&mut only);
		assert!(only.messages.is_empty());
	}

	#[test]
	fn interactive_ui_prompt_is_concise_and_conditional() {
		assert!(INTERACTIVE_UI_PROMPT.len() < 3500);
		assert!(INTERACTIVE_UI_PROMPT.contains("plain Markdown"));
		assert!(INTERACTIVE_UI_PROMPT.contains("<State"));
		assert!(INTERACTIVE_UI_PROMPT.contains("<Chart"));
		assert!(INTERACTIVE_UI_PROMPT.contains("<Show"));
		assert!(INTERACTIVE_UI_PROMPT.contains("<Quiz"));
		assert!(INTERACTIVE_UI_PROMPT.contains("<Diagram"));
		assert!(INTERACTIVE_UI_PROMPT.contains("```html"));
	}

	#[test]
	fn interactive_ui_settings_applies_to_all_provider_or_model() {
		let p1 = Uuid::new_v4();
		let p2 = Uuid::new_v4();
		let m1 = Uuid::new_v4();
		let m2 = Uuid::new_v4();

		let empty = InteractiveUiSettings::default();
		assert!(!empty.applies_to(&p1, &m1));

		let all = InteractiveUiSettings { all_models: true, ..Default::default() };
		assert!(all.applies_to(&p1, &m1));

		let scoped = InteractiveUiSettings {
			all_models: false,
			provider_ids: vec![p1],
			model_ids: vec![m2],
		};
		assert!(scoped.applies_to(&p1, &m1));
		assert!(scoped.applies_to(&p2, &m2));
		assert!(!scoped.applies_to(&p2, &m1));
	}

	#[sqlx::test]
	async fn central_interactive_ui_assignments_persist_and_reject_unknown_targets(pool: PgPool) -> TestResult {
		let provider_id: Uuid = sqlx::query_scalar("INSERT INTO providers (kind, name, base_url, is_enabled) VALUES ('OPENAI', 'InteractiveTest', 'https://example.com/v1', true) RETURNING id")
			.fetch_one(&pool)
			.await?;
		let model_id: Uuid = sqlx::query_scalar(
			"INSERT INTO models (provider_id, model_id, display_name, capabilities, input_modalities, output_modalities, is_enabled) VALUES ($1, 'InteractiveTest:demo', 'Demo', '[\"TOOLS\"]'::jsonb, '[\"text\"]'::jsonb, '[\"text\"]'::jsonb, true) RETURNING id",
		)
		.bind(provider_id)
		.fetch_one(&pool)
		.await?;

		let admin = create_user(&pool).await?;
		let invalid = ReplaceAssignmentsRequest {
			targets: vec![AssignmentRef {
				kind: AssignmentKind::Provider,
				id: Some(Uuid::new_v4()),
				role: None,
			}],
		};
		assert!(matches!(Config::replace_interactive_ui_assignments(&pool, &admin, &invalid).await, Err(AppError::Code(ErrorCode::ValidationFailed))));

		let embedding_id: Uuid = sqlx::query_scalar(
			"INSERT INTO models (provider_id, model_id, display_name, capabilities, input_modalities, output_modalities, is_enabled) VALUES ($1, 'InteractiveTest:embed', 'Embed', '[\"EMBEDDINGS\"]'::jsonb, '[\"text\"]'::jsonb, '[\"EMBEDDINGS\"]'::jsonb, true) RETURNING id",
		)
		.bind(provider_id)
		.fetch_one(&pool)
		.await?;
		let embedding = ReplaceAssignmentsRequest {
			targets: vec![AssignmentRef {
				kind: AssignmentKind::Model,
				id: Some(embedding_id),
				role: None,
			}],
		};
		assert!(matches!(Config::replace_interactive_ui_assignments(&pool, &admin, &embedding).await, Err(AppError::Code(ErrorCode::ValidationFailed))));

		let valid = ReplaceAssignmentsRequest {
			targets: vec![
				AssignmentRef {
					kind: AssignmentKind::Provider,
					id: Some(provider_id),
					role: None,
				},
				AssignmentRef {
					kind: AssignmentKind::Model,
					id: Some(model_id),
					role: None,
				},
			],
		};
		let settings = Config::replace_interactive_ui_assignments(&pool, &admin, &valid).await?;
		assert_eq!(settings.provider_ids, vec![provider_id]);
		assert_eq!(settings.model_ids, vec![model_id]);
		assert!(settings.applies_to(&provider_id, &model_id));
		let audited: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE actor_id = $1 AND event = 'config_updated' AND metadata->'after'->'model_ids'->>0 = $2")
			.bind(admin)
			.bind(model_id.to_string())
			.fetch_one(&pool)
			.await?;
		assert_eq!(audited, 1);

		let assignments = Config::interactive_ui_assignments(&pool, &settings).await?;
		assert_eq!(assignments.targets.len(), 2);
		assert!(assignments.targets.iter().any(|t| t.kind == AssignmentKind::Provider && t.label == "InteractiveTest"));
		assert!(assignments.targets.iter().any(|t| t.kind == AssignmentKind::Model && t.label == "InteractiveTest / Demo"));
		Ok(())
	}

	#[sqlx::test]
	async fn message_ui_state_persists_and_copies_on_branch(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let chat = Chat::create(&pool, &user_id, None, Some("UI state test")).await?;
		let user_msg = Message::create_streaming_user(
			&pool,
			StreamingUserMessageCreate {
				chat_id: &chat.id,
				content: "Show demo",
				content_parts: None,
				model_id: None,
				reasoning_details: &ReasoningDetails::default(),
				usage_details: &UsageDetails::default(),
				cost_details: &CostDetails::default(),
				request_settings: &RequestSettings::default(),
				parent_id: None,
			},
		)
		.await?;
		let assistant_msg = sqlx::query_as::<_, Message>(
			"INSERT INTO messages (chat_id, role, content, parent_id) VALUES ($1, 'assistant', $2, $3) RETURNING *",
		)
		.bind(chat.id)
		.bind("<State count={1} /><Metric label=\"Count\" value={count} />")
		.bind(user_msg.id)
		.fetch_one(&pool)
		.await?;

		let state = json!({"count": 7, "includeTax": true});
		let provider = Uuid::new_v4();
		let mut scope = InteractiveUiSettings { all_models: true, ..Default::default() };
		assert!(Message::update_ui_state(&pool, &assistant_msg.id, &chat.id, &state, &scope).await?.is_none());
		sqlx::query("UPDATE messages SET request_settings = $1 WHERE id = $2")
			.bind(json!({"interactive_ui_provider_id": provider}))
			.bind(assistant_msg.id)
			.execute(&pool)
			.await?;
		scope.all_models = false;
		assert!(Message::update_ui_state(&pool, &assistant_msg.id, &chat.id, &state, &scope).await?.is_none());
		scope.provider_ids.push(provider);
		assert!(Message::update_ui_state(&pool, &user_msg.id, &chat.id, &state, &scope).await?.is_none());

		let updated = Message::update_ui_state(&pool, &assistant_msg.id, &chat.id, &state, &scope).await?.ok_or("assistant message not updated")?;
		assert_eq!(updated.ui_state.0, state);

		let (branched_chat, _) = Chat::branch(&pool, &user_id, (&chat, &assistant_msg), (None, Some("Branched"))).await?;

		let copied = Message::list_active_by_chat(&pool, &branched_chat.id).await?;
		let copied_assistant = copied.iter().find(|m| m.role == "assistant").ok_or("copied assistant missing")?;
		assert_eq!(copied_assistant.ui_state.0, state);
		Ok(())
	}
}
