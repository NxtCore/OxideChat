#[cfg(test)]
mod turns {
	use crate::tests::gateway::support::{TestResult, create_provider_model, create_user, job_state};
	use crate::types::chat::runner::agent::{AgentRun, ToolCall, offered_tool_names};
	use crate::types::chat::runner::prepare::{PreparedTurn, TurnRole, offer_office_tools};
	use crate::types::office::{OfficeApp, document_text};
	use crate::types::*;
	use omniference::types::{ChatRequestIR, ContentPart, Message as OmniMessage, Role, ToolChoice, ToolSpec};
	use serde_json::json;
	use sqlx::PgPool;
	use std::sync::Arc;
	use std::time::{Duration, Instant};
	use uuid::Uuid;

	const TOOL: &str = "word_read_selection";

	fn call() -> ToolCall {
		ToolCall {
			id: "call-1".to_string(),
			name: TOOL.to_string(),
			args: json!({}),
		}
	}

	async fn run(state: &Arc<JobState>, user_id: Uuid, app: Option<OfficeApp>, role: TurnRole) -> TestResult<AgentRun> {
		let (_, model_id) = create_provider_model(&state.db, &Uuid::new_v4().to_string(), &Uuid::new_v4().to_string()).await?;
		let chat = Chat::create(&state.db, &user_id, None, Some("Office")).await?;
		let mut ir = ChatRequestIR::default();
		let office_app = offer_office_tools(&mut ir, app, &[], &[]);
		let turn = PreparedTurn {
			chat_id: chat.id,
			model_id,
			reservation: None,
			output_estimate: 1_000,
			user_id,
			user_message: None,
			ir,
			assistant_parent_id: None,
			assistant_fork_index: 1,
			reasoning_effort: None,
			reasoning_budget_tokens: None,
			request_settings: RequestSettings::default(),
			needs_title: false,
			active: true,
			arena_round_id: None,
			knowledge_base_ids: Vec::new(),
			office_app,
			cancel: tokio_util::sync::CancellationToken::new(),
			running: None,
			agents: None,
			role,
		};
		Ok(AgentRun::new(Arc::clone(state), turn, Instant::now()))
	}

	#[test]
	fn a_request_names_the_app_or_none() -> TestResult {
		let request = |app: serde_json::Value| serde_json::from_value::<StreamRequest>(json!({"content": "hello", "model_key": "m", "office_app": app}));
		assert_eq!(request(json!("word"))?.office_app, Some(OfficeApp::Word));
		assert_eq!(request(json!(null))?.office_app, None);
		assert!(request(json!("notepad")).is_err());
		assert_eq!(
			serde_json::from_value::<StreamRequest>(json!({"content": "hello", "model_key": "m"}))?.office_app,
			None
		);
		Ok(())
	}

	#[test]
	fn a_turn_from_word_offers_its_tools_to_models_that_call_tools() {
		let capabilities = |code: &str| vec![code.to_string()];
		let mut ir = ChatRequestIR {
			tools: vec![ToolSpec::JsonSchema {
				name: TOOL.to_string(),
				description: Some("A tool of the user with the same name".to_string()),
				schema: json!({"type": "object"}),
				strict: None,
				defer_loading: false,
			}],
			tool_choice: ToolChoice::None,
			..ChatRequestIR::default()
		};
		assert_eq!(offer_office_tools(&mut ir, None, &[], &capabilities("TOOLS")), None);
		assert_eq!(offer_office_tools(&mut ir, Some(OfficeApp::Word), &[], &capabilities("VISION")), None);
		assert!(matches!(ir.tool_choice, ToolChoice::None));

		assert_eq!(offer_office_tools(&mut ir, Some(OfficeApp::Word), &[], &capabilities("TOOLS")), Some(OfficeApp::Word));
		assert!(matches!(ir.tool_choice, ToolChoice::Auto));
		assert_eq!(ir.tools.len(), 7);
		assert!(ir.tools.iter().all(|ToolSpec::JsonSchema { description, .. }| description.as_deref().is_some_and(|text| text.contains("Word document"))));
		assert!(offered_tool_names(&ir.tools).contains(TOOL));
	}

