#[cfg(test)]
mod validation {
	use crate::types::*;
	use uuid::Uuid;

	pub fn request(name: &str, targets: &[Uuid]) -> SaveGatewayModelRequest {
		SaveGatewayModelRequest {
			name: name.to_owned(),
			enabled: true,
			retries: 0,
			first_chunk_timeout_ms: None,
			aliases: Vec::new(),
			targets: targets
				.iter()
				.map(|&model_id| SaveGatewayModelTarget {
					model_id,
					priority: 0,
					weight: 1,
				})
				.collect(),
		}
	}

	fn reason(request: SaveGatewayModelRequest) -> &'static str {
		request.normalized().err().map_or("ok", |error| error.reason())
	}

	#[test]
	fn names_and_aliases_are_trimmed_and_checked() {
		let target = Uuid::new_v4();
		let mut saved = request(" anthropic/claude-sonnet-5 ", &[target]);
		saved.aliases = vec![" claude-sonnet-latest ".to_owned()];
		let saved = saved.normalized().expect("valid request");
		assert_eq!(saved.name, "anthropic/claude-sonnet-5");
		assert_eq!(saved.aliases, vec!["claude-sonnet-latest".to_owned()]);
		for name in ["", "two words", "presets/x", "Presets/X", &"a".repeat(MAX_GATEWAY_MODEL_NAME_LEN + 1)] {
			assert_eq!(reason(request(name, &[target])), "invalid_name", "{name:?}");
		}
		let mut alias = request("model", &[target]);
		alias.aliases = vec!["presets/model".to_owned()];
		assert_eq!(reason(alias), "invalid_alias");
	}

	#[test]
	fn a_name_may_not_repeat_among_its_own_aliases() {
		let mut repeated = request("Model", &[Uuid::new_v4()]);
		repeated.aliases = vec!["model".to_owned()];
		assert_eq!(reason(repeated), "name_taken");
	}

	#[test]
	fn targets_need_order_valid_weights_and_no_repeats() {
		let (first, second) = (Uuid::new_v4(), Uuid::new_v4());
		assert_eq!(reason(request("model", &[])), "target_count");
		assert_eq!(reason(request("model", &[first, first])), "duplicate_target");
		let mut falling = request("model", &[first, second]);
		falling.targets[0].priority = 1;
		assert_eq!(reason(falling), "invalid_target");
		let mut heavy = request("model", &[first]);
		heavy.targets[0].weight = 0;
		assert_eq!(reason(heavy), "invalid_target");
		let mut retries = request("model", &[first]);
		retries.retries = MAX_GATEWAY_MODEL_RETRIES + 1;
		assert_eq!(reason(retries), "retries_range");
		let mut timeout = request("model", &[first]);
		timeout.first_chunk_timeout_ms = Some(10);
		assert_eq!(reason(timeout), "timeout_range");
	}

	#[test]
	fn lower_priorities_come_first_and_weights_share_the_rest() {
		let (fallback, light, heavy) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
		let targets = [
			GatewayModelTarget {
				model_id: light,
				priority: 0,
				weight: 1,
			},
			GatewayModelTarget {
				model_id: heavy,
				priority: 0,
				weight: 3,
			},
			GatewayModelTarget {
				model_id: fallback,
				priority: 1,
				weight: 1000,
			},
		];
		let mut seed = 0x2545_f491_4f6c_dd1d_u64;
		let mut random = move || {
			seed ^= seed << 13;
			seed ^= seed >> 7;
			seed ^= seed << 17;
			(seed >> 11) as f64 / (1_u64 << 53) as f64
		};
		let mut heavy_first = 0;
		for _ in 0..4000 {
			let order = weighted_order(&targets, &mut random);
			assert_eq!(order[2], fallback);
			heavy_first += usize::from(order[0] == heavy);
		}
		assert!((2700..3300).contains(&heavy_first), "{heavy_first}");
	}
}

#[cfg(test)]
mod store {
	use super::validation::request;
	use crate::tests::gateway::support::*;
	use crate::types::*;
	use serde_json::json;
	use sqlx::PgPool;
	use uuid::Uuid;

