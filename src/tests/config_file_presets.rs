#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, config_variable, create_user, start_with_file as start};
	use crate::types::config_file::{load, refresh_presets, refresh_references};
	use crate::types::{
		AdminPresetQuery, AdminUpdatePresetRequest, McpServer, Preset, PresetActor, PresetError, PresetResponse, PresetScope, ReplaceAssignmentsRequest,
		SavePresetRequest, Team,
	};
	use serde_json::{Value, json};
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

	async fn insert_tool(pool: &PgPool, name: &str, kind: &str, config: Value) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar("INSERT INTO tools (name, display_name, source_kind, source_config, input_schema) VALUES ($1, $1, $2::tool_source_kind, $3, '{}') RETURNING id")
			.bind(name)
			.bind(kind)
			.bind(config)
			.fetch_one(pool)
			.await
	}

	/// An installation admin, who can see and change every preset that is not personal.
	async fn admin(pool: &PgPool) -> TestResult<PresetActor> {
		let user = create_user(pool).await?;
		Team::ensure_default_membership(pool, &user).await?;
		let actor = PresetActor::load(pool, &user, true, true).await?;
		Ok(PresetActor { view_users: true, ..actor })
	}

	async fn find(pool: &PgPool, actor: &PresetActor, slug: &str) -> TestResult<PresetResponse> {
		let presets = Preset::admin_list(pool, &AdminPresetQuery::default()).await?;
		let id = presets.iter().find(|preset| preset.slug == slug).ok_or("no such preset")?.id;
		let preset = Preset::find_for_actor(pool, actor, &id).await?.ok_or("not visible")?;
		Ok(Preset::responses_for_user(pool, actor, vec![preset]).await?.remove(0))
	}

	fn request(slug: &str, model: &Uuid, scope: PresetScope) -> SavePresetRequest {
		SavePresetRequest {
			slug: slug.to_owned(),
			name: "By hand".to_owned(),
			base_model_id: *model,
			scope: Some(scope),
			is_enabled: true,
			..SavePresetRequest::default()
		}
	}

	fn sorted(mut ids: Vec<Uuid>) -> Vec<Uuid> {
		ids.sort_unstable();
		ids
	}

	#[sqlx::test]
	async fn a_preset_gets_its_model_and_tools_once_they_exist(pool: PgPool) -> TestResult {
		let file = format!(
			"{PROVIDER}tools: {{ subagents: {{}}, http: {{ weather: {{ url: 'https://a.example', description: x, functions: [{{}}] }} }} }}\nmcp_servers: {{ docs: {{ url: 'https://docs.example/mcp' }}, wiki: {{ url: 'https://wiki.example/mcp' }} }}\npresets:\n  helper:\n    name: Helper\n    description: ' Helps '\n    model: main/a\n    system_prompt: Be kind.\n    prompt_visible: false\n    parameters: {{ temperature: 0.3, stop: [END], reasoning_effort: low }}\n    tools: [subagents, weather, By_Hand, docs/lookup, wiki/*]\n    tools_locked: true\n    starters: [Hello]\n    subagent: true\n"
		);
		start(&pool, &file).await?;
		let admin = admin(&pool).await?;
		let preset = find(&pool, &admin, "helper").await?;
		assert_eq!((preset.name.as_str(), preset.description.as_deref(), preset.scope), ("Helper", Some("Helps"), PresetScope::Installation));
		assert_eq!((preset.sampling.temperature, &preset.sampling.stop, &preset.reasoning.effort), (Some(0.3), &Some(vec!["END".to_owned()]), &Some("low".to_owned())));
		assert!(preset.is_enabled && preset.tools_locked && preset.subagent && !preset.prompt_visible && preset.starters == ["Hello"]);
		assert_eq!((preset.base_model_id, preset.tool_ids.len()), (None, 2));
		assert!(preset.managed_by_config_file && !preset.can_edit && !preset.can_manage);
		assert_eq!(preset.system_prompt.as_deref(), Some("Be kind."), "administrators still see hidden instructions");

		let model = insert_model(&pool, "a").await?;
		refresh_references(&pool).await?;
		assert_eq!(find(&pool, &admin, "helper").await?.base_model_id, Some(model));
		let by_hand = insert_tool(&pool, "by_hand", "HTTP", json!({})).await?;
		let mut expected = preset.tool_ids.clone();
		for (server, tools) in [("docs", vec!["lookup", "other"]), ("wiki", vec!["read", "write"])] {
			let servers = McpServer::list_system(&pool).await?;
			let server = servers.iter().find(|stored| stored.name == server).ok_or("no server")?.id;
			for tool in tools {
				let id = insert_tool(&pool, &format!("mcp_{tool}"), "MCP", json!({"mcp_server_id": server, "tool_name": tool})).await?;
				expected.extend((tool != "other").then_some(id));
			}
		}
		expected.push(by_hand);
		refresh_presets(&pool).await?;
		let complete = find(&pool, &admin, "helper").await?;
		assert_eq!(complete.tool_ids, sorted(expected));

		let rows = audit_rows(&pool).await?;
		start(&pool, &file).await?;
		refresh_presets(&pool).await?;
		refresh_references(&pool).await?;
		assert_eq!((audit_rows(&pool).await?, find(&pool, &admin, "helper").await?.updated_at), (rows, complete.updated_at), "nothing is written twice");
		start(&pool, &file.replace("model: main/a", "model: main/missing")).await?;
		assert_eq!(find(&pool, &admin, "helper").await?.base_model_id, Some(model), "the old model stays until the new one exists");
		Ok(())
	}

	#[sqlx::test]
	async fn levels_and_arenas_follow_their_models(pool: PgPool) -> TestResult {
		let levels = "    levels: [{ key: low, model: main/a }, { key: high, label: Best, hint: Hard problems, model: main/b, reasoning_effort: high }]\n    default_level: high\n";
		let file = format!("{PROVIDER}presets:\n  smart:\n{levels}arenas:\n  duel: {{ models: [main/a, main/b], show_reasoning: true }}\n");
		start(&pool, PROVIDER).await?;
		let admin = admin(&pool).await?;
		let (a, b) = (insert_model(&pool, "a").await?, insert_model(&pool, "b").await?);
		start(&pool, &file).await?;
		let preset = find(&pool, &admin, "smart").await?;
		assert_eq!(preset.levels.iter().map(|level| (level.key.as_str(), level.model_id)).collect::<Vec<_>>(), [("low", a), ("high", b)]);
		assert_eq!((preset.default_level.as_deref(), preset.base_model_id, preset.unavailable.is_none()), (Some("high"), Some(b), true));
		assert_eq!((preset.levels[1].label.as_deref(), preset.levels[1].reasoning.effort.as_deref()), (Some("Best"), Some("high")));
		let arena = find(&pool, &admin, "duel").await?;
		assert_eq!(arena.levels.iter().map(|level| (level.key.as_str(), level.model_id)).collect::<Vec<_>>(), [("m1", a), ("m2", b)]);
		assert!(arena.arena.show_reasoning && arena.arena.stream_responses && arena.managed_by_config_file);

		start(&pool, &file.replace("[main/a, main/b]", "[main/b, main/a, main/c]").replace("default_level: high", "default_level: low")).await?;
		let arena = find(&pool, &admin, "duel").await?;
		assert_eq!(arena.levels.iter().map(|level| level.model_id).collect::<Vec<_>>(), [b, a, Uuid::nil()]);
		assert!(arena.unavailable.is_some(), "an arena needs all its models");
		assert_eq!(find(&pool, &admin, "smart").await?.base_model_id, Some(a));
		let c = insert_model(&pool, "c").await?;
		refresh_references(&pool).await?;
		let arena = find(&pool, &admin, "duel").await?;
		assert!(arena.levels[2].model_id == c && arena.unavailable.is_none());
		Ok(())
	}

	#[sqlx::test]
	async fn teams_can_use_it_together(pool: PgPool) -> TestResult {
		let file = |teams: &str| format!("{PROVIDER}teams: {{ dev: {{ name: Development }}, ops: {{}} }}\npresets:\n  helper: {{ model: main/a{teams} }}\n");
		sqlx::query("INSERT INTO teams (name) VALUES ('Sales')").execute(&pool).await?;
		start(&pool, &file(", teams: [dev, sales, ops, nobody, dev]")).await?;
		let admin = admin(&pool).await?;
		let preset = find(&pool, &admin, "helper").await?;
		assert_eq!((preset.scope, preset.team.map(|team| team.name)), (PresetScope::Team, Some("Development".to_owned())));
		let stored = Preset::find_for_actor(&pool, &admin, &preset.id).await?.ok_or("not visible")?;
		let assignments = stored.assignments(&pool, &admin).await?;
		assert!(assignments.kinds.is_empty(), "nobody can share it");
		let mut targets: Vec<(&str, bool)> = assignments.targets.iter().map(|target| (target.label.as_str(), target.owner)).collect();
		targets.sort_unstable();
		assert_eq!(targets, [("Development", true), ("Sales", false), ("ops", false)]);

		let rows = audit_rows(&pool).await?;
		start(&pool, &file(", teams: [dev, ops, sales]")).await?;
		assert_eq!(audit_rows(&pool).await?, rows, "the order of the other teams does not matter");
		start(&pool, &file("")).await?;
		let everyone = find(&pool, &admin, "helper").await?;
		assert_eq!((everyone.id, everyone.scope), (preset.id, PresetScope::Installation));
		let shares: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM model_preset_shares").fetch_one(&pool).await?;
		assert_eq!(shares, 0);

		start(&pool, &file(", slug: other, teams: [nobody]")).await?;
		assert!(find(&pool, &admin, "other").await.is_err(), "without a team there is nobody to give it to");
		let left = find(&pool, &admin, "helper").await?;
		assert!(!left.managed_by_config_file && !left.is_enabled, "those who could use it may not be meant any more");
		start(&pool, &file(", teams: [dev]")).await?;
		let back = find(&pool, &admin, "helper").await?;
		assert!(back.id == preset.id && back.is_enabled && back.scope == PresetScope::Team);
		Ok(())
	}

	#[sqlx::test]
	async fn it_takes_over_its_namesake_and_disables_what_left_the_file(pool: PgPool) -> TestResult {
		start(&pool, PROVIDER).await?;
		let admin = admin(&pool).await?;
		let model = insert_model(&pool, "a").await?;
		insert_model(&pool, "b").await?;
		let own = Preset::create(&pool, &admin, request("helper", &model, PresetScope::Installation)).await?;
		let viewer = create_user(&pool).await?;
		let share: ReplaceAssignmentsRequest = serde_json::from_value(json!({"targets": [{"kind": "user", "id": viewer, "role": "editor"}]}))?;
		Preset::replace_assignments(&pool, &admin, &own.id, &share).await?;
		Preset::create(&pool, &admin, request("mine", &model, PresetScope::Personal)).await?;

		let file = |entries: &str| format!("{PROVIDER}{entries}");
		start(&pool, &file("presets: { helper: { model: main/a } }\n")).await?;
		let stored = find(&pool, &admin, "helper").await?;
		assert_eq!((stored.id, stored.name.as_str()), (own.id, "helper"));
		let shares: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM model_preset_shares").fetch_one(&pool).await?;
		assert_eq!(shares, 0, "only the teams of the file can use it");

		for clash in ["presets: { mine: { model: main/a } }\n", "arenas: { helper: { models: [main/a, main/b] } }\n"] {
			let error = start(&pool, &file(clash)).await.err().ok_or("the ID is taken")?.to_string();
			assert!(error.contains("already has the ID"), "{error}");
		}
		assert!(find(&pool, &admin, "helper").await?.managed_by_config_file, "nothing was changed");

		start(&pool, PROVIDER).await?;
		let released = find(&pool, &admin, "helper").await?;
		assert!(!released.is_enabled && released.can_manage && !released.managed_by_config_file);
		let on = AdminUpdatePresetRequest { slug: None, is_enabled: Some(true) };
		Preset::admin_update(&pool, &admin.user_id, &own.id, on).await?;
		start(&pool, PROVIDER).await?;
		assert!(find(&pool, &admin, "helper").await?.is_enabled, "a released preset is not disabled again");
		Ok(())
	}

	#[sqlx::test]
	async fn ids_can_move_between_entries(pool: PgPool) -> TestResult {
		let file = |preset: &str, arena: &str| format!("{PROVIDER}presets: {{ one: {{ slug: {preset}, model: main/a }} }}\narenas: {{ two: {{ slug: {arena}, models: [main/a, main/b] }} }}\n");
		start(&pool, &file("team/x", "team/y")).await?;
		let admin = admin(&pool).await?;
		let one = find(&pool, &admin, "team/x").await?.id;
		let two = find(&pool, &admin, "team/y").await?.id;
		start(&pool, &file("team/y", "team/x")).await?;
		assert_eq!(find(&pool, &admin, "team/y").await?.id, one);
		assert_eq!(find(&pool, &admin, "team/x").await?.id, two);
		Ok(())
	}

	#[sqlx::test]
	async fn it_is_locked(pool: PgPool) -> TestResult {
		start(&pool, PROVIDER).await?;
		let model = insert_model(&pool, "a").await?;
		start(&pool, &format!("{PROVIDER}presets: {{ helper: {{ model: main/a }} }}\n")).await?;
		let admin = admin(&pool).await?;
		let id = find(&pool, &admin, "helper").await?.id;
		let refused = |error: Option<PresetError>| matches!(error, Some(PresetError::ManagedByConfigFile));
		assert!(refused(Preset::update(&pool, &admin, &id, request("helper", &model, PresetScope::Installation)).await.err()));
		assert!(refused(Preset::delete(&pool, &admin, &id).await.err()));
		assert!(refused(Preset::replace_assignments(&pool, &admin, &id, &ReplaceAssignmentsRequest { targets: Vec::new() }).await.err()));
		for (slug, is_enabled) in [(Some("other".to_owned()), None), (None, Some(false))] {
			assert!(refused(Preset::admin_update(&pool, &admin.user_id, &id, AdminUpdatePresetRequest { slug, is_enabled }).await.err()));
		}
		let user = create_user(&pool).await?;
		let user = PresetActor::load(&pool, &user, true, false).await?;
		let seen = find(&pool, &user, "helper").await?;
		assert!(!seen.managed_by_config_file && !seen.can_edit, "who could not change it anyway is not told");

		load(&pool, None, &config_variable).await?;
		assert!(find(&pool, &admin, "helper").await?.is_enabled, "without a file nothing is disabled");
		Preset::delete(&pool, &admin, &id).await?;
		Ok(())
	}
}