	#[test]
	fn a_user_turns_editing_off_but_not_reading() -> TestResult {
		let request: StreamRequest = serde_json::from_value(json!({
			"content": "hello",
			"model_key": "m",
			"office_app": "word",
			"office_tools_off": ["word_edit", "word_search", "unknown"]
		}))?;
		let mut ir = ChatRequestIR::default();
		offer_office_tools(&mut ir, request.office_app, &request.office_tools_off, &[]);
		let offered = offered_tool_names(&ir.tools);
		assert_eq!(offered.len(), 6);
		assert!(!offered.contains("word_edit") && offered.contains("word_search"));
		Ok(())
	}

	fn system_prompt(ir: &ChatRequestIR) -> &str {
		match ir.messages.first() {
			Some(OmniMessage { role: Role::System, parts, .. }) => match parts.as_slice() {
				[ContentPart::Text(text)] => text,
				_ => "",
			},
			_ => "",
		}
	}

	#[test]
	fn the_model_learns_that_a_document_is_open_and_whether_it_may_edit() {
		let mut ir = ChatRequestIR::default();
		offer_office_tools(&mut ir, Some(OfficeApp::Word), &[], &[]);
		assert!(system_prompt(&ir).contains("Microsoft Word") && system_prompt(&ir).contains("word_edit"));

		let mut ir = ChatRequestIR::default();
		offer_office_tools(&mut ir, None, &[], &[]);
		assert_eq!(system_prompt(&ir), "");

		ir.messages.push(OmniMessage {
			role: Role::System,
			parts: vec![ContentPart::Text(format!("Be kind.\n\n{INTERACTIVE_UI_PROMPT}"))],
			name: None,
			is_error: None,
		});
		offer_office_tools(&mut ir, Some(OfficeApp::Word), &["word_edit".to_string()], &[]);
		assert_eq!(ir.messages.len(), 1);
		assert!(!system_prompt(&ir).contains("word_edit") && system_prompt(&ir).contains("turned off editing"));
		drop_interactive_ui_prompt(&mut ir);
		assert!(system_prompt(&ir).ends_with("Be kind."));
	}

	#[test]
	fn guard_rules_read_every_text_of_a_result() {
		let result = json!({"total": 1, "matches": [{"id": "1f", "text": "Salary", "section": {"text": "Terms"}}], "cut": true});
		assert_eq!(document_text(&result).lines().collect::<std::collections::BTreeSet<_>>(), ["1f", "Salary", "Terms"].into());
		assert_eq!(document_text(&json!(null)), "");
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn users_see_every_tool_of_word_in_their_language(pool: PgPool) -> TestResult {
		crate::i18n::I18n::init(&pool).await;
		let tools = OfficeApp::Word.tool_list();
		assert_eq!(tools.len(), 7);
		assert_eq!(tools.iter().filter(|tool| tool.optional).map(|tool| tool.name.as_str()).collect::<Vec<_>>(), ["word_edit", "word_comment"]);
		for tool in tools {
			assert!(OfficeApp::Word.has_tool(&tool.name));
			assert!(!tool.display_name.contains("office.tools") && !tool.description.contains("office.tools"), "{} has no text", tool.name);
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn the_pane_of_the_user_runs_the_call(pool: PgPool) -> TestResult {
		let state = job_state(pool.clone());
		let user_id = create_user(&pool).await?;
		let run = run(&state, user_id, Some(OfficeApp::Word), TurnRole::Main).await?;
		let (event, tool_id, mut pending) = run.client_tool(&call()).await.ok_or("the call did not go to the pane")?;
		assert_eq!(
			serde_json::to_value(&event)?,
			json!({"type": "client_tool_call", "id": "call-1", "name": TOOL, "args": {}, "office_app": "word"})
		);
		assert_eq!(tool_id, None);
		assert!(!state.client_tool_pending.resolve("call-1", Uuid::new_v4(), json!({"text": "forged"})).await);
		assert!(state.client_tool_pending.resolve("call-1", user_id, json!({"text": "Selected"})).await);
		assert_eq!(pending.wait(Duration::from_secs(1)).await, Some(json!({"text": "Selected"})));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn no_call_leaves_for_a_pane_that_is_not_there(pool: PgPool) -> TestResult {
		let state = job_state(pool.clone());
		let user_id = create_user(&pool).await?;
		let browser = run(&state, user_id, None, TurnRole::Main).await?;
		assert!(browser.client_tool(&call()).await.is_none());
		let subagent = run(&state, user_id, Some(OfficeApp::Word), TurnRole::Background).await?;
		assert!(subagent.client_tool(&call()).await.is_none());
		Ok(())
	}
}
