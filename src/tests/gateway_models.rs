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

	fn route_id(name: Option<GatewayName>) -> Option<Uuid> {
		match name {
			Some(GatewayName::Route(route)) => Some(route.id),
			_ => None,
		}
	}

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
	async fn an_alias_moves_between_gateway_models_in_one_step(pool: PgPool) -> TestResult {
		let actor = create_user(&pool).await?;
		let (_, chat) = create_provider_model(&pool, "Anthropic", "claude-sonnet-5").await?;
		let mut old = request("sonnet-5.5", &[chat]);
		old.aliases = vec!["sonnet-latest".to_owned()];
		let old = GatewayModel::create(&pool, &actor, old).await?;
		let new = GatewayModel::create(&pool, &actor, request("sonnet-5.6", &[chat])).await?;
		let set = |alias: &str, to: Option<Uuid>| SetGatewayModelAliasRequest {
			alias: alias.to_owned(),
			gateway_model_id: to,
			model_id: None,
		};
		let aliases_of = |all: &GatewayAliasesResponse, id: Uuid| all.gateway_models.iter().find(|model| model.id == id).map(|model| model.aliases.clone());

		let moved = GatewayModel::set_alias(&pool, &actor, set(" SONNET-latest ", Some(new.id))).await?;
		assert_eq!(aliases_of(&moved, old.id), Some(vec![]));
		assert_eq!(aliases_of(&moved, new.id), Some(vec!["SONNET-latest".to_owned()]));
		assert_eq!(route_id(GatewayModel::find_name(&pool, "sonnet-latest").await?), Some(new.id));

		let named = GatewayModel::set_alias(&pool, &actor, set("sonnet-5.5", Some(new.id))).await;
		assert!(matches!(named, Err(GatewayModelError::NameTaken)));
		let missing = GatewayModel::set_alias(&pool, &actor, set("sonnet-latest", Some(Uuid::new_v4()))).await;
		assert!(matches!(missing, Err(GatewayModelError::NotFound)));
		assert_eq!(GatewayModel::find(&pool, &new.id).await?.aliases, vec!["SONNET-latest".to_owned()]);
		assert!(matches!(GatewayModel::set_alias(&pool, &actor, set("presets/x", Some(new.id))).await, Err(GatewayModelError::InvalidAlias)));

		let to_model = SetGatewayModelAliasRequest {
			model_id: Some(chat),
			..set("sonnet-latest", None)
		};
		let on_model = GatewayModel::set_alias(&pool, &actor, to_model.clone()).await?;
		assert_eq!(aliases_of(&on_model, new.id), Some(vec![]));
		assert_eq!(on_model.model_aliases.iter().map(|alias| (alias.alias.as_str(), alias.model_id)).collect::<Vec<_>>(), [("sonnet-latest", chat)]);
		assert_eq!(route_id(GatewayModel::find_name(&pool, "sonnet-latest").await?), None);
		assert!(matches!(GatewayModel::find_name(&pool, "SONNET-LATEST").await?, Some(GatewayName::ModelAlias(id)) if id == chat));
		let both = SetGatewayModelAliasRequest {
			gateway_model_id: Some(new.id),
			..to_model.clone()
		};
		assert!(matches!(GatewayModel::set_alias(&pool, &actor, both).await, Err(GatewayModelError::InvalidAlias)));
		let unknown = SetGatewayModelAliasRequest {
			model_id: Some(Uuid::new_v4()),
			..to_model.clone()
		};
		assert!(matches!(GatewayModel::set_alias(&pool, &actor, unknown).await, Err(GatewayModelError::ModelNotFound)));
		let named_model = SetGatewayModelAliasRequest {
			alias: "sonnet-5.5".to_owned(),
			..to_model
		};
		assert!(matches!(GatewayModel::set_alias(&pool, &actor, named_model).await, Err(GatewayModelError::NameTaken)));
		let mut taken = request("sonnet-5.7", &[chat]);
		taken.aliases = vec!["sonnet-latest".to_owned()];
		assert!(matches!(GatewayModel::create(&pool, &actor, taken).await, Err(GatewayModelError::NameTaken)));

		let removed = GatewayModel::set_alias(&pool, &actor, set("sonnet-latest", None)).await?;
		assert!(removed.model_aliases.is_empty());
		assert!(matches!(GatewayModel::set_alias(&pool, &actor, set("sonnet-latest", None)).await, Err(GatewayModelError::NotFound)));

		let moves: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'gateway_model_alias_moved'").fetch_one(&pool).await?;
		assert_eq!(moves, 3);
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
			assert_eq!(inference.gateway.as_ref().map(|choice| choice.id), Some(gateway_model.id));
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
	async fn an_alias_of_a_provider_model_resolves_and_lists_like_the_model(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Model Alias Team", false).await?;
		let (_, granted) = create_provider_model(&pool, "Anthropic", "claude-sonnet-5").await?;
		let (_, other) = create_provider_model(&pool, "Bedrock", "claude-haiku-5").await?;
		sqlx::query("INSERT INTO team_model_access (team_id, model_id) VALUES ($1, $2)")
			.bind(team_id)
			.bind(granted)
			.execute(&pool)
			.await?;
		for (alias, model_id) in [("sonnet", granted), ("haiku", other)] {
			let request = SetGatewayModelAliasRequest {
				alias: alias.to_owned(),
				gateway_model_id: None,
				model_id: Some(model_id),
			};
			GatewayModel::set_alias(&pool, &user_id, request).await?;
		}
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:read", "inference:write"])).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;

		let inference = GatewayProviderModel::resolve_inference(&pool, &context, "Sonnet").await?;
		assert_eq!(inference.model_id, granted);
		assert_eq!(inference.public_model_id, "anthropic/claude-sonnet-5");
		assert!(inference.gateway.is_none());
		assert!(matches!(
			GatewayProviderModel::resolve_inference(&pool, &context, "haiku").await,
			Err(GatewayModelAccessError::NotFound)
		));

		let listed: Vec<String> = GatewayProviderModel::list_for_context(&pool, &context)
			.await?
			.into_iter()
			.map(|model| model.id)
			.collect();
		assert_eq!(listed, ["anthropic/claude-sonnet-5", "sonnet"]);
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

	#[sqlx::test(migrations = "./migrations")]
	async fn a_gateway_model_without_targets_can_be_turned_off_but_not_on(pool: PgPool) -> TestResult {
		let actor = create_user(&pool).await?;
		let (_, model) = create_provider_model(&pool, "Anthropic", "claude-sonnet-5").await?;
		let saved = GatewayModel::create(&pool, &actor, request("sonnet-targetless", &[model])).await?;
		sqlx::query("DELETE FROM models WHERE id = $1").bind(model).execute(&pool).await?;
		assert!(!GatewayModel::set_enabled(&pool, &actor, &saved.id, false).await?.enabled);
		assert!(matches!(GatewayModel::set_enabled(&pool, &actor, &saved.id, true).await, Err(GatewayModelError::TargetCount)));
		assert!(!GatewayModel::find(&pool, &saved.id).await?.enabled);
		Ok(())
	}
}

#[cfg(test)]
mod fallback {
	use crate::types::*;
	use axum::http::{HeaderMap, HeaderValue};
	use omniference::adapters::{AdapterError, UpstreamHints};
	use omniference::types::{ChatRequestIR, ContentPart, Message, Role};
	use uuid::Uuid;

	fn provider_error(status: Option<u16>, code: &str) -> anyhow::Error {
		AdapterError::Provider {
			code: code.to_owned(),
			message: String::new(),
			http_status: status,
			error_type: None,
			param: None,
			hints: Box::new(UpstreamHints::default()),
		}
		.into()
	}

	#[test]
	fn client_errors_stop_and_upstream_failures_retry() {
		for status in [400, 413, 422] {
			assert_eq!(status_action(Some(status), ""), FailureAction::Stop, "{status}");
		}
		for status in [401, 403] {
			assert_eq!(status_action(Some(status), ""), FailureAction::Exclude, "{status}");
		}
		assert_eq!(status_action(None, "authentication_error"), FailureAction::Exclude);
		for status in [404, 408, 429, 500, 502, 503] {
			assert_eq!(status_action(Some(status), ""), FailureAction::Retry, "{status}");
		}
		assert_eq!(status_action(None, "context_length_exceeded"), FailureAction::Stop);
		assert_eq!(status_action(None, "429"), FailureAction::Retry);
		assert_eq!(status_action(None, "stream_error"), FailureAction::Retry);
	}

	#[test]
	fn adapter_errors_map_to_the_same_actions() {
		assert_eq!(error_action(&provider_error(Some(400), "")), FailureAction::Stop);
		assert_eq!(error_action(&provider_error(Some(503), "")), FailureAction::Retry);
		assert_eq!(error_action(&AdapterError::Invalid("n".to_owned()).into()), FailureAction::Skip);
		assert_eq!(error_action(&AdapterError::Timeout.into()), FailureAction::Retry);
		let forbidden = AdapterError::Forbidden {
			code: "provider_not_allowed".to_owned(),
			message: String::new(),
		};
		assert_eq!(error_action(&forbidden.into()), FailureAction::Skip);
	}

	#[test]
	fn the_pinned_target_goes_first_and_cooling_targets_last() {
		let (a, b, c) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
		assert_eq!(attempt_order(&[a, b, c], None, |_| false), [a, b, c]);
		assert_eq!(attempt_order(&[a, b, c], Some(c), |_| false), [c, a, b]);
		assert_eq!(attempt_order(&[a, b, c], Some(Uuid::new_v4()), |_| false), [a, b, c]);
		assert_eq!(attempt_order(&[a, b, c], Some(c), |id| *id == c || *id == a), [b, c, a]);
	}

	#[test]
	fn a_walk_tries_each_target_once_per_round_and_leaves_out_excluded_ones() {
		let (gateway, a, b) = (Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4());
		let mut walk = TargetWalk::new(gateway, &[a, b], None, 2);
		assert_eq!(walk.next_target(), Some((a, true)));
		assert!(!walk.failed(a, FailureAction::Exclude));
		assert!(cooling_down(&gateway, &a) && !cooling_down(&Uuid::new_v4(), &a), "a cooldown belongs to its gateway model");
		assert_eq!(walk.next_target(), Some((b, false)));
		assert!(!walk.failed(b, FailureAction::Retry));
		assert_eq!(walk.next_target(), Some((b, false)));
		assert!(walk.failed(b, FailureAction::Stop));
		assert_eq!(walk.next_target(), None);
		assert_eq!(TargetWalk::new(gateway, &[], None, 3).next_target(), None);
	}

	#[test]
	fn a_plan_survives_the_metadata_round_trip() {
		let plan = GatewayPlan {
			choice: GatewayModelChoice {
				id: Uuid::new_v4(),
				fallbacks: vec![Uuid::new_v4()],
				retries: 2,
				first_chunk_timeout_ms: Some(5_000),
			},
			estimate: (100, 50),
			service_tier: None,
		};
		assert_eq!(serde_json::from_str::<GatewayPlan>(&plan.encode()).ok(), Some(plan));
	}

	fn message(role: Role, text: &str) -> Message {
		Message {
			role,
			parts: vec![ContentPart::Text(text.to_owned())],
			name: None,
			is_error: None,
		}
	}

	fn conversation(messages: Vec<Message>) -> ChatRequestIR {
		ChatRequestIR { messages, ..Default::default() }
	}

	#[test]
	fn later_turns_of_a_conversation_share_its_pin_key() {
		let first = conversation(vec![message(Role::System, "be brief"), message(Role::User, "hello")]);
		let later = conversation(vec![
			message(Role::System, "be brief"),
			message(Role::User, "hello"),
			message(Role::Assistant, "hi"),
			message(Role::User, "more"),
		]);
		let other = conversation(vec![message(Role::System, "be brief"), message(Role::User, "bye")]);
		assert!(pin_key(&first).is_some());
		assert_eq!(pin_key(&first), pin_key(&later));
		assert_ne!(pin_key(&first), pin_key(&other));
		assert_eq!(pin_key(&conversation(Vec::new())), None);

		let mut cached = first.clone();
		cached.cache_key = Some("thread-1".to_owned());
		let mut cached_other = other.clone();
		cached_other.cache_key = Some("thread-1".to_owned());
		assert_eq!(pin_key(&cached), pin_key(&cached_other));
		assert_ne!(pin_key(&cached), pin_key(&first));
	}

	#[test]
	fn a_session_header_names_the_conversation() {
		let mut headers = HeaderMap::new();
		assert_eq!(session_hash(&headers), None);
		headers.insert("x-claude-code-session-id", HeaderValue::from_static("abc"));
		let hash = session_hash(&headers).expect("session hash");
		let hex: String = hash.iter().map(|byte| format!("{byte:02x}")).collect();
		let mut first = conversation(vec![message(Role::User, "hello")]);
		first.metadata.insert(GATEWAY_SESSION_METADATA_KEY.to_owned(), hex.clone());
		let mut other = conversation(vec![message(Role::User, "bye")]);
		other.metadata.insert(GATEWAY_SESSION_METADATA_KEY.to_owned(), hex);
		assert_eq!(pin_key(&first), Some(hash));
		assert_eq!(pin_key(&first), pin_key(&other));
		headers.insert("x-session-id", HeaderValue::from_static(" "));
		assert_eq!(session_hash(&headers), Some(hash), "an empty header is passed over");
	}
}

#[cfg(test)]
mod routing {
	use super::validation::request;
	use crate::tests::gateway::support::*;
	use crate::types::*;
	use async_trait::async_trait;
	use futures_util::StreamExt;
	use omniference::adapters::{AdapterError, UpstreamHints};
	use omniference::middleware::{ChatStream, Middleware, RequestHandler};
	use omniference::stream::StreamEvent;
	use omniference::types::{ChatRequestIR, ContentPart, Message, Role};
	use serde_json::json;
	use sqlx::PgPool;
	use std::collections::HashMap;
	use std::sync::mpsc;
	use tokio_util::sync::CancellationToken;
	use uuid::Uuid;

	#[sqlx::test(migrations = "./migrations")]
	async fn pins_expire_after_an_hour(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Pin Team", true).await?;
		let (key_id, _) = create_key(&pool, user_id, team_id, json!(["inference:write"])).await?;
		let (_, first) = create_provider_model(&pool, "Anthropic", "claude-sonnet-5").await?;
		let (_, second) = create_provider_model(&pool, "Bedrock", "claude-sonnet-5").await?;
		let gateway = GatewayModel::create(&pool, &user_id, request("claude", &[first, second])).await?;
		let key = [7_u8; 32];
		assert_eq!(GatewayRoutePin::find(&pool, &key_id, &gateway.id, &key).await?, None);
		GatewayRoutePin::renew(&pool, &key_id, &gateway.id, &key, &first).await?;
		GatewayRoutePin::renew(&pool, &key_id, &gateway.id, &key, &second).await?;
		assert_eq!(GatewayRoutePin::find(&pool, &key_id, &gateway.id, &key).await?, Some(second));
		GatewayRoutePin::touch(&pool, &key_id, &gateway.id, &key, &first).await?;
		assert_eq!(GatewayRoutePin::find(&pool, &key_id, &gateway.id, &key).await?, Some(second), "a late renewal never moves a pin back");
		assert_eq!(GatewayRoutePin::prune(&pool).await?, 0);
		sqlx::query("UPDATE gateway_route_pins SET last_used_at = NOW() - INTERVAL '2 hours'")
			.execute(&pool)
			.await?;
		assert_eq!(GatewayRoutePin::find(&pool, &key_id, &gateway.id, &key).await?, None);
		assert_eq!(GatewayRoutePin::prune(&pool).await?, 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn admission_moves_to_the_next_usable_target(pool: PgPool) -> TestResult {
		let user_id = create_user(&pool).await?;
		let team_id = create_team(&pool, user_id, "Fallback Team", true).await?;
		let (_, token) = create_key(&pool, user_id, team_id, json!(["inference:read", "inference:write"])).await?;
		let (_, first) = create_provider_model(&pool, "Anthropic", "claude-sonnet-5").await?;
		let (_, second) = create_provider_model(&pool, "Bedrock", "claude-sonnet-5").await?;
		let (_, third) = create_provider_model(&pool, "Vertex", "claude-sonnet-5").await?;
		let mut saved = request("claude", &[first, second, third]);
		saved.retries = 2;
		saved.targets[1].priority = 1;
		saved.targets[2].priority = 2;
		let gateway = GatewayModel::create(&pool, &user_id, saved).await?;
		sqlx::query("UPDATE models SET is_enabled = false WHERE id = $1").bind(second).execute(&pool).await?;
		let context = GatewayCredential::authenticate(&pool, &token).await?;

		let mut inference = GatewayProviderModel::resolve_inference(&pool, &context, "claude").await?;
		assert_eq!(inference.model_id, first);
		let choice = inference.gateway.as_ref().expect("gateway model choice");
		assert_eq!((choice.id, choice.retries), (gateway.id, 2));
		assert!(GatewayProviderModel::next_gateway_target(&pool, &context, &mut inference).await?);
		assert_eq!(inference.model_id, third, "the disabled target is passed over");
		assert!(!GatewayProviderModel::next_gateway_target(&pool, &context, &mut inference).await?);
		assert_eq!(inference.model_id, third);
		Ok(())
	}

	/// Fails every attempt on the models in `failing` with `status` (0: a chunk with only the role, then an error event;
	/// 1: a stream that ends with no content), answers the others, and reports each attempt.
	struct ScriptedHandler {
		failing: HashMap<Uuid, u16>,
		attempts: mpsc::Sender<Uuid>,
	}

	#[async_trait]
	impl RequestHandler for ScriptedHandler {
		async fn handle(&self, request: ChatRequestIR, _cancel: CancellationToken) -> anyhow::Result<ChatStream> {
			let model_id: Uuid = request.metadata.get("oxide_model_id").ok_or_else(|| anyhow::anyhow!("no model"))?.parse()?;
			self.attempts.send(model_id)?;
			let role_only = json!({"choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}]});
			match self.failing.get(&model_id) {
				Some(0) => {
					return Ok(Box::new(futures_util::stream::iter([
						StreamEvent::OpenAIChatCompletionChunk { chunk: role_only },
						StreamEvent::Error {
							code: "overloaded_error".to_owned(),
							message: String::new(),
						},
					])));
				}
				Some(1) => return Ok(Box::new(futures_util::stream::iter([StreamEvent::Tokens { input: 1, output: 0 }]))),
				Some(2) => return Err(AdapterError::Invalid("reasoning budget".to_owned()).into()),
				_ => {}
			}
			if let Some(status) = self.failing.get(&model_id) {
				return Err(AdapterError::Provider {
					code: String::new(),
					message: String::new(),
					http_status: Some(*status),
					error_type: None,
					param: None,
					hints: Box::new(UpstreamHints::default()),
				}
				.into());
			}
			Ok(Box::new(futures_util::stream::iter([
				StreamEvent::TextDelta { content: "ok".to_owned() },
				StreamEvent::Done,
			])))
		}
	}

	struct Setup {
		key_id: Uuid,
		token: String,
		name: String,
		gateway_id: Uuid,
		targets: [Uuid; 3],
	}

	async fn setup(pool: &PgPool) -> TestResult<Setup> {
		let user_id = create_user(pool).await?;
		let team_id = create_team(pool, user_id, "Middleware Team", true).await?;
		let (key_id, token) = create_key(pool, user_id, team_id, json!(["inference:write"])).await?;
		let suffix = Uuid::new_v4().simple().to_string();
		let mut targets = [Uuid::nil(); 3];
		for (index, provider) in ["Anthropic", "Bedrock", "Vertex"].into_iter().enumerate() {
			targets[index] = create_provider_model(pool, &format!("{provider}{suffix}"), "claude-sonnet-5").await?.1;
		}
		let name = format!("claude-{suffix}");
		let gateway = GatewayModel::create(pool, &user_id, request(&name, &targets)).await?;
		let _ = crate::ai::OF_ENGINE.set(arc_swap::ArcSwap::from_pointee(omniference::OmniferenceEngine::new()));
		Ok(Setup {
			key_id,
			token,
			name,
			gateway_id: gateway.id,
			targets,
		})
	}

	fn plan(setup: &Setup, retries: i32) -> GatewayPlan {
		GatewayPlan {
			choice: GatewayModelChoice {
				id: setup.gateway_id,
				fallbacks: setup.targets[1..].to_vec(),
				retries,
				first_chunk_timeout_ms: None,
			},
			estimate: (10, 10),
			service_tier: None,
		}
	}

	fn gateway_request(setup: &Setup, retries: i32) -> ChatRequestIR {
		let metadata = [
			("oxide_model_id", setup.targets[0].to_string()),
			("oxide_api_key_id", setup.key_id.to_string()),
			(GATEWAY_MODEL_METADATA_KEY, setup.gateway_id.to_string()),
			(GATEWAY_PLAN_METADATA_KEY, plan(setup, retries).encode()),
		];
		ChatRequestIR {
			messages: vec![Message {
				role: Role::User,
				parts: vec![ContentPart::Text("hello".to_owned())],
				name: None,
				is_error: None,
			}],
			metadata: metadata.into_iter().map(|(key, value)| (key.to_owned(), value)).collect(),
			..Default::default()
		}
	}

	async fn run(pool: &PgPool, request: ChatRequestIR, failing: HashMap<Uuid, u16>) -> (anyhow::Result<Vec<StreamEvent>>, Vec<Uuid>, Option<ServedTarget>) {
		let middleware = GatewayFallbackMiddleware::new(job_state(pool.clone()));
		let (sender, receiver) = mpsc::channel();
		let handler = ScriptedHandler { failing, attempts: sender };
		let (result, served) = with_served_target(async {
			let stream = middleware.handle(request, CancellationToken::new(), &handler).await?;
			Ok::<_, anyhow::Error>(stream.collect::<Vec<_>>().await)
		})
		.await;
		(result, receiver.try_iter().collect(), served)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_failing_target_falls_back_and_the_conversation_stays_on_the_answering_one(pool: PgPool) -> TestResult {
		let setup = setup(&pool).await?;
		let [first, second, third] = setup.targets;
		let (result, attempts, served) = run(&pool, gateway_request(&setup, 0), HashMap::from([(first, 503)])).await;
		assert_eq!(result?.len(), 2);
		assert_eq!(attempts, [first, second]);
		let served = served.expect("served target");
		assert_eq!(served.model_id, second);
		assert!(served.provider_name.starts_with("Bedrock"));
		assert!(cooling_down(&setup.gateway_id, &first));

		let (result, attempts, served) = run(&pool, gateway_request(&setup, 0), HashMap::new()).await;
		result?;
		assert_eq!(attempts, [second], "the pinned target answers the next turn");
		assert_eq!(served.map(|served| served.model_id), Some(second));

		let (result, attempts, _) = run(&pool, gateway_request(&setup, 0), HashMap::from([(second, 400)])).await;
		assert!(result.is_err(), "a refused request is not sent elsewhere");
		assert_eq!(attempts, [second]);
		assert!(!cooling_down(&setup.gateway_id, &second));

		let all_down = HashMap::from([(first, 500), (second, 401), (third, 500)]);
		let (result, attempts, _) = run(&pool, gateway_request(&setup, 1), all_down).await;
		assert!(result.is_err());
		assert_eq!(attempts.len(), 5, "every target is tried once per round, a refused key only once");
		assert_eq!(attempts.iter().filter(|id| **id == second).count(), 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_empty_opening_or_an_empty_stream_still_falls_back(pool: PgPool) -> TestResult {
		let setup = setup(&pool).await?;
		let [first, second, third] = setup.targets;
		let (result, attempts, served) = run(&pool, gateway_request(&setup, 0), HashMap::from([(first, 0), (second, 1)])).await;
		assert_eq!(result?.len(), 2);
		assert_eq!(attempts, [first, second, third]);
		assert_eq!(served.map(|served| served.model_id), Some(third));
		assert!(cooling_down(&setup.gateway_id, &first) && cooling_down(&setup.gateway_id, &second));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_target_that_cannot_represent_the_request_is_skipped(pool: PgPool) -> TestResult {
		let setup = setup(&pool).await?;
		let [first, second, third] = setup.targets;
		let (result, attempts, served) = run(&pool, gateway_request(&setup, 1), HashMap::from([(first, 429), (second, 2)])).await;
		assert_eq!(result?.len(), 2);
		assert_eq!(attempts, [first, second, third]);
		assert_eq!(served.map(|served| served.model_id), Some(third));
		assert!(!cooling_down(&setup.gateway_id, &second), "a local refusal is not an outage");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_lone_target_failing_inside_its_stream_still_cools_down(pool: PgPool) -> TestResult {
		let setup = setup(&pool).await?;
		let [first, second, _] = setup.targets;
		for (target, script) in [(first, 0_u16), (second, 1)] {
			let mut request = gateway_request(&setup, 0);
			request.metadata.insert("oxide_model_id".to_owned(), target.to_string());
			let mut plan = plan(&setup, 0);
			plan.choice.fallbacks.clear();
			request.metadata.insert(GATEWAY_PLAN_METADATA_KEY.to_owned(), plan.encode());
			let (result, attempts, _) = run(&pool, request, HashMap::from([(target, script)])).await;
			assert!(!result?.is_empty(), "the stream is handed on as it is");
			assert_eq!(attempts, [target]);
			assert!(cooling_down(&setup.gateway_id, &target));
		}
		let (result, _, _) = run(&pool, gateway_request(&setup, 0), HashMap::new()).await;
		result?;
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn non_chat_requests_fall_back_too(pool: PgPool) -> TestResult {
		use crate::routes::gateway::media::run_with_fallback;
		use axum::extract::{Extension, State};
		use axum::response::Response;
		use omniference::skins::{SkinContext, SkinRequestMetadata};

		let setup = setup(&pool).await?;
		let [first, second, third] = setup.targets;
		sqlx::query("UPDATE gateway_models SET retries = 1 WHERE id = $1").bind(setup.gateway_id).execute(&pool).await?;
		sqlx::query("UPDATE gateway_model_targets SET priority = position WHERE gateway_model_id = $1")
			.bind(setup.gateway_id)
			.execute(&pool)
			.await?;
		let state = job_state(pool.clone());
		let context = GatewayCredential::authenticate(&pool, &setup.token).await?;
		let failing = HashMap::from([(first, 502_u16), (second, 401), (third, 503)]);
		let (sender, mut receiver) = tokio::sync::mpsc::unbounded_channel();
		let handler = |_: State<SkinContext>, metadata: Option<Extension<SkinRequestMetadata>>, body: serde_json::Value| {
			assert_eq!(body["input"], "hello");
			let model_id: Uuid = metadata.and_then(|Extension(metadata)| metadata.0.get("oxide_model_id")?.parse().ok()).unwrap_or_default();
			let _ = sender.send(model_id);
			let status = failing.get(&model_id).copied().unwrap_or(200);
			let mut response = Response::new(axum::body::Body::empty());
			*response.status_mut() = axum::http::StatusCode::from_u16(status).unwrap_or_default();
			std::future::ready(response)
		};
		let route = GatewayRoute::for_path("/openai/v1/embeddings");
		let scope = GatewayRequestScope {
			db: &pool,
			context: &context,
			log: RequestLogContext::start(),
			usage_type: route.usage_type,
			streaming: false,
			responses: Default::default(),
		};
		let mut inference = GatewayProviderModel::resolve_inference(&pool, &context, &setup.name).await?;
		inference.estimate = TokenEstimate::text(10, 0);
		let admission = crate::utils::gateway_limits::admit(&state, &context, route, Ok(10)).await.map_err(|error| anyhow::anyhow!("{error:?}"))?;
		let run = GatewayRun { scope, reservation_id: admission.reservation.id };
		let admitted = AdmittedInference { inference, run, admission };
		let body = json!({"input": "hello"});
		let response = run_with_fallback(&state, admitted, None, move |_, _| std::future::ready(body), handler).await;
		let attempts: Vec<Uuid> = std::iter::from_fn(|| receiver.try_recv().ok()).collect();
		assert_eq!(attempts, [first, second, third, first, third], "a refused key is tried only once");
		assert_eq!(response.status().as_u16(), 503, "the last failure is answered");
		assert!(cooling_down(&setup.gateway_id, &first) && cooling_down(&setup.gateway_id, &second) && cooling_down(&setup.gateway_id, &third));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_image_target_that_may_not_take_the_request_is_skipped_without_a_cooldown(pool: PgPool) -> TestResult {
		use crate::routes::gateway::media::run_with_fallback;
		use axum::extract::{Extension, State};
		use axum::response::Response;
		use omniference::skins::{SkinContext, SkinRequestMetadata};

		crate::i18n::I18n::init(&pool).await;
		crate::config::Config::init(&pool).await?;
		let setup = setup(&pool).await?;
		let [first, second, _] = setup.targets;
		sqlx::query("UPDATE gateway_model_targets SET priority = position WHERE gateway_model_id = $1").bind(setup.gateway_id).execute(&pool).await?;
		sqlx::query("UPDATE providers SET kind = 'OPENROUTER' WHERE id = (SELECT provider_id FROM models WHERE id = $1)").bind(first).execute(&pool).await?;
		sqlx::query("UPDATE teams SET allowed_upstream_providers = $1").bind(json!({"OPENROUTER": ["studio"]})).execute(&pool).await?;
		let state = job_state(pool.clone());
		let context = GatewayCredential::authenticate(&pool, &setup.token).await?;
		let (sender, mut receiver) = tokio::sync::mpsc::unbounded_channel();
		let handler = |_: State<SkinContext>, metadata: Option<Extension<SkinRequestMetadata>>, (): ()| {
			let model_id: Uuid = metadata.and_then(|Extension(metadata)| metadata.0.get("oxide_model_id")?.parse().ok()).unwrap_or_default();
			let _ = sender.send(model_id);
			std::future::ready(Response::new(axum::body::Body::empty()))
		};
		let route = GatewayRoute::for_path("/openai/v1/images/generations");
		let scope = GatewayRequestScope {
			db: &pool,
			context: &context,
			log: RequestLogContext::start(),
			usage_type: route.usage_type,
			streaming: false,
			responses: Default::default(),
		};
		let mut inference = GatewayProviderModel::resolve_inference(&pool, &context, &setup.name).await?;
		inference.estimate = TokenEstimate::text(10, 0);
		let admission = crate::utils::gateway_limits::admit(&state, &context, route, Ok(10)).await.map_err(|error| anyhow::anyhow!("{error:?}"))?;
		let run = GatewayRun { scope, reservation_id: admission.reservation.id };
		let admitted = AdmittedInference { inference, run, admission };
		let fields = json!({"prompt": "a barn", "provider": {"only": ["elsewhere"]}});
		let image = PromptFields::of(MediaKind::Image { images: 0 }, fields.as_object().ok_or("no fields")?);
		let response = run_with_fallback(&state, admitted, image, |_, _| std::future::ready(()), handler).await;
		let attempts: Vec<Uuid> = std::iter::from_fn(|| receiver.try_recv().ok()).collect();
		assert_eq!((response.status().as_u16(), attempts), (200, vec![second]));
		assert!(!cooling_down(&setup.gateway_id, &first), "its provider did not fail");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn cache_key_pin_beats_session_pin_during_admission(pool: PgPool) -> TestResult {
		use axum::http::{HeaderMap, HeaderValue};

		let setup = setup(&pool).await?;
		let [first, second, third] = setup.targets;
		sqlx::query("UPDATE gateway_model_targets SET priority = position WHERE gateway_model_id = $1")
			.bind(setup.gateway_id)
			.execute(&pool)
			.await?;
		let context = GatewayCredential::authenticate(&pool, &setup.token).await?;
		let mut headers = HeaderMap::new();
		headers.insert("x-session-id", HeaderValue::from_static("sess-1"));
		let session = session_hash(&headers).expect("session hash");
		let cache_key = cache_key_hash(Some("  cache-1  ")).expect("cache key hash");

		GatewayRoutePin::renew(&pool, &context.key_id, &setup.gateway_id, &session, &second).await?;
		GatewayRoutePin::renew(&pool, &context.key_id, &setup.gateway_id, &cache_key, &third).await?;

		let mut log = RequestLogContext::start();
		log.session = Some(session);
		log.cache_key = cache_key_hash(Some("cache-1"));
		let effective = log.cache_key.or(log.session);
		let resolved = GatewayProviderModel::resolve_inference_with_pin(&pool, &context, &setup.name, effective.as_ref()).await?;
		assert_eq!(resolved.model_id, third, "cache key pin takes precedence over session pin");
		assert_ne!(resolved.model_id, first);

		let session_only = GatewayProviderModel::resolve_inference_with_pin(&pool, &context, &setup.name, log.session.as_ref()).await?;
		assert_eq!(session_only.model_id, second, "session pin applies when no cache key is present");
		Ok(())
	}
}