	async fn embedding_model(pool: &PgPool, provider_id: Uuid) -> TestResult<Uuid> {
		Ok(sqlx::query_scalar(
			"INSERT INTO models (provider_id, model_id, display_name, is_enabled, capabilities, output_modalities)
			 VALUES ($1, 'embed', 'Embed', true, '[\"EMBEDDINGS\"]', '[\"EMBEDDINGS\"]') RETURNING id",
		)
		.bind(provider_id)
		.fetch_one(pool)
		.await?)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn saves_are_audited_and_names_are_unique_across_aliases(pool: PgPool) -> TestResult {
		let actor = create_user(&pool).await?;
		let (provider_id, chat) = create_provider_model(&pool, "Anthropic", "claude-sonnet-5").await?;
		let mut first = request("anthropic/claude-sonnet-5", &[chat]);
		first.aliases = vec!["claude-sonnet-latest".to_owned()];
		let created = GatewayModel::create(&pool, &actor, first).await?;
		assert_eq!(created.aliases, vec!["claude-sonnet-latest".to_owned()]);
		assert_eq!(created.targets[0].public_model_id, "anthropic/claude-sonnet-5");
		assert_eq!(created.shadows, vec!["anthropic/claude-sonnet-5".to_owned()]);

		let taken = GatewayModel::create(&pool, &actor, request("CLAUDE-SONNET-LATEST", &[chat])).await;
		assert!(matches!(taken, Err(GatewayModelError::NameTaken)));
		let mut alias_taken = request("other", &[chat]);
		alias_taken.aliases = vec!["Anthropic/Claude-Sonnet-5".to_owned()];
		assert!(matches!(GatewayModel::create(&pool, &actor, alias_taken).await, Err(GatewayModelError::NameTaken)));

		let embed = embedding_model(&pool, provider_id).await?;
		let mixed = GatewayModel::update(&pool, &actor, &created.id, request("anthropic/claude-sonnet-5", &[chat, embed])).await;
		assert!(matches!(mixed, Err(GatewayModelError::MixedTypes)));
		let missing = GatewayModel::update(&pool, &actor, &created.id, request("anthropic/claude-sonnet-5", &[Uuid::new_v4()])).await;
		assert!(matches!(missing, Err(GatewayModelError::ModelNotFound)));

		let mut renamed = request("claude", &[chat]);
		renamed.aliases = vec!["claude-sonnet-latest".to_owned()];
		let updated = GatewayModel::update(&pool, &actor, &created.id, renamed).await?;
		assert_eq!(updated.name, "claude");
		assert!(updated.shadows.is_empty());
		GatewayModel::delete(&pool, &actor, &created.id).await?;
		assert!(matches!(GatewayModel::find(&pool, &created.id).await, Err(GatewayModelError::NotFound)));

		let events: Vec<String> = sqlx::query_scalar("SELECT event FROM audit_logs WHERE target_type = 'gateway_model' ORDER BY created_at, event")
			.fetch_all(&pool)
			.await?;
		assert_eq!(events, ["gateway_model_created", "gateway_model_updated", "gateway_model_deleted"]);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_name_resolves_before_a_provider_model_and_only_to_usable_targets(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Gateway Model Team", false).await?;
		let (_, first) = create_provider_model(&pool, "Anthropic", "claude-sonnet-5").await?;
		let (_, second) = create_provider_model(&pool, "Bedrock", "claude-sonnet-5").await?;
		sqlx::query("INSERT INTO team_model_access (team_id, model_id) VALUES ($1, $2)")
			.bind(team_id)
			.bind(second)
			.execute(&pool)
			.await?;
		let mut saved = request("anthropic/claude-sonnet-5", &[first, second]);
		saved.targets[1].priority = 1;
		saved.aliases = vec!["claude-latest".to_owned()];
		let gateway_model = GatewayModel::create(&pool, &user_id, saved).await?;
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:read", "inference:write"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;

		for requested in ["anthropic/claude-sonnet-5", "Claude-Latest"] {
			let inference = GatewayProviderModel::resolve_inference(&pool, &context, requested).await?;
			assert_eq!(inference.model_id, second, "the first target is not granted to the team, so it is skipped");
			assert_eq!(inference.public_model_id, "anthropic/claude-sonnet-5");
			assert_eq!(inference.gateway_model_id, Some(gateway_model.id));
		}

		let listed: Vec<String> = GatewayProviderModel::list_for_context(&pool, &context)
			.await?
			.into_iter()
			.map(|model| model.id)
			.collect();
		assert_eq!(listed, ["bedrock/claude-sonnet-5", "anthropic/claude-sonnet-5", "claude-latest"]);

		sqlx::query("DELETE FROM team_model_access WHERE team_id = $1").bind(team_id).execute(&pool).await?;
		let refused = GatewayProviderModel::resolve_inference(&pool, &context, "claude-latest").await;
		assert!(matches!(refused, Err(GatewayModelAccessError::NotFound)));
		assert!(GatewayProviderModel::list_for_context(&pool, &context).await?.is_empty());

		sqlx::query("UPDATE gateway_models SET enabled = false").execute(&pool).await?;
		assert!(matches!(
			GatewayProviderModel::resolve_inference(&pool, &context, "claude-latest").await,
			Err(GatewayModelAccessError::NotFound)
		));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn the_developer_list_shows_a_gateway_model_row_over_its_targets(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Developer Team", true).await?;
		let (_, first) = create_provider_model(&pool, "Anthropic", "claude-sonnet-5").await?;
		let (_, second) = create_provider_model(&pool, "Bedrock", "claude-sonnet-5").await?;
		let mut saved = request("anthropic/claude-sonnet-5", &[first, second]);
		saved.aliases = vec!["claude-latest".to_owned()];
		GatewayModel::create(&pool, &user_id, saved).await?;
		let models = GatewayModelResponse::list_for_user(&pool, &user_id).await?;
		let ids: Vec<&str> = models.iter().map(|model| model.id.as_str()).collect();
		assert_eq!(ids, ["bedrock/claude-sonnet-5", "anthropic/claude-sonnet-5"]);
		let row = models.iter().find(|model| model.gateway.is_some()).expect("gateway model row");
		let gateway = row.gateway.as_ref().expect("gateway details");
		assert_eq!(gateway.aliases, ["claude-latest"]);
		let targets: Vec<&str> = gateway.targets.iter().map(|target| target.id.as_str()).collect();
		assert_eq!(targets, ["anthropic/claude-sonnet-5", "bedrock/claude-sonnet-5"]);
		assert_eq!(row.team_ids, [team_id]);
		Ok(())
	}
}
