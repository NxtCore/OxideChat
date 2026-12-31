#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, config_variable, create_user, paged, start_with_file as start};
	use crate::types::config_file::{load, refresh_references};
	use crate::types::{
		AdminGatewayModelResponse, GatewayAdminError, GatewayAdminTeamQuery, GatewayAdminTeamResponse, GatewayModel, GatewayModelError, SaveGatewayModelRequest,
	};
	use serde_json::json;
	use sqlx::PgPool;
	use uuid::Uuid;

	const PROVIDER: &str = "providers:\n  main: { name: Main, kind: OPENAI_COMPAT, base_url: 'https://llm.example.com/v1' }\n";

	async fn audit_rows(pool: &PgPool) -> Result<i64, sqlx::Error> {
		sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'config_updated'").fetch_one(pool).await
	}

	async fn insert_model(pool: &PgPool, model: &str) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar("INSERT INTO models (provider_id, model_id, display_name) SELECT id, $1, $1 FROM providers RETURNING id")
			.bind(model)
			.fetch_one(pool)
			.await
	}

	mod models {
		use super::*;

		async fn find(pool: &PgPool, name: &str) -> Result<AdminGatewayModelResponse, sqlx::Error> {
			let models = GatewayModel::list(pool).await?;
			models.into_iter().find(|model| model.name == name).ok_or(sqlx::Error::RowNotFound)
		}

		fn targets(model: &AdminGatewayModelResponse) -> Vec<(&str, i32, i32)> {
			model.targets.iter().map(|target| (target.display_name.as_str(), target.priority, target.weight)).collect()
		}

		fn request(name: &str, target: &Uuid, aliases: &[&str]) -> Result<SaveGatewayModelRequest, serde_json::Error> {
			serde_json::from_value(json!({"name": name, "aliases": aliases, "targets": [{"model_id": target, "priority": 0}]}))
		}

		fn refused<T>(result: Result<T, GatewayModelError>) -> bool {
			matches!(result, Err(GatewayModelError::ManagedByConfigFile))
		}

		#[sqlx::test]
		async fn it_gets_its_targets_once_they_exist(pool: PgPool) -> TestResult {
			let file = format!(
				"{PROVIDER}gateway:\n  models:\n    fast:\n      aliases: [quick, Rapid]\n      retries: 2\n      first_chunk_timeout_ms: 20000\n      targets: [{{ model: main/a }}, {{ model: main/b, weight: 3 }}, {{ model: main/c, priority: 1 }}]\n"
			);
			start(&pool, &file).await?;
			let model = find(&pool, "fast").await?;
			assert!(model.enabled && model.managed_by_config_file && model.targets.is_empty());
			assert_eq!((model.retries, model.first_chunk_timeout_ms, model.aliases.join(" ")), (2, Some(20_000), "quick Rapid".to_owned()));

			for name in ["a", "b"] {
				insert_model(&pool, name).await?;
			}
			refresh_references(&pool).await?;
			assert_eq!(targets(&find(&pool, "fast").await?), [("a", 0, 1), ("b", 1, 3)]);
			insert_model(&pool, "c").await?;
			refresh_references(&pool).await?;
			let rows = audit_rows(&pool).await?;
			start(&pool, &file).await?;
			refresh_references(&pool).await?;
			let stored = find(&pool, "fast").await?;
			assert_eq!(targets(&stored), [("a", 0, 1), ("b", 1, 3), ("c", 1, 1)]);
			assert_eq!((audit_rows(&pool).await?, stored.updated_at), (rows, model.updated_at), "nothing is written twice");
			Ok(())
		}

		#[sqlx::test]
		async fn names_and_aliases_can_move_between_entries(pool: PgPool) -> TestResult {
			let file = |fast: &str, slow: &str| {
				format!("{PROVIDER}gateway:\n  models:\n    one: {{ {fast}, targets: [{{ model: main/a }}] }}\n    two: {{ {slow}, targets: [{{ model: main/a }}] }}\n")
			};
			start(&pool, &file("name: fast, aliases: [x]", "name: slow, aliases: [y]")).await?;
			let (fast, slow) = (find(&pool, "fast").await?.id, find(&pool, "slow").await?.id);
			start(&pool, &file("name: slow, aliases: [y]", "name: fast, aliases: [x]")).await?;
			let (one, two) = (find(&pool, "slow").await?, find(&pool, "fast").await?);
			assert_eq!((one.id, one.aliases.join(""), two.id, two.aliases.join("")), (fast, "y".to_owned(), slow, "x".to_owned()));
			start(&pool, &file("name: y", "name: x, aliases: [slow, Fast]")).await?;
			assert_eq!((find(&pool, "y").await?.id, find(&pool, "x").await?.id), (fast, slow));
			Ok(())
		}

		#[sqlx::test]
		async fn it_takes_over_its_namesake_and_disables_what_left_the_file(pool: PgPool) -> TestResult {
			let admin = create_user(&pool).await?;
			start(&pool, PROVIDER).await?;
			let model = insert_model(&pool, "a").await?;
			let own = GatewayModel::create(&pool, &admin, request("Fast", &model, &["old"])?).await?;
			let other = GatewayModel::create(&pool, &admin, request("other", &model, &["quick"])?).await?;
			start(&pool, &format!("{PROVIDER}gateway: {{ models: {{ fast: {{ aliases: [quick], targets: [{{ model: main/a }}] }} }} }}\n")).await?;
			let stored = find(&pool, "fast").await?;
			assert_eq!((stored.id, stored.aliases.join(" ")), (own.id, "quick".to_owned()));
			assert!(find(&pool, "other").await?.aliases.is_empty(), "the alias moved");

			let clash = start(&pool, &format!("{PROVIDER}gateway: {{ models: {{ fast: {{ aliases: [Other], targets: [{{ model: main/a }}] }} }} }}\n")).await;
			assert!(clash.is_err_and(|error| error.to_string().contains("gateway.models.fast")));
			assert_eq!(find(&pool, "fast").await?.aliases, ["quick"], "nothing was changed");

			start(&pool, PROVIDER).await?;
			let released = find(&pool, "fast").await?;
			assert!(!released.enabled && !released.managed_by_config_file && find(&pool, "other").await?.enabled);
			GatewayModel::set_enabled(&pool, &admin, &released.id, true).await?;
			start(&pool, PROVIDER).await?;
			assert!(find(&pool, "fast").await?.enabled, "a released gateway model is not disabled again");
			GatewayModel::delete(&pool, &admin, &other.id).await?;
			Ok(())
		}

		#[sqlx::test]
		async fn it_and_its_aliases_are_locked(pool: PgPool) -> TestResult {
			let admin = create_user(&pool).await?;
			let file = format!("{PROVIDER}gateway:\n  models:\n    fast: {{ aliases: [quick], targets: [{{ model: main/a }}] }}\n  aliases: {{ latest: main/a, Later: main/b }}\n");
			start(&pool, &file).await?;
			let model = insert_model(&pool, "a").await?;
			refresh_references(&pool).await?;
			let fast = find(&pool, "fast").await?.id;
			let own = GatewayModel::create(&pool, &admin, request("own", &model, &["mine"])?).await?.id;
			let aliases = GatewayModel::model_aliases(&pool).await?;
			assert_eq!(aliases.len(), 1);
			assert!(aliases[0].alias == "latest" && aliases[0].model_id == model && aliases[0].managed_by_config_file);

			assert!(refused(GatewayModel::update(&pool, &admin, &fast, request("fast", &model, &[])?).await));
			assert!(refused(GatewayModel::set_enabled(&pool, &admin, &fast, false).await));
			assert!(refused(GatewayModel::delete(&pool, &admin, &fast).await));
			for (alias, to, to_model) in [
				("quick", Some(own), None),
				("quick", None, None),
				("mine", Some(fast), None),
				("LATEST", Some(own), None),
				("latest", None, None),
				("later", None, Some(model)),
			] {
				let change = serde_json::from_value(json!({"alias": alias, "gateway_model_id": to, "model_id": to_model}))?;
				assert!(refused(GatewayModel::set_alias(&pool, &admin, change).await), "{alias} to {to:?} or {to_model:?}");
			}
			assert!(matches!(GatewayModel::create(&pool, &admin, request("quick", &model, &[])?).await, Err(GatewayModelError::NameTaken)));
			assert!(matches!(GatewayModel::update(&pool, &admin, &own, request("own", &model, &["latest"])?).await, Err(GatewayModelError::NameTaken)));
			assert!(GatewayModel::model_aliases(&pool).await?.len() == 1 && find(&pool, "own").await?.aliases == ["mine"]);

			load(&pool, None, &config_variable).await?;
			assert!(GatewayModel::model_aliases(&pool).await?.iter().all(|alias| !alias.managed_by_config_file));
			assert!(find(&pool, "fast").await?.enabled, "without a file nothing is disabled");
			GatewayModel::delete(&pool, &admin, &fast).await?;
			Ok(())
		}

		#[sqlx::test]
		async fn targets_of_another_type_and_taken_aliases_are_left_out(pool: PgPool) -> TestResult {
			let admin = create_user(&pool).await?;
			start(&pool, PROVIDER).await?;
			let (chat, embedding) = (insert_model(&pool, "chat").await?, insert_model(&pool, "embed").await?);
			sqlx::query(r#"UPDATE models SET output_modalities = '["EMBEDDINGS"]' WHERE id = $1"#).bind(embedding).execute(&pool).await?;
			GatewayModel::create(&pool, &admin, request("taken", &chat, &[])?).await?;
			let file = format!(
				"{PROVIDER}gateway:\n  models:\n    fast: {{ targets: [{{ model: main/chat }}, {{ model: main/embed }}] }}\n  aliases: {{ Taken: main/chat, free: main/embed }}\n"
			);
			start(&pool, &file).await?;
			assert_eq!(targets(&find(&pool, "fast").await?), [("chat", 0, 1)]);
			let aliases = GatewayModel::model_aliases(&pool).await?;
			assert_eq!(aliases.iter().map(|alias| (alias.alias.as_str(), alias.model_id)).collect::<Vec<_>>(), [("free", embedding)]);
			start(&pool, &format!("{PROVIDER}gateway: {{ aliases: {{ free: main/chat }} }}\n")).await?;
			let aliases = GatewayModel::model_aliases(&pool).await?;
			assert_eq!((aliases.len(), aliases[0].model_id), (1, chat));
			Ok(())
		}
	}

	mod teams {
		use super::*;

		const FILE: &str = "teams:\n  dev:\n    name: Developers\n    gateway:\n      max_concurrent_requests: 10\n      limits: [{ metric: requests, capacity: 100, refill_period_seconds: 60 }, { route_class: utility, metric: requests, capacity: 5, refill_period_seconds: 1 }]\n";

		async fn find(pool: &PgPool, name: &str) -> Result<GatewayAdminTeamResponse, sqlx::Error> {
			let teams = GatewayAdminTeamResponse::list(pool, &GatewayAdminTeamQuery { search: Some(name.to_owned()) }, &paged(1, 50)).await?;
			teams.items.into_iter().next().ok_or(sqlx::Error::RowNotFound)
		}

		fn refused<T>(result: Result<T, GatewayAdminError>) -> bool {
			matches!(result, Err(GatewayAdminError::ManagedByConfigFile))
		}

		#[sqlx::test]
		async fn the_file_sets_access_and_limits_together(pool: PgPool) -> TestResult {
			start(&pool, FILE).await?;
			let team = find(&pool, "Developers").await?;
			assert!(team.gateway_enabled && team.managed_by_config_file);
			assert_eq!((team.max_concurrent_requests, team.rules.len()), (Some(10), 2));
			let rule = team.rules.iter().find(|rule| rule.route_class == "inference").ok_or("rule missing")?;
			assert_eq!((rule.metric.as_str(), rule.capacity, rule.refill_period_seconds), ("requests", 100, 60));
			let rows = audit_rows(&pool).await?;
			start(&pool, FILE).await?;
			let ids = |team: &GatewayAdminTeamResponse| team.rules.iter().map(|rule| rule.id).collect::<Vec<_>>();
			assert_eq!((audit_rows(&pool).await?, ids(&find(&pool, "Developers").await?)), (rows, ids(&team)), "nothing is written twice");

			start(&pool, "teams: { dev: { name: Developers, gateway: { enabled: false } } }\n").await?;
			let changed = find(&pool, "Developers").await?;
			assert_eq!((changed.gateway_enabled, changed.max_concurrent_requests, changed.rules.len()), (false, None, 0));
			assert_eq!(audit_rows(&pool).await?, rows + 1);
			Ok(())
		}

		#[sqlx::test]
		async fn it_is_only_locked_with_the_block(pool: PgPool) -> TestResult {
			let admin = create_user(&pool).await?;
			let limits = serde_json::from_value(json!({"rules": [], "max_concurrent_requests": 3}))?;
			let access = serde_json::from_value(json!({"enabled": false}))?;
			start(&pool, FILE).await?;
			let team = find(&pool, "Developers").await?.id;
			assert!(refused(GatewayAdminTeamResponse::replace_limits(&pool, &admin, &team, &limits).await));
			assert!(refused(GatewayAdminTeamResponse::set_access(&pool, &admin, &team, &access).await));

			let file = "teams: { dev: { name: Developers } }\n";
			start(&pool, file).await?;
			let released = find(&pool, "Developers").await?;
			assert_eq!((released.managed_by_config_file, released.max_concurrent_requests, released.rules.len()), (false, Some(10), 2), "it keeps its limits");
			GatewayAdminTeamResponse::replace_limits(&pool, &admin, &team, &limits).await?;
			GatewayAdminTeamResponse::set_access(&pool, &admin, &team, &access).await?;
			start(&pool, file).await?;
			let kept = find(&pool, "Developers").await?;
			assert_eq!((kept.gateway_enabled, kept.max_concurrent_requests, kept.rules.len()), (false, Some(3), 0));
			Ok(())
		}
	}
}
