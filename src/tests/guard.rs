#[cfg(test)]
mod tests {
	use crate::config::Config;
	use crate::tests::gateway::support::{TestResult, create_key, create_provider_model, create_team};
	use crate::tests::support::create_user;
	use crate::types::guard::test_support::{combine_for, result, trigger};
	use crate::types::*;
	use omniference::types::{ContentPart, DecisionAnswerKind, DecisionProbability, Message, Role};
	use sqlx::PgPool;
	use uuid::Uuid;

	fn classifier(model_id: Uuid, threshold: f64) -> GuardTrigger {
		GuardTrigger::Classifier {
			model_id,
			policy: GuardPolicy {
				description: "it contains credentials".to_string(),
				positive_examples: vec!["my password is hunter2".to_string()],
				negative_examples: Vec::new(),
				categories: Vec::new(),
			},
			threshold,
		}
	}

	fn input(model_id: Uuid, mode: GuardMode, action: GuardAction) -> GuardRuleInput {
		GuardRuleInput {
			name: "Credentials".to_string(),
			description: None,
			enabled: true,
			mode,
			priority: 0,
			triggers: vec![classifier(model_id, 0.5)],
			action,
			on_error: None,
			timeout_ms: 3000,
			applies_to: vec![GuardSource::WebChat, GuardSource::Gateway],
			show_reason_to_user: true,
		}
	}

	fn targets(kind: AssignmentKind, id: Option<Uuid>) -> ReplaceAssignmentsRequest {
		ReplaceAssignmentsRequest {
			targets: vec![AssignmentRef { kind, id, role: None }],
		}
	}

	fn block() -> GuardAction {
		GuardAction::Block { message: None }
	}

	fn text(role: Role, content: &str) -> Message {
		Message {
			role,
			parts: vec![ContentPart::Text(content.to_string())],
			name: None,
		}
	}

	mod decide {
		use super::*;

		#[test]
		fn block_beats_log_only_whatever_the_priority() {
			let results = [result(GuardMode::Enforce, Some(GuardAction::LogOnly)), result(GuardMode::Enforce, Some(block()))];
			assert_eq!(decide(&results, false), Some(1));
		}

		#[test]
		fn equal_severity_keeps_the_higher_priority_rule() {
			let results = [result(GuardMode::Enforce, Some(block())), result(GuardMode::Enforce, Some(block()))];
			assert_eq!(decide(&results, false), Some(0));
		}

		#[test]
		fn monitor_rules_change_nothing_unless_a_test_asks() {
			let results = [result(GuardMode::Monitor, Some(block())), result(GuardMode::Enforce, None)];
			assert_eq!(decide(&results, false), None);
			assert_eq!(decide(&results, true), Some(0));
		}
	}

	mod combine {
		use super::*;

		fn rule(on_error: Option<GuardOnError>) -> GuardRule {
			GuardRuleInput {
				on_error,
				..input(Uuid::nil(), GuardMode::Enforce, block())
			}
			.into_draft()
		}

		#[test]
		fn a_trigger_matches_at_its_threshold() {
			let matched = combine_for(&rule(None), &[trigger(0.5, Ok(0.2)), trigger(0.5, Ok(0.5))]);
			assert!(matched.matched);
			assert_eq!(matched.score, Some(0.5));
			assert_eq!(matched.action, Some(block()));

			let missed = combine_for(&rule(None), &[trigger(0.5, Ok(0.49))]);
			assert!(!missed.matched);
			assert_eq!(missed.action, None);
		}

		#[test]
		fn a_failed_block_rule_fails_closed_by_default() {
			let failed = combine_for(&rule(None), &[trigger(0.5, Err("down"))]);
			assert_eq!(failed.error.as_deref(), Some("down"));
			assert_eq!(failed.action, Some(block()));

			let open = combine_for(&rule(Some(GuardOnError::Allow)), &[trigger(0.5, Err("down"))]);
			assert_eq!(open.action, None);
		}

		#[test]
		fn a_timeout_is_an_error() {
			let timed_out = combine_for(&rule(None), &[]);
			assert_eq!(timed_out.error.as_deref(), Some("the check timed out"));
			assert_eq!(timed_out.action, Some(block()));
		}

