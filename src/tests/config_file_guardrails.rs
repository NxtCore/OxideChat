#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, config_variable, create_user, paged, start_with_file as start};
	use crate::types::config_file::{load, refresh_references};
	use crate::types::flow::{FlowNode, FlowOutcome};
	use crate::types::notices::{AdminNotice, ManualNoticeInput, Notice, NoticeLevel, NoticeQuery, NoticeState};
	use crate::types::{
		AppError, AssignmentKind, AssignmentRef, GuardAction, GuardError, GuardMode, GuardOnError, GuardRule, GuardRuleInput, GuardRuleListItem, GuardSource,
		ReplaceAssignmentsRequest,
	};
	use crate::utils::response::ErrorCode;
	use sqlx::PgPool;
	use uuid::Uuid;

	const PROVIDER: &str = "providers:\n  main: { name: Main, kind: OPENAI_COMPAT, base_url: 'https://llm.example.com/v1' }\n";

	async fn audit_rows(pool: &PgPool) -> Result<i64, sqlx::Error> {
		sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'config_updated'").fetch_one(pool).await
	}

	async fn insert_model(pool: &PgPool, model: &str) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar(
			r#"INSERT INTO models (provider_id, model_id, display_name, capabilities, input_modalities, output_modalities, is_enabled)
			SELECT id, $1, $1, '[]', '["text"]', '["text"]', true FROM providers RETURNING id"#,
		)
		.bind(model)
		.fetch_one(pool)
		.await
	}

	async fn insert_preset(pool: &PgPool, slug: &str, scope: &str, owner: Option<Uuid>, mode: &str) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar("INSERT INTO model_presets (scope, owner_id, slug, name, mode) VALUES ($1, $2, $3, $3, $4) RETURNING id")
			.bind(scope)
			.bind(owner)
			.bind(slug)
			.bind(mode)
			.fetch_one(pool)
			.await
	}

	async fn guardrail(pool: &PgPool, name: &str) -> TestResult<GuardRuleListItem> {
		let rules = GuardRule::list_with_stats(pool).await?;
		Ok(rules.into_iter().find(|item| item.rule.name == name).ok_or("no such rule")?)
	}

	async fn notice(pool: &PgPool, title: &str) -> TestResult<AdminNotice> {
		let notices = Notice::list_admin(pool, &NoticeQuery::default(), &paged(1, 50)).await?;
		Ok(notices.items.into_iter().find(|item| item.notice.title == title).ok_or("no such notice")?)
	}

	fn labels(item: &GuardRuleListItem) -> Vec<(AssignmentKind, &str)> {
		let mut labels: Vec<(AssignmentKind, &str)> = item.targets.iter().map(|target| (target.kind, target.label.as_str())).collect();
		labels.sort_unstable_by_key(|(kind, label)| (kind.as_str(), *label));
		labels
	}

	fn only(kind: AssignmentKind, id: Option<Uuid>) -> ReplaceAssignmentsRequest {
		ReplaceAssignmentsRequest {
			targets: vec![AssignmentRef { kind, id, role: None }],
		}
	}

	fn input_of(rule: &GuardRule) -> GuardRuleInput {
		GuardRuleInput {
			name: rule.name.clone(),
			description: rule.description.clone(),
			enabled: rule.enabled,
			mode: rule.mode,
			priority: rule.priority,
			flow: rule.flow.0.clone(),
			applies_to: rule.applies_to.clone(),
			version: None,
		}
	}

	fn manual_notice(title: &str) -> ManualNoticeInput {
		ManualNoticeInput {
			title: title.to_owned(),
			level: NoticeLevel::Info,
			body: None,
			link: None,
			dismissible: true,
			starts_at: None,
			ends_at: None,
			assignments: only(AssignmentKind::Everyone, None),
		}
	}

	mod guardrails {
		use super::*;

		#[sqlx::test]
		async fn it_gets_its_models_and_targets_once_they_exist(pool: PgPool) -> TestResult {
			let file = format!(
				"{PROVIDER}teams: {{ dev: {{ name: Development }} }}\npresets: {{ helper: {{ slug: help/me, model: main/a }} }}\nguardrails:\n  keys:\n    name: No keys\n    description: ' Keeps keys inside '\n    mode: enforce\n    priority: 5\n    sources: [gateway, web_chat]\n    check: {{ model: main/judge, policy: ' Keys ', matches: [sk-1], ignores: [a key idea], categories: [api], threshold: 0.4, timeout_ms: 500, context_messages: 0 }}\n    on_match: {{ action: reroute, model: main/safe }}\n    on_error: {{ action: reroute, model: main/safe }}\n    applies_to: {{ teams: [dev, later], models: [main/a], presets: [helper, by-hand, mine, blind] }}\n"
			);
			let user = create_user(&pool).await?;
			insert_preset(&pool, "mine", "personal", Some(user), "standard").await?;
			insert_preset(&pool, "blind", "installation", None, "arena").await?;
			start(&pool, &file).await?;
			let stored = guardrail(&pool, "No keys").await?;
			assert!(stored.managed_by_config_file);
			assert_eq!((stored.rule.description.as_deref(), stored.rule.enabled, stored.rule.mode, stored.rule.priority), (Some("Keeps keys inside"), true, GuardMode::Enforce, 5));
			assert_eq!(stored.rule.applies_to, [GuardSource::WebChat, GuardSource::Gateway]);
			assert_eq!(labels(&stored), [(AssignmentKind::Preset, "helper"), (AssignmentKind::Team, "Development")]);
			let check = stored.rule.check()?;
			assert_eq!((check.model_id, check.policy.description.as_str(), check.threshold, check.timeout_ms, check.context_messages), (Uuid::nil(), "Keys", 0.4, 500, 0));
			assert_eq!(check.action, GuardAction::Reroute { model_id: Uuid::nil() });

			let judge = insert_model(&pool, "judge").await?;
			let safe = insert_model(&pool, "safe").await?;
			insert_model(&pool, "a").await?;
			insert_preset(&pool, "by-hand", "installation", None, "standard").await?;
			sqlx::query("INSERT INTO teams (name) VALUES ('Later')").execute(&pool).await?;
			refresh_references(&pool).await?;
			let complete = guardrail(&pool, "No keys").await?;
			let check = complete.rule.check()?;
			assert_eq!((check.model_id, check.action, check.on_error), (judge, GuardAction::Reroute { model_id: safe }, GuardOnError::Reroute(safe)));
			assert_eq!(
				labels(&complete),
				[
					(AssignmentKind::Model, "a"),
					(AssignmentKind::Preset, "by-hand"),
					(AssignmentKind::Preset, "helper"),
					(AssignmentKind::Team, "Development"),
					(AssignmentKind::Team, "Later"),
				],
				"neither the personal preset nor the arena"
			);

			let rows = audit_rows(&pool).await?;
			start(&pool, &file).await?;
			refresh_references(&pool).await?;
			assert_eq!((audit_rows(&pool).await?, guardrail(&pool, "No keys").await?.rule.version), (rows, complete.rule.version), "nothing is written twice");

			start(&pool, &file.replace("main/judge", "main/missing")).await?;
			assert_eq!(guardrail(&pool, "No keys").await?.rule.check()?.model_id, judge, "the old model stays until the new one exists");
			Ok(())
		}

		#[sqlx::test]
		async fn it_blocks_and_applies_to_everyone_by_default(pool: PgPool) -> TestResult {
			let file = |fields: &str| format!("{PROVIDER}guardrails:\n  keys:\n    check: {{ model: main/judge, policy: Keys }}\n{fields}");
			start(&pool, &file("")).await?;
			let stored = guardrail(&pool, "keys").await?;
			let check = stored.rule.check()?;
			assert_eq!((stored.rule.mode, stored.rule.enabled, check.threshold, check.timeout_ms, check.context_messages), (GuardMode::Monitor, true, 0.6, 3000, 3));
			assert_eq!((check.action, check.show_reason, check.on_error), (GuardAction::Block { message: None }, true, GuardOnError::Block(None)));
			assert_eq!(labels(&stored), [(AssignmentKind::Everyone, "")]);

			start(&pool, &file("    on_match: { message: Stop., show_reason: false }\n    on_error: { message: Later. }\n    applies_to: { teams: [nobody] }\n")).await?;
			let changed = guardrail(&pool, "keys").await?;
			let check = changed.rule.check()?;
			assert_eq!((check.action, check.show_reason), (GuardAction::Block { message: Some("Stop.".to_owned()) }, false));
			assert_eq!(check.on_error, GuardOnError::Block(Some("Later.".to_owned())));
			assert!(changed.targets.is_empty(), "a team nobody knows is not everyone");
			start(&pool, &file("    on_match: { action: log }\n    on_error: { action: allow }\n")).await?;
			let check = guardrail(&pool, "keys").await?;
			let check = check.rule.check()?;
			assert_eq!((check.action, check.on_error), (GuardAction::LogOnly, GuardOnError::Allow));
			Ok(())
		}

		#[sqlx::test]
		async fn it_takes_over_its_namesake_and_disables_what_left_the_file(pool: PgPool) -> TestResult {
			let file = format!("{PROVIDER}guardrails: {{ keys: {{ name: No keys, check: {{ model: main/judge, policy: Keys }}, applies_to: {{ models: [main/judge] }} }} }}\n");
			start(&pool, &format!("{PROVIDER}guardrails: {{ other: {{ name: no KEYS, check: {{ model: main/judge, policy: x }} }} }}\n")).await?;
			insert_model(&pool, "judge").await?;
			load(&pool, None, &config_variable).await?;
			let own = guardrail(&pool, "no KEYS").await?.rule;
			assert!(own.enabled, "without a file nothing is disabled");
			let admin = create_user(&pool).await?;
			own.replace_assignments(&pool, &admin, &only(AssignmentKind::User, Some(admin))).await?;

			start(&pool, &file).await?;
			let taken = guardrail(&pool, "No keys").await?;
			assert_eq!((taken.rule.id, labels(&taken)), (own.id, vec![(AssignmentKind::Model, "judge")]));

			start(&pool, PROVIDER).await?;
			let released = guardrail(&pool, "No keys").await?;
			assert!(!released.rule.enabled && !released.managed_by_config_file);
			let on = GuardRuleInput { enabled: true, ..input_of(&released.rule) };
			GuardRule::update(&pool, &own.id, &admin, &on).await?;
			start(&pool, PROVIDER).await?;
			assert!(guardrail(&pool, "No keys").await?.rule.enabled, "a released rule is not disabled again");
			Ok(())
		}

		#[sqlx::test]
		async fn it_is_locked(pool: PgPool) -> TestResult {
			start(&pool, &format!("{PROVIDER}guardrails: {{ keys: {{ check: {{ model: main/judge, policy: Keys }} }} }}\n")).await?;
			let admin = create_user(&pool).await?;
			let rule = guardrail(&pool, "keys").await?.rule;
			let off = GuardRuleInput { enabled: false, ..input_of(&rule) };
			let refused = |error: Option<GuardError>| matches!(error, Some(GuardError::ManagedByConfigFile));
			assert!(refused(GuardRule::update(&pool, &rule.id, &admin, &off).await.err()));
			assert!(refused(rule.replace_assignments(&pool, &admin, &only(AssignmentKind::User, Some(admin))).await.err()));
			assert!(refused(rule.delete(&pool, &admin).await.err()));
			let stored = guardrail(&pool, "keys").await?;
			assert!(stored.rule.enabled && labels(&stored) == [(AssignmentKind::Everyone, "")]);
			assert!(stored.rule.clone().into_response(&pool).await?.managed_by_config_file);
			assert!(matches!(AppError::from(GuardError::ManagedByConfigFile).code(), ErrorCode::ManagedByConfigFile));
			load(&pool, None, &config_variable).await?;
			rule.delete(&pool, &admin).await?;
			Ok(())
		}

		#[sqlx::test]
		async fn a_rule_with_other_steps_gets_those_of_the_file(pool: PgPool) -> TestResult {
			let file = format!("{PROVIDER}guardrails: {{ keys: {{ check: {{ model: main/judge, policy: Keys }}, on_match: {{ action: reroute, model: main/safe }} }} }}\n");
			start(&pool, &file).await?;
			let judge = insert_model(&pool, "judge").await?;
			let safe = insert_model(&pool, "safe").await?;
			load(&pool, None, &config_variable).await?;
			sqlx::query(r#"UPDATE guard_rules SET flow = replace(flow::text, '"match"', '"match_2"')::jsonb"#).execute(&pool).await?;
			start(&pool, &file).await?;
			let rule = guardrail(&pool, "keys").await?.rule;
			let check = rule.check()?;
			assert_eq!((check.model_id, check.action), (judge, GuardAction::Reroute { model_id: safe }));
			assert_eq!(rule.flow.next("check", FlowOutcome::Match).map(FlowNode::id), Some("match"));
			Ok(())
		}
	}

	mod notices {
		use super::*;

		#[sqlx::test]
		async fn it_is_shown_to_those_it_names(pool: PgPool) -> TestResult {
			let file = "teams: { dev: { name: Development } }\narenas: { duel: { models: [main/a, main/b] } }\nnotices:\n  move:\n    title: ' We move '\n    body: '**Soon**'\n    link: https://status.example.com\n    level: warning\n    dismissible: false\n    starts_at: 2020-01-31T09:00:00.1234567+01:00\n    ends_at: '2999-01-31T08:00:00Z'\n    applies_to: { teams: [dev, later], providers: [main], models: [main/a], presets: [duel] }\n";
			let file = format!("{PROVIDER}{file}");
			start(&pool, &file).await?;
			let stored = notice(&pool, "We move").await?;
			assert!(stored.managed_by_config_file && !stored.everyone && stored.model_scoped);
			assert_eq!((stored.state, stored.notice.level, stored.notice.dismissible), (NoticeState::Active, NoticeLevel::Warning, false));
			assert_eq!((stored.notice.body.as_deref(), stored.notice.link.as_deref()), (Some("**Soon**"), Some("https://status.example.com")));
			assert_eq!(stored.notice.starts_at.map(|time| time.to_rfc3339()), Some("2020-01-31T08:00:00.123456+00:00".to_owned()));
			assert_eq!((stored.notice.model_ids.len(), stored.notice.preset_ids.len(), stored.notice.provider_ids.len()), (0, 1, 1));

			let model = insert_model(&pool, "a").await?;
			sqlx::query("INSERT INTO teams (name) VALUES ('Later')").execute(&pool).await?;
			refresh_references(&pool).await?;
			let complete = notice(&pool, "We move").await?;
			assert_eq!((complete.notice.model_ids, complete.notice.updated_at), (vec![model], stored.notice.updated_at), "who hid it does not see it again");
			assert_eq!(Notice::assignments(&pool, &stored.notice.id).await?.targets.len(), 5);

			let rows = audit_rows(&pool).await?;
			start(&pool, &file).await?;
			refresh_references(&pool).await?;
			assert_eq!((audit_rows(&pool).await?, notice(&pool, "We move").await?.notice.updated_at), (rows, stored.notice.updated_at), "nothing is written twice");

			start(&pool, "notices: { move: { title: We move, level: critical, applies_to: { teams: [nobody] } } }\n").await?;
			let changed = notice(&pool, "We move").await?;
			assert!(!changed.everyone && !changed.model_scoped && changed.notice.ends_at.is_none() && changed.notice.starts_at.is_none());
			assert!(Notice::assignments(&pool, &stored.notice.id).await?.targets.is_empty(), "a team nobody knows is not everyone");
			start(&pool, "notices: { move: { title: We move } }\n").await?;
			assert!(notice(&pool, "We move").await?.everyone);
			Ok(())
		}

		#[sqlx::test]
		async fn it_takes_over_its_namesake_and_ends_what_left_the_file(pool: PgPool) -> TestResult {
			crate::config::Config::init(&pool).await?;
			let admin = create_user(&pool).await?;
			let own = Notice::save(&pool, &admin, None, &manual_notice("Hello")).await?;
			let file = |starts_at: &str| format!("notices: {{ hello: {{ title: hello{starts_at} }}, other: {{ title: Other }} }}\n");
			start(&pool, &file("")).await?;
			assert_eq!(notice(&pool, "hello").await?.notice.id, own);
			start(&pool, &file(", starts_at: 2999-01-01T00:00:00Z")).await?;
			assert_eq!(notice(&pool, "hello").await?.state, NoticeState::Scheduled);

			start(&pool, "notices: { other: { title: Other } }\n").await?;
			let left = notice(&pool, "hello").await?;
			assert!(left.state == NoticeState::Expired && !left.managed_by_config_file);
			assert_eq!(notice(&pool, "Other").await?.state, NoticeState::Active);
			Notice::save(&pool, &admin, Some(own), &manual_notice("Hello")).await?;
			start(&pool, "notices: { other: { title: Other } }\n").await?;
			assert_eq!(notice(&pool, "Hello").await?.state, NoticeState::Active, "a released notice is not ended again");
			Ok(())
		}

		#[sqlx::test]
		async fn it_is_locked(pool: PgPool) -> TestResult {
			start(&pool, "notices: { hello: { title: Hello } }\n").await?;
			let admin = create_user(&pool).await?;
			let id = notice(&pool, "Hello").await?.notice.id;
			let refused = |error: Option<AppError>| matches!(error, Some(AppError::Code(ErrorCode::ManagedByConfigFile)));
			assert!(refused(Notice::save(&pool, &admin, Some(id), &manual_notice("Bye")).await.err()));
			assert!(refused(Notice::replace_assignments(&pool, &admin, &id, &only(AssignmentKind::User, Some(admin))).await.err()));
			assert!(refused(Notice::delete(&pool, &admin, &id).await.err()));
			assert!(notice(&pool, "Hello").await?.everyone);
			load(&pool, None, &config_variable).await?;
			Notice::delete(&pool, &admin, &id).await?;
			Ok(())
		}
	}

	#[sqlx::test]
	async fn the_file_sets_how_long_events_are_kept(pool: PgPool) -> TestResult {
		use crate::config::Config;
		use crate::types::GuardSettings;
		start(&pool, "settings: { guardrails: { event_retention_days: 30 } }\n").await?;
		Config::init(&pool).await?;
		let days: String = sqlx::query_scalar("SELECT value FROM app_config WHERE key = 'guard_event_retention_days'").fetch_one(&pool).await?;
		assert_eq!(days, "30");
		let refused = Config::get().set_guard(&pool, GuardSettings { retention_days: 60 }).await;
		assert!(matches!(refused, Err(AppError::Code(ErrorCode::ManagedByConfigFile))));
		load(&pool, None, &config_variable).await?;
		Config::get().set_guard(&pool, GuardSettings { retention_days: 60 }).await?;
		Ok(())
	}
}
