#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, create_user, start_with, start_with_file};
	use crate::types::config_file::{
		CheckConfigFileRequest, ConfigFileEntries, ConfigFileExport, ConfigFileExportQuery, ConfigFileState, ConfigFileStatus, LeftOut, LeftOutReason, UnknownName, load, refresh_references,
	};
	use sqlx::PgPool;
	use std::collections::HashSet;

	/// A file with every setting the export can write, as it writes them.
	const EVERYTHING: &str = include_str!("config_file_export.yaml");
	const E2E_FILE: &str = include_str!("../../e2e/config-file.yaml");
	const SECRET: &str = "sk-never-in-the-file";
	const SCIM_TOKEN: &str = "scim_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

	/// An environment in which every variable is set.
	fn variable(name: &str) -> Option<String> {
		let value = if name.contains("SCIM") { SCIM_TOKEN } else { SECRET };
		Some(value.to_owned())
	}

	async fn start(pool: &PgPool, content: &str) -> TestResult {
		start_with(pool, content, &variable).await
	}

	async fn stop_using_the_file(pool: &PgPool) -> TestResult {
		Ok(load(pool, None, &variable).await.map(|_| ())?)
	}

	async fn export(pool: &PgPool) -> Result<ConfigFileExport, sqlx::Error> {
		ConfigFileExport::create(pool, &ConfigFileExportQuery::default()).await
	}

	/// Adds models to a provider, as a sync does, and lets the file find them.
	async fn sync(pool: &PgPool, provider: &str, models: &[&str]) -> TestResult {
		sqlx::query(
			r#"INSERT INTO models (provider_id, model_id, display_name, capabilities, input_modalities, output_modalities, is_enabled)
			SELECT id, lower(name) || '/' || model, model, '[]', '["text"]', jsonb_build_array(CASE model WHEN 'draw' THEN 'image' ELSE 'text' END), true FROM providers, UNNEST($2::text[]) AS model WHERE name = $1"#,
		)
		.bind(provider)
		.bind(models)
		.execute(pool)
		.await?;
		refresh_references(pool).await?;
		Ok(())
	}

	async fn add_server_tool(pool: &PgPool, server: &str, tool: &str) -> TestResult {
		sqlx::query(
			"INSERT INTO tools (name, display_name, source_kind, source_config, input_schema) \
			 SELECT $2, $2, 'MCP', jsonb_build_object('mcp_server_id', id, 'tool_name', $2::text), '{}' FROM mcp_servers WHERE name = $1",
		)
		.bind(server)
		.bind(tool)
		.execute(pool)
		.await?;
		refresh_references(pool).await?;
		Ok(())
	}

	async fn start_with_everything(pool: &PgPool) -> TestResult {
		start(pool, EVERYTHING).await?;
		sync(pool, "Main", &["chat", "small", "embed"]).await?;
		sync(pool, "openai", &["draw"]).await?;
		add_server_tool(pool, "Documentation", "search").await
	}

	async fn count_entries(pool: &PgPool) -> Result<Vec<i64>, sqlx::Error> {
		sqlx::query_scalar(
			"SELECT COUNT(*) FROM providers UNION ALL SELECT COUNT(*) FROM oauth_providers UNION ALL SELECT COUNT(*) FROM roles UNION ALL SELECT COUNT(*) FROM teams \
			 UNION ALL SELECT COUNT(*) FROM budgets UNION ALL SELECT COUNT(*) FROM gateway_models UNION ALL SELECT COUNT(*) FROM tools UNION ALL SELECT COUNT(*) FROM mcp_servers \
			 UNION ALL SELECT COUNT(*) FROM rag_connections UNION ALL SELECT COUNT(*) FROM knowledge_bases UNION ALL SELECT COUNT(*) FROM model_presets \
			 UNION ALL SELECT COUNT(*) FROM guard_rules UNION ALL SELECT COUNT(*) FROM notices UNION ALL SELECT COUNT(*) FROM i18n_translations",
		)
		.fetch_all(pool)
		.await
	}

	fn left_out(exported: &ConfigFileExport) -> Vec<(LeftOutReason, String)> {
		exported.left_out.iter().map(|LeftOut { reason, names }| (*reason, names.join(", "))).collect()
	}

	mod round_trip {
		use super::*;

		#[sqlx::test]
		async fn a_file_is_exported_as_it_was_written(pool: PgPool) -> TestResult {
			start_with_everything(&pool).await?;
			let exported = export(&pool).await?;
			assert_eq!(exported.content, EVERYTHING);
			assert_eq!(exported.problems, []);
			assert_eq!(exported.left_out, []);
			assert!(exported.variables.iter().all(|name| exported.content.contains(&format!("env: {name} }}"))));
			assert!(!exported.content.contains(SECRET));
			Ok(())
		}

		/// The paths of all keys in a file with an indent of two spaces.
		fn paths(content: &str) -> HashSet<String> {
			let mut parents: Vec<&str> = Vec::new();
			let keys = content.lines().filter_map(|line| Some((line.len() - line.trim_start().len(), line.trim_start().split_once(':')?.0)));
			keys.map(|(indent, key)| {
				parents.truncate(indent / 2);
				parents.push(key);
				parents.join(".")
			})
			.collect()
		}

		#[sqlx::test]
		async fn what_the_file_sets_is_named_as_in_the_file(pool: PgPool) -> TestResult {
			start_with_everything(&pool).await?;
			let paths = paths(EVERYTHING);
			let sections = ConfigFileEntries::by_section(&pool).await?;
			for (section, keys) in sections.iter().filter(|(section, _)| ["settings", "knowledge", "teams"].contains(section)) {
				for path in keys.iter().map(|key| format!("{section}.{key}")) {
					assert!(paths.contains(&path), "{path}");
				}
			}
			let keys: usize = sections.iter().filter(|(section, _)| ["settings", "knowledge"].contains(section)).map(|(_, keys)| keys.len()).sum();
			let stored: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM config_file_entries WHERE kind = 'setting'").fetch_one(&pool).await?;
			assert_eq!(i64::try_from(keys)?, stored);
			Ok(())
		}

		#[sqlx::test]
		async fn an_exported_file_takes_over_what_exists(pool: PgPool) -> TestResult {
			start_with_everything(&pool).await?;
			stop_using_the_file(&pool).await?;
			let before = count_entries(&pool).await?;
			let exported = export(&pool).await?;
			assert_eq!(exported.problems, []);
			start(&pool, &exported.content).await?;
			assert_eq!(export(&pool).await?.content, exported.content);
			assert_eq!(count_entries(&pool).await?, before);
			let only_new = ConfigFileExport::create(&pool, &ConfigFileExportQuery { only_new: true }).await?;
			assert_eq!(only_new.content, "version: 1\n");
			Ok(())
		}

		#[sqlx::test]
		async fn the_file_of_the_browser_tests_survives(pool: PgPool) -> TestResult {
			start(&pool, E2E_FILE).await?;
			sync(&pool, "From the file", &["file-model", "second-model"]).await?;
			stop_using_the_file(&pool).await?;
			let exported = export(&pool).await?;
			assert_eq!(exported.problems, []);
			assert_eq!(left_out(&exported), [(LeftOutReason::ScimToken, "Login from the file".to_owned())]);
			start(&pool, &exported.content).await?;
			assert_eq!(export(&pool).await?.content, exported.content);
			Ok(())
		}

		#[sqlx::test]
		async fn a_new_installation_gives_a_valid_file(pool: PgPool) -> TestResult {
			let exported = export(&pool).await?;
			assert_eq!(exported.problems, []);
			assert_eq!(exported.left_out, []);
			assert_eq!(exported.variables, Vec::<String>::new());
			assert!(!exported.content.contains("roles:"), "{}", exported.content);
			let before = count_entries(&pool).await?;
			start(&pool, &exported.content).await?;
			assert_eq!(export(&pool).await?.content, exported.content);
			assert_eq!(count_entries(&pool).await?, before);
			Ok(())
		}

		#[sqlx::test]
		async fn texts_keep_every_character(pool: PgPool) -> TestResult {
			let texts = [
				"yes", "null", "12", "1.50", "~", "- a list", "key: value", "# comment", "a # b", "@at", "%percent", "'quoted'", "\"double\"", "{a}", "[b]", "a\\b", " spaces ", "tab\there",
				"two\nlines", "end\n", "many\n\n\n", "\nstart", "  indented\nlines", "a\r\nb", "2026-01-01", "0x1F", "é 漢 🦀", "\u{2028}line", "trailing \nspace", "!tag", "&anchor", "*alias", "|", ">", "a:", "first\n  second\n\n  third\n",
			];
			for (index, text) in texts.iter().enumerate() {
				sqlx::query("INSERT INTO teams (name, description) VALUES ($1, $2)")
					.bind(format!("Team {index}"))
					.bind(format!("x{text}x"))
					.execute(&pool)
					.await?;
				sqlx::query("UPDATE i18n_translations SET is_override = true, value = $2 WHERE id = (SELECT id FROM i18n_translations WHERE language = 'en' ORDER BY key_path OFFSET $1 LIMIT 1)")
					.bind(i64::try_from(index)?)
					.bind(text)
					.execute(&pool)
					.await?;
			}
			let stored = "SELECT description FROM teams UNION ALL SELECT value FROM i18n_translations WHERE is_override ORDER BY 1";
			let before: Vec<String> = sqlx::query_scalar(stored).fetch_all(&pool).await?;
			let exported = export(&pool).await?;
			assert_eq!(exported.problems, []);
			start(&pool, &exported.content).await?;
			assert_eq!(sqlx::query_scalar::<_, String>(stored).fetch_all(&pool).await?, before);
			assert_eq!(export(&pool).await?.content, exported.content);
			Ok(())
		}

		#[sqlx::test]
		async fn names_become_unique_keys(pool: PgPool) -> TestResult {
			sqlx::query("INSERT INTO teams (name) VALUES ('Köln & Bonn'), ('koeln bonn'), ('日本'), ('---')").execute(&pool).await?;
			let exported = export(&pool).await?;
			assert_eq!(exported.problems, []);
			for key in ["  koeln-bonn:\n", "  koeln-bonn-2:\n", "  team:\n", "  team-2:\n"] {
				assert!(exported.content.contains(key), "{key} in {}", exported.content);
			}
			Ok(())
		}
	}

	mod left_out {
		use super::*;

		/// Changes what [`start_with_everything`] stored, in ways the file cannot describe.
		const CHANGES: [&str; 15] = [
			"UPDATE app_config SET value = jsonb_build_object('everyone', false, 'team_ids', jsonb_build_array((SELECT id FROM teams LIMIT 1)), 'user_ids', jsonb_build_array((SELECT id FROM users)))::text WHERE key = 'image_access'",
			"INSERT INTO app_config (key, value) VALUES ('instance_icon_id', gen_random_uuid()::text)",
			"INSERT INTO scim_tokens (name, oauth_provider_id, secret_hash, last_four) SELECT 'Token', id, 'hash', 'hash' FROM oauth_providers WHERE slug = 'company-sso'",
			"UPDATE model_presets SET shared_with_everyone = true WHERE slug = 'helper'",
			"INSERT INTO model_preset_shares (preset_id, user_id) SELECT p.id, u.id FROM model_presets p, users u WHERE p.slug = 'duel'",
			"INSERT INTO tools (name, display_name, source_kind, source_config, input_schema, settings_schema) VALUES ('per_user', 'Per user', 'HTTP', '{\"url\": \"https://a.example\", \"method\": \"GET\", \"headers\": {\"X-Key\": \"{{settings.key}}\"}}', '{}', '{}')",
			"INSERT INTO mcp_servers (name, transport, connection_config) VALUES ('Local', 'stdio', '{\"command\": \"sk-never-in-the-file\"}')",
			"INSERT INTO guard_rule_assignments (rule_id, user_id) SELECT r.id, u.id FROM guard_rules r, users u WHERE r.name = 'No secrets'",
			"DELETE FROM guard_rule_assignments WHERE rule_id = (SELECT id FROM guard_rules WHERE name = 'weather')",
			"INSERT INTO notice_assignments (notice_id, user_id) SELECT n.id, u.id FROM notices n, users u",
			"INSERT INTO notices (source, level, title, everyone) VALUES ('manual', 'info', 'For nobody', false)",
			"INSERT INTO notices (source, level, title, ends_at) VALUES ('manual', 'info', 'Long over', NOW() - INTERVAL '1 day')",
			"INSERT INTO knowledge_base_shares (knowledge_base_id, user_id) SELECT kb.id, u.id FROM knowledge_bases kb, users u WHERE kb.name = 'Handbook'",
			"INSERT INTO knowledge_base_model_targets (knowledge_base_id) SELECT id FROM knowledge_bases WHERE name = 'notes'",
			"INSERT INTO rag_connections (name, kind, mode) VALUES ('Empty', 'pgvector', 'managed')",
		];

		#[sqlx::test]
		async fn what_the_file_cannot_describe_is_named_and_never_opened_up(pool: PgPool) -> TestResult {
			start_with_everything(&pool).await?;
			stop_using_the_file(&pool).await?;
			create_user(&pool).await?;
			for change in CHANGES {
				sqlx::query(change).execute(&pool).await?;
			}
			let exported = export(&pool).await?;
			assert_eq!(exported.problems, []);
			let named: Vec<(LeftOutReason, String)> = left_out(&exported).into_iter().filter(|(reason, _)| *reason != LeftOutReason::AppIcon).collect();
			assert_eq!(
				named,
				[
					(LeftOutReason::ImagePageUsers, String::new()),
					(LeftOutReason::ScimToken, "Company".to_owned()),
					(LeftOutReason::PresetShares, "duel, helper".to_owned()),
					(LeftOutReason::ToolSettings, "per_user".to_owned()),
					(LeftOutReason::UnsupportedTool, "Local".to_owned()),
					(LeftOutReason::GuardrailTargets, "No secrets, weather".to_owned()),
					(LeftOutReason::NoticeTargets, "For nobody, Maintenance: tonight".to_owned()),
					(LeftOutReason::KnowledgeShares, "Handbook".to_owned()),
					(LeftOutReason::KnowledgeModels, "notes".to_owned()),
					(LeftOutReason::ConnectionModel, "Empty".to_owned()),
				]
			);
			assert!(exported.left_out.iter().any(|left| left.reason == LeftOutReason::AppIcon && left.names.is_empty()));
			for absent in [SECRET, "allowed_teams", "shared_with", "Long over", "\nguardrails:", "\nnotices:", "\narenas:"] {
				assert!(!exported.content.contains(absent), "{absent} in {}", exported.content);
			}
			let access = "SELECT (SELECT COUNT(*) FROM knowledge_base_shares) + (SELECT COUNT(*) FROM model_preset_shares) + (SELECT COUNT(*) FROM guard_rule_assignments) + (SELECT COUNT(*) FROM notice_assignments) + (SELECT COUNT(*) FROM knowledge_base_model_targets)";
			let before: i64 = sqlx::query_scalar(access).fetch_one(&pool).await?;
			start(&pool, &exported.content).await?;
			assert_eq!(sqlx::query_scalar::<_, i64>(access).fetch_one(&pool).await?, before);
			Ok(())
		}

		#[sqlx::test]
		async fn names_that_are_not_known_yet_are_listed(pool: PgPool) -> TestResult {
			start_with_file(&pool, "settings:\n  default_model: main/gone\npresets:\n  helper: { name: Helper, model: main/gone }\n").await?;
			let exported = export(&pool).await?;
			let names = "main/gone (presets.helper, settings.default_model)";
			assert_eq!(left_out(&exported), [(LeftOutReason::UnknownNames, names.to_owned())]);
			assert_eq!(exported.problems.len(), 1);
			let only_new = ConfigFileExport::create(&pool, &ConfigFileExportQuery { only_new: true }).await?;
			assert_eq!((only_new.left_out.len(), only_new.problems.len()), (0, 0));
			Ok(())
		}

		#[sqlx::test]
		async fn others_name_a_left_out_entry_by_its_own_name(pool: PgPool) -> TestResult {
			let notice = "notices:\n  n: { title: Hello, applies_to: { presets: [my-key] } }\n";
			let tools = "mcp_servers:\n  srv: { name: Search server, url: 'https://mcp.example.com' }\n";
			let presets = "presets:\n  my-key: { slug: short, name: P, model: main/chat }\n  other: { name: O, model: main/chat, tools: [srv/find] }\n";
			start_with_file(&pool, &format!("providers:\n  main: {{ kind: OPENAI, base_url: 'https://api.openai.com/v1', models: [{{ id: chat }}] }}\n{tools}{presets}{notice}")).await?;
			sync(&pool, "main", &["chat"]).await?;
			add_server_tool(&pool, "Search server", "find").await?;
			stop_using_the_file(&pool).await?;
			sqlx::query("UPDATE model_presets SET shared_with_everyone = true WHERE slug = 'short'").execute(&pool).await?;
			sqlx::query("UPDATE mcp_servers SET transport = 'sse'").execute(&pool).await?;
			let exported = export(&pool).await?;
			assert!(exported.content.contains("presets: [short]"), "{}", exported.content);
			assert!(exported.content.contains("tools: [Search server/find]"), "{}", exported.content);
			Ok(())
		}

		#[sqlx::test]
		async fn addresses_with_a_secret_become_variables(pool: PgPool) -> TestResult {
			for (name, url) in [("user", "https://me:sk-never-in-the-file@a.example/v1"), ("query", "https://a.example/v1?token=sk-never-in-the-file"), ("plain", "https://a.example/v1")] {
				sqlx::query("INSERT INTO providers (name, kind, base_url) VALUES ($1, 'OPENAI_COMPAT', $2)").bind(name).bind(url).execute(&pool).await?;
			}
			let exported = export(&pool).await?;
			assert_eq!(exported.variables, ["USER_BASE_URL", "QUERY_BASE_URL"]);
			assert!(!exported.content.contains(SECRET));
			assert!(exported.content.contains("base_url: https://a.example/v1\n"));
			Ok(())
		}
	}

	mod status {
		use super::*;

		const FILE: &str = "version: 1\nsettings: { default_model: main/chat, subagents: { max_per_turn: 3 } }\nproviders:\n  main: { name: Main, kind: OPENAI, base_url: 'https://api.openai.com/v1' }\nteams:\n  dev: { models: [main/chat] }\ngateway: { aliases: { fast: main/chat } }\n";

		#[sqlx::test]
		async fn it_follows_the_file_and_the_models(pool: PgPool) -> TestResult {
			crate::utils::encryption::init_for_test([0x42; 32])?;
			let path = std::env::temp_dir().join(format!("oxidechat-status-{}.yaml", uuid::Uuid::new_v4()));
			std::fs::write(&path, FILE)?;
			let loaded = load(&pool, path.to_str(), &variable).await?.ok_or("not loaded")?;

			let status = ConfigFileStatus::load(&pool, Some(&loaded)).await?;
			let managed: Vec<(&str, String)> = status.managed.iter().map(|managed| (managed.section, managed.keys.join(", "))).collect();
			assert_eq!(
				managed,
				[
					("settings", "default_model, subagents.max_per_turn".to_owned()),
					("providers", "main".to_owned()),
					("teams", "dev".to_owned()),
					("gateway.aliases", "fast".to_owned())
				]
			);
			let unknown = UnknownName {
				name: "main/chat".to_owned(),
				places: ["gateway.aliases.fast", "settings.default_model", "teams.dev"].map(str::to_owned).to_vec(),
			};
			assert_eq!(status.unknown, [unknown]);
			let file = status.file.ok_or("no file")?;
			assert_eq!((file.state, file.problems.len(), file.warnings.len()), (ConfigFileState::Current, 0, 0));

			sync(&pool, "Main", &["chat"]).await?;
			std::fs::write(&path, format!("{FILE}budgets: 5\n"))?;
			let status = ConfigFileStatus::load(&pool, Some(&loaded)).await?;
			assert_eq!(status.unknown, []);
			let file = status.file.ok_or("no file")?;
			assert_eq!((file.state, file.problems.len()), (ConfigFileState::Changed, 1));

			std::fs::remove_file(&path)?;
			let status = ConfigFileStatus::load(&pool, Some(&loaded)).await?;
			assert_eq!(status.file.ok_or("no file")?.state, ConfigFileState::Unreadable);
			assert!(ConfigFileStatus::load(&pool, None).await?.file.is_none());
			Ok(())
		}
	}

	mod check {
		use super::*;

		fn codes(content: String) -> Option<Vec<(&'static str, String)>> {
			let result = CheckConfigFileRequest { content }.check()?;
			Some(result.problems.into_iter().map(|problem| (problem.code, problem.path)).collect())
		}

		fn with_key(key: &str) -> String {
			format!("version: 1\nproviders:\n  p: {{ kind: OPENAI, base_url: 'https://api.openai.com/v1', api_key: {key} }}\n")
		}

		#[test]
		fn nothing_it_refers_to_is_read() {
			assert_eq!(codes(with_key("{ file: /etc/hostname }")), Some(vec![]));
			assert_eq!(codes(with_key("{ file: /does/not/exist }")), Some(vec![]));
			assert_eq!(codes("version: 1\nsettings: { instance: { icon: /etc/hostname } }\n".to_owned()), Some(vec![]));
			let address = "version: 1\nproviders:\n  p: { kind: OPENAI, base_url: { env: PATH } }\n";
			assert_eq!(codes(address.to_owned()), Some(vec![]));
		}

		#[test]
		fn unset_variables_and_mistakes_are_listed() {
			assert_eq!(
				codes(with_key("{ env: OXIDECHAT_TEST_NOT_SET }")),
				Some(vec![("env_not_set", "providers.p.api_key".to_owned())])
			);
			assert_eq!(codes("version: 1\nsetings: {}\n".to_owned()), Some(vec![("unknown_field", "setings".to_owned())]));
		}

		#[test]
		fn a_large_file_is_refused() {
			assert_eq!(codes("#".repeat(1024 * 1024 + 1)), None);
		}
	}
}