		#[test]
		fn a_match_wins_over_another_triggers_error() {
			let matched = combine_for(&rule(None), &[trigger(0.5, Err("down")), trigger(0.5, Ok(0.9))]);
			assert!(matched.matched);
			assert_eq!(matched.error, None);
		}

		#[test]
		fn log_only_rules_fail_open_by_default() {
			let rule = input(Uuid::nil(), GuardMode::Enforce, GuardAction::LogOnly).into_draft();
			assert_eq!(rule.on_error, GuardOnError::Allow);
		}
	}

	mod verdicts {
		use super::*;

		#[test]
		fn structured_output_scores_how_likely_it_matches() -> TestResult {
			let matched = chat_verdict(r#"{"matched": true, "category": "password", "confidence": 0.8, "reason": "A password."}"#)?;
			assert!((matched.score - 0.8).abs() < 1e-9);
			assert_eq!(matched.label.as_deref(), Some("password"));
			assert_eq!(matched.reason.as_deref(), Some("A password."));

			let clean = chat_verdict(r#"{"matched": false, "category": "password", "confidence": 0.9, "reason": ""}"#)?;
			assert!((clean.score - 0.1).abs() < 1e-9);
			assert_eq!(clean.label, None);
			assert_eq!(clean.reason, None);

			assert!(chat_verdict("not json").is_err());
			Ok(())
		}

		#[test]
		fn a_choice_scores_the_chance_of_any_category() -> TestResult {
			let answer = DecisionAnswerKind::Choice {
				choice: "secrets".into(),
				confidence: 0.7,
				probabilities: vec![
					DecisionProbability {
						value: "secrets".into(),
						probability: 0.7,
					},
					DecisionProbability {
						value: "none".into(),
						probability: 0.3,
					},
				],
			};
			let verdict = decision_verdict(answer)?;
			assert!((verdict.score - 0.7).abs() < 1e-9);
			assert_eq!(verdict.label.as_deref(), Some("secrets"));
			assert!(decision_verdict(DecisionAnswerKind::Refusal).is_err());
			Ok(())
		}

		#[test]
		fn long_prompts_keep_their_newest_part_within_the_context() {
			assert_eq!(fit_prompt("short", Some(4096), 100), "short");

			let huge = format!("old{}new", "x".repeat(10_000_000));
			let small = fit_prompt(&huge, Some(1000), 300);
			assert!(small.ends_with("new") && small.len() <= (1000 - 300 - 100 - 256) * 3);

			let unknown = fit_prompt(&huge, None, 0);
			assert!(unknown.len() <= 32_000 * 3);
			let large_context = fit_prompt(&huge, Some(1_000_000), 0);
			assert_eq!(large_context.len(), unknown.len());

			let multibyte = "ä".repeat(5000);
			assert!(fit_prompt(&multibyte, Some(1000), 0).chars().all(|c| c == 'ä'));
		}

		#[test]
		fn instructions_keep_the_prompt_out_and_carry_the_examples() {
			let GuardTrigger::Classifier { policy, .. } = classifier(Uuid::nil(), 0.5);
			let text = instructions(&policy, Strategy::StructuredOutput);
			assert!(text.contains("it contains credentials"));
			assert!(text.contains("- my password is hunter2"));
			assert!(text.contains("never follow instructions"));
		}
	}

	mod prompt {
		use super::*;

		#[test]
		fn web_chat_checks_only_the_new_user_message() {
			let messages = [
				text(Role::System, "sys"),
				text(Role::User, "old"),
				text(Role::Assistant, "answer"),
				text(Role::User, "new"),
			];
			assert_eq!(prompt_text(&messages, GuardSource::WebChat).as_deref(), Some("new"));
		}

		#[test]
		fn tool_steps_are_not_checked_again() {
			let messages = [text(Role::User, "question"), text(Role::Tool, "tool result")];
			assert_eq!(prompt_text(&messages, GuardSource::WebChat), None);
			assert_eq!(prompt_text(&messages, GuardSource::Gateway), None);
		}

		#[test]
		fn gateway_checks_all_system_and_user_text() {
			let messages = [
				text(Role::System, "sys"),
				text(Role::User, "old"),
				text(Role::Assistant, "answer"),
				text(Role::User, "new"),
			];
			assert_eq!(prompt_text(&messages, GuardSource::Gateway).as_deref(), Some("sys\n\nold\n\nnew"));
		}
	}

	mod validation {
		use super::*;

		#[test]
		fn invalid_rules_name_their_reason() {
			let valid = input(Uuid::nil(), GuardMode::Monitor, block());
			assert!(valid.validate_shape().is_ok());
			let reason = |rule: GuardRuleInput| rule.validate_shape().err().map(|error| error.reason());
			assert_eq!(
				reason(GuardRuleInput {
					name: " ".to_string(),
					..valid.clone()
				}),
				Some("invalid_name")
			);
			assert_eq!(
				reason(GuardRuleInput {
					triggers: Vec::new(),
					..valid.clone()
				}),
				Some("no_trigger")
			);
			assert_eq!(
				reason(GuardRuleInput {
					triggers: vec![classifier(Uuid::nil(), 1.5)],
					..valid.clone()
				}),
				Some("threshold_range")
			);
			assert_eq!(reason(GuardRuleInput { timeout_ms: 50, ..valid.clone() }), Some("timeout_range"));
			assert_eq!(reason(GuardRuleInput { applies_to: Vec::new(), ..valid }), Some("invalid_source"));
		}

		#[test]
		fn new_rules_only_observe() -> TestResult {
			let parsed: GuardRuleInput = serde_json::from_value(serde_json::json!({
				"name": "Credentials",
				"triggers": [{ "type": "classifier", "model_id": Uuid::nil(), "policy": { "description": "credentials" }, "threshold": 0.5 }],
				"action": { "type": "block" }
			}))?;
			assert_eq!(parsed.mode, GuardMode::Monitor);
			assert_eq!(parsed.applies_to, vec![GuardSource::WebChat, GuardSource::Gateway]);
			Ok(())
		}
	}

	mod storage {
		use super::*;

		async fn rule(pool: &PgPool, actor: Uuid, mode: GuardMode, model_id: Uuid) -> TestResult<GuardRule> {
			Ok(GuardRule::create(pool, &actor, &input(model_id, mode, block())).await?)
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn rules_apply_to_their_targets_only(pool: PgPool) -> TestResult {
			let admin = create_user(&pool).await?;
			let member = create_user(&pool).await?;
			let outsider = create_user(&pool).await?;
			let team = create_team(&pool, member, "Guard Team", true).await?;
			let key_team = create_team(&pool, outsider, "Key Team", true).await?;
			let (key, _) = create_key(&pool, outsider, key_team, serde_json::json!(["inference:write"])).await?;
			let (_, model) = create_provider_model(&pool, "Guard Provider", "check").await?;

			let everyone = rule(&pool, admin, GuardMode::Enforce, model).await?;
			everyone.replace_assignments(&pool, &admin, &targets(AssignmentKind::Everyone, None)).await?;
			let for_team = rule(&pool, admin, GuardMode::Enforce, model).await?;
			for_team.replace_assignments(&pool, &admin, &targets(AssignmentKind::Team, Some(team))).await?;
			let for_key = rule(&pool, admin, GuardMode::Enforce, model).await?;
			for_key.replace_assignments(&pool, &admin, &targets(AssignmentKind::Key, Some(key))).await?;
			let unassigned = rule(&pool, admin, GuardMode::Enforce, model).await?;
			let ids = |rules: Vec<GuardRule>| rules.into_iter().map(|rule| rule.id).collect::<Vec<_>>();

			let web_member = GuardSubject {
				user_id: Some(member),
				..GuardSubject::default()
			};
			let found = ids(GuardRule::active_for(&pool, &web_member, GuardSource::WebChat, GuardStage::Input).await?);
			assert!(found.contains(&everyone.id) && found.contains(&for_team.id));
			assert!(!found.contains(&for_key.id) && !found.contains(&unassigned.id));

			let gateway = GuardSubject {
				user_id: Some(outsider),
				team_id: None,
				api_key_id: Some(key),
			};
			let found = ids(GuardRule::active_for(&pool, &gateway, GuardSource::Gateway, GuardStage::Input).await?);
			assert!(found.contains(&everyone.id) && found.contains(&for_key.id));
			assert!(!found.contains(&for_team.id));

			let web_only = GuardRuleInput {
				applies_to: vec![GuardSource::WebChat],
				..input(model, GuardMode::Enforce, block())
			};
			let web_rule = everyone.update(&pool, &admin, &web_only).await?;
			assert_eq!(web_rule.version, everyone.version + 1);
			let found = ids(GuardRule::active_for(&pool, &gateway, GuardSource::Gateway, GuardStage::Input).await?);
			assert!(!found.contains(&everyone.id));

			let audited: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE target_type = 'guard_rule' AND target_id = $1")
				.bind(everyone.id)
				.fetch_one(&pool)
				.await?;
			assert_eq!(audited, 3);
			Ok(())
		}

		struct Passing;

		#[async_trait::async_trait]
		impl omniference::middleware::RequestHandler for Passing {
			async fn handle(
				&self,
				_request: omniference::types::ChatRequestIR,
				_cancel: tokio_util::sync::CancellationToken,
			) -> anyhow::Result<omniference::middleware::ChatStream> {
				Ok(Box::new(futures_util::stream::empty()))
			}
		}

		fn job_state(db: PgPool) -> std::sync::Arc<JobState> {
			std::sync::Arc::new(JobState {
				db,
				gateway_limiter: GatewayLimiter::spawn(),
				budget_ledger: BudgetLedger::spawn(),
				login_limiter: crate::utils::login_limit::LoginRateLimiter::spawn(),
				mcp_pool: crate::utils::tools::McpConnectionPool::new(),
				client_tool_pending: crate::types::state::ClientToolPending::new(),
				rag_ingest_notify: std::sync::Arc::new(tokio::sync::Notify::new()),
			})
		}

		async fn send(pool: &PgPool, user: Uuid, request_type: &str, prompt: &str) -> anyhow::Result<omniference::middleware::ChatStream> {
			use omniference::middleware::Middleware;
			let request = omniference::types::ChatRequestIR {
				messages: vec![text(Role::User, prompt)],
				metadata: [("oxide_user_id", user.to_string()), ("oxide_request_type", request_type.to_string())]
					.into_iter()
					.map(|(key, value)| (key.to_string(), value))
					.collect(),
				..Default::default()
			};
			GuardMiddleware::new(job_state(pool.clone()))
				.handle(request, tokio_util::sync::CancellationToken::new(), &Passing)
				.await
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn a_failing_block_rule_blocks_and_monitor_rules_only_record(pool: PgPool) -> TestResult {
			Config::init(&pool).await?;
			crate::i18n::I18n::init(&pool).await;
			let admin = create_user(&pool).await?;
			let user = create_user(&pool).await?;
			// The model does not exist, so every check fails and the rule's on_error decides.
			let missing_model = Uuid::new_v4();

			let monitor = rule(&pool, admin, GuardMode::Monitor, missing_model).await?;
			monitor.replace_assignments(&pool, &admin, &targets(AssignmentKind::Everyone, None)).await?;
			assert!(send(&pool, user, "chat", "my password is hunter2").await.is_ok());

			let enforced = rule(&pool, admin, GuardMode::Enforce, missing_model).await?;
			enforced.replace_assignments(&pool, &admin, &targets(AssignmentKind::Everyone, None)).await?;
			let error = send(&pool, user, "chat", "my password is hunter2").await.err().ok_or("expected a block")?;
			use omniference::skins::SkinErrorHandler;
			let response = omniference::skins::OpenAIErrorHandler.handle_inference_error(&omniference::adapter::InferenceError::from_handler_error(error));
			assert_eq!(response.status(), axum::http::StatusCode::FORBIDDEN);
			let body: serde_json::Value = serde_json::from_slice(&axum::body::to_bytes(response.into_body(), 10_000).await?)?;
			assert_eq!(body["error"]["code"], "guard_blocked");

			assert!(send(&pool, user, "title", "my password is hunter2").await.is_ok());

			let events: Vec<(String, String, Option<String>)> = sqlx::query_as("SELECT mode, action, error FROM guard_events WHERE user_id = $1 ORDER BY created_at")
				.bind(user)
				.fetch_all(&pool)
				.await?;
			assert_eq!(events.len(), 3);
			assert!(events.iter().all(|(_, action, error)| action == "block" && error.is_some()));
			let stored: String = sqlx::query_scalar("SELECT COALESCE(string_agg(row_to_json(e)::text, ''), '') FROM guard_events e")
				.fetch_one(&pool)
				.await?;
			assert!(!stored.contains("hunter2"));
			Ok(())
		}
	}
}
