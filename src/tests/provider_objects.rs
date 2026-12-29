#[cfg(test)]
mod storage {
	use crate::tests::gateway::support::{TestResult, create_key, create_key_in_new_team, create_provider_model, create_team, create_user};
	use crate::tests::support::insert_user;
	use crate::types::{GatewayApiKey, GatewayAuthContext, GatewayCredential, ObjectKeeper, ObjectKind, ProviderJob, ProviderObject, is_finished};
	use sqlx::PgPool;
	use uuid::Uuid;

	async fn context(pool: &PgPool, token: &str) -> TestResult<GatewayAuthContext> {
		Ok(GatewayCredential::authenticate(pool, token).await?)
	}

	fn job() -> ProviderJob {
		ProviderJob {
			model: "m".to_owned(),
			metadata: Default::default(),
			estimated_cost: rust_decimal::Decimal::ONE,
			created: None,
			relayed: true,
		}
	}

	#[test]
	fn a_job_keeps_only_the_gateways_own_metadata() {
		let metadata = [("oxide_model_id", "m"), ("verbosity", "low\0")].map(|(name, value)| (name.to_owned(), value.to_owned())).into();
		assert_eq!(ProviderJob::kept_metadata(&metadata).into_keys().collect::<Vec<_>>(), ["oxide_model_id"]);
	}

	#[test]
	fn a_job_stays_watched_however_often_another_watch_is_tried() {
		use crate::types::provider_objects::Watched;
		let key = || (ObjectKind::Response, "resp_watched".to_owned(), Uuid::nil());
		let watched = Watched::start(key());
		assert!(watched.is_some());
		assert!(Watched::start(key()).is_none());
		assert!(Watched::start(key()).is_none());
		drop(watched);
		assert!(Watched::start(key()).is_some());
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_object_belongs_to_the_keys_of_one_user_in_one_team(pool: PgPool) -> TestResult {
		let owner = create_user(&pool).await?;
		let colleague = insert_user(&pool, "colleague").await?;
		let team = create_team(&pool, owner, "Shared", true).await?;
		sqlx::query("INSERT INTO team_members (team_id, user_id) VALUES ($1, $2)").bind(team).bind(colleague).execute(&pool).await?;
		let scopes = || serde_json::json!(["inference:write"]);
		let (key_id, own) = create_key(&pool, owner, team, scopes()).await?;
		let (_, second) = create_key(&pool, owner, team, scopes()).await?;
		let (_, elsewhere) = create_key_in_new_team(&pool, owner, scopes()).await?;
		let (_, colleagues) = create_key(&pool, colleague, team, scopes()).await?;
		let (provider_id, _) = create_provider_model(&pool, "Keeper", "m").await?;
		ProviderObject::insert(&pool, (ObjectKind::Response, "resp_1"), &provider_id, &key_id, None).await?;

		for (token, allowed) in [(&own, true), (&second, true), (&elsewhere, false), (&colleagues, false)] {
			let context = context(&pool, token).await?;
			let found = ProviderObject::find_for_key(&pool, &context, ObjectKind::Response, "resp_1").await?;
			assert_eq!(found.map(|object| object.provider_name), allowed.then(|| "Keeper".to_owned()));
			let keeper = if allowed { ObjectKeeper::Own(Some(provider_id)) } else { ObjectKeeper::SomeoneElses };
			assert_eq!(ProviderObject::keeper(&pool, &context, ObjectKind::Response, "resp_1").await?, keeper);
			assert!(ProviderObject::find_for_key(&pool, &context, ObjectKind::Conversation, "resp_1").await?.is_none());
			assert_eq!(ProviderObject::keeper(&pool, &context, ObjectKind::Response, "resp_unknown").await?, ObjectKeeper::Unknown);
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_rotated_key_keeps_its_objects_without_a_user(pool: PgPool) -> TestResult {
		let user = create_user(&pool).await?;
		let team = create_team(&pool, user, "Service", true).await?;
		let scopes = || serde_json::json!(["inference:write"]);
		let (key_id, old) = create_key(&pool, user, team, scopes()).await?;
		let (other_id, other) = create_key(&pool, user, team, scopes()).await?;
		let (_, _, new) = GatewayApiKey::rotate(&pool, &user, &key_id, Some(3600)).await?;
		sqlx::query("UPDATE gateway_api_keys SET user_id = NULL").execute(&pool).await?;
		let (provider_id, _) = create_provider_model(&pool, "Keeper", "m").await?;
		ProviderObject::insert(&pool, (ObjectKind::Conversation, "conv_1"), &provider_id, &key_id, None).await?;
		for (token, allowed) in [(&old, true), (&new, true), (&other, false)] {
			let context = context(&pool, token).await?;
			assert_eq!(ProviderObject::find_for_key(&pool, &context, ObjectKind::Conversation, "conv_1").await?.is_some(), allowed);
		}
		assert_ne!(key_id, other_id);
		Ok(())
	}

	#[test]
	fn only_known_endings_finish_a_job() {
		for (status, finished) in [("completed", true), ("failed", true), ("incomplete", true), ("cancelled", true), ("queued", false), ("paused", false)] {
			assert_eq!(is_finished(ObjectKind::Response, &serde_json::json!({"status": status})), finished, "{status}");
		}
		assert!(!is_finished(ObjectKind::Response, &serde_json::json!({})));
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn the_object_of_a_deleted_key_stays_someone_elses(pool: PgPool) -> TestResult {
		let user = create_user(&pool).await?;
		let scopes = || serde_json::json!(["inference:write"]);
		let (deleted, _) = create_key_in_new_team(&pool, user, scopes()).await?;
		let (_, other) = create_key_in_new_team(&pool, user, scopes()).await?;
		let (provider_id, _) = create_provider_model(&pool, "Keeper", "m").await?;
		ProviderObject::insert(&pool, (ObjectKind::Conversation, "conv_1"), &provider_id, &deleted, None).await?;
		sqlx::query("DELETE FROM gateway_api_keys WHERE id = $1").bind(deleted).execute(&pool).await?;
		let context = context(&pool, &other).await?;
		assert_eq!(ProviderObject::keeper(&pool, &context, ObjectKind::Conversation, "conv_1").await?, ObjectKeeper::SomeoneElses);
		sqlx::query("DELETE FROM providers WHERE id = $1").bind(provider_id).execute(&pool).await?;
		assert_eq!(ProviderObject::keeper(&pool, &context, ObjectKind::Conversation, "conv_1").await?, ObjectKeeper::SomeoneElses);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_job_follows_its_provider_and_the_end_of_its_stream(pool: PgPool) -> TestResult {
		let user = create_user(&pool).await?;
		let (key_id, _) = create_key_in_new_team(&pool, user, serde_json::json!(["inference:write"])).await?;
		let (provider_id, _) = create_provider_model(&pool, "Keeper", "m").await?;
		ProviderObject::insert(&pool, (ObjectKind::Response, "resp_job"), &provider_id, &key_id, Some(&job())).await?;
		let [open] = <[ProviderObject; 1]>::try_from(ProviderObject::unfinished(&pool).await?).map_err(|_| "one job")?;
		assert!(open.job.as_ref().is_some_and(|job| job.relayed));
		assert!(open.take_job(&pool).await?.is_some());
		assert!(!open.is_open(&pool).await?);
		ProviderObject::claim(&pool, (ObjectKind::Response, "resp_job"), &provider_id, &key_id, Some(&job())).await?;
		assert!(open.is_open(&pool).await?, "a new job under an ID used before is billed as well");
		open.end_relay(&pool).await?;
		sqlx::query("UPDATE providers SET name = 'Renamed' WHERE id = $1").bind(provider_id).execute(&pool).await?;
		assert_eq!(open.current_provider_name(&pool).await?.as_deref(), Some("Renamed"));
		assert!(open.take_job(&pool).await?.is_some_and(|job| !job.relayed));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_job_is_taken_once_and_old_responses_are_forgotten(pool: PgPool) -> TestResult {
		let user = create_user(&pool).await?;
		let (key_id, _) = create_key_in_new_team(&pool, user, serde_json::json!(["inference:write"])).await?;
		let (provider_id, _) = create_provider_model(&pool, "Keeper", "m").await?;
		let insert = |kind, id: &'static str, job: Option<ProviderJob>| {
			let pool = pool.clone();
			async move { ProviderObject::insert(&pool, (kind, id), &provider_id, &key_id, job.as_ref()).await }
		};
		insert(ObjectKind::Response, "resp_job", Some(job())).await?;
		insert(ObjectKind::Response, "resp_done", None).await?;
		insert(ObjectKind::Conversation, "conv_1", None).await?;
		let unfinished = ProviderObject::unfinished(&pool).await?;
		assert_eq!(unfinished.iter().map(|object| object.object_id.as_str()).collect::<Vec<_>>(), ["resp_job"]);
		assert_eq!(unfinished[0].take_job(&pool).await?.map(|job| job.model), Some("m".to_owned()));
		assert!(unfinished[0].take_job(&pool).await?.is_none());

		sqlx::query("UPDATE gateway_provider_objects SET created_at = NOW() - INTERVAL '31 days'").execute(&pool).await?;
		assert_eq!(ProviderObject::prune(&pool).await?, 2);
		let left: Vec<String> = sqlx::query_scalar("SELECT object_id FROM gateway_provider_objects").fetch_all(&pool).await?;
		assert_eq!(left, ["conv_1"]);
		Ok(())
	}

	#[test]
	fn requests_name_the_objects_they_continue() {
		use crate::types::continued_objects;
		assert!(continued_objects(None, None).is_empty());
		let conversation = serde_json::json!({"id": "conv_1"});
		assert_eq!(
			continued_objects(Some("resp_1"), Some(&conversation)),
			[(ObjectKind::Response, "resp_1".to_owned()), (ObjectKind::Conversation, "conv_1".to_owned())]
		);
		assert_eq!(continued_objects(None, Some(&serde_json::json!("conv_2"))), [(ObjectKind::Conversation, "conv_2".to_owned())]);
	}

	mod middleware {
		use super::*;
		use crate::tests::gateway::support::{job_state, model_ref};
		use crate::types::StoredResponsesMiddleware;
		use async_trait::async_trait;
		use futures_util::StreamExt;
		use omniference::middleware::{ChatStream, Middleware, RequestHandler};
		use omniference::stream::StreamEvent;
		use omniference::types::{ChatRequestIR, ProviderKind};
		use serde_json::{Value, json};
		use tokio_util::sync::CancellationToken;

		struct Answers(Vec<StreamEvent>);

		#[async_trait]
		impl RequestHandler for Answers {
			async fn handle(&self, _request: ChatRequestIR, _cancel: CancellationToken) -> anyhow::Result<ChatStream> {
				Ok(Box::new(futures_util::stream::iter(self.0.clone())))
			}
		}

		async fn send(pool: &PgPool, (key_id, provider_id, model_id): (Uuid, Uuid, Uuid), body: Value, answer: Value) -> TestResult {
			let usage = answer["usage"].is_object().then_some(StreamEvent::Tokens { input: 1, output: 1 });
			let events = [StreamEvent::OpenAIResponsesResponse { response: answer }].into_iter().chain(usage).chain([StreamEvent::Done]).collect();
			relay(pool, (key_id, provider_id, model_id), (ProviderKind::OpenAI, body), events).await
		}

		async fn relay(pool: &PgPool, (key_id, provider_id, model_id): (Uuid, Uuid, Uuid), (kind, body): (ProviderKind, Value), events: Vec<StreamEvent>) -> TestResult {
			let mut model = model_ref();
			model.provider.endpoint.kind = kind;
			model.provider.catalog_provider_slug = None;
			let metadata = [("oxide_api_key_id", key_id), ("oxide_provider_id", provider_id), ("oxide_model_id", model_id)];
			let request = ChatRequestIR {
				model,
				openai_responses_request: Some(Box::new(body)),
				metadata: metadata.into_iter().map(|(name, id)| (name.to_owned(), id.to_string())).collect(),
				..ChatRequestIR::default()
			};
			let stream = StoredResponsesMiddleware::new(job_state(pool.clone())).handle(request, CancellationToken::new(), &Answers(events.clone())).await?;
			let placeholders = events.iter().filter(|event| matches!(event, StreamEvent::Cost { .. })).count();
			assert_eq!(stream.count().await, events.len() - placeholders);
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn stored_responses_are_remembered_and_background_ones_stay_open(pool: PgPool) -> TestResult {
			crate::config::Config::init(&pool).await?;
			crate::i18n::I18n::init(&pool).await;
			let user = create_user(&pool).await?;
			let (key_id, _) = create_key_in_new_team(&pool, user, json!(["inference:write"])).await?;
			let (provider_id, model_id) = create_provider_model(&pool, "Keeper", "m").await?;
			assert_eq!(crate::types::PROVIDER_ID_METADATA_KEY, "oxide_provider_id");
			let ids = (key_id, provider_id, model_id);
			send(&pool, ids, json!({"input": "hi", "store": false}), json!({"id": "resp_unstored", "status": "completed"})).await?;
			send(&pool, ids, json!({"input": "hi"}), json!({"id": "resp_plain", "status": "completed"})).await?;
			send(&pool, ids, json!({"input": "hi", "background": true}), json!({"id": "resp_queued", "status": "queued"})).await?;
			send(&pool, ids, json!({"input": "hi", "background": true}), json!({"id": "resp_fast", "status": "completed", "usage": {}})).await?;
			send(&pool, ids, json!({"input": "hi", "background": true}), json!({"id": "resp_unread", "status": "completed"})).await?;
			let completed = json!({"type": "response.completed", "response": {"id": "resp_late_error", "status": "completed"}});
			let completed = StreamEvent::OpenAIResponsesEvent { event: Some("response.completed".to_owned()), data: completed };
			let error = StreamEvent::Error { code: "server_error".to_owned(), message: "late".to_owned() };
			relay(&pool, ids, (ProviderKind::OpenAI, json!({"input": "hi", "background": true})), vec![completed, StreamEvent::Tokens { input: 1, output: 1 }, error]).await?;

			let cost = StreamEvent::Cost { cost: omniference::stream::CostDetails { total: 0.0, prompt: None, completion: None, reasoning: None } };
			let queued = StreamEvent::OpenAIResponsesResponse { response: json!({"id": "resp_placeholder", "status": "queued"}) };
			relay(&pool, ids, (ProviderKind::OpenAI, json!({"input": "hi", "background": true})), vec![cost, queued, StreamEvent::Done]).await?;

			let failed = json!({"type": "response.failed", "response": {"id": "resp_stream_failed", "status": "failed"}});
			let event = StreamEvent::OpenAIResponsesEvent { event: Some("response.failed".to_owned()), data: failed };
			relay(&pool, ids, (ProviderKind::OpenAI, json!({"input": "hi", "background": true})), vec![event, StreamEvent::Done]).await?;
			let expected = [("resp_fast", false), ("resp_late_error", false), ("resp_placeholder", true), ("resp_plain", false), ("resp_queued", true), ("resp_stream_failed", true), ("resp_unread", true)].map(|(id, open)| (id.to_owned(), open));
			let mut rows: Vec<(String, bool)> = Vec::new();
			for _ in 0..50 {
				rows = sqlx::query_as("SELECT object_id, job IS NOT NULL FROM gateway_provider_objects ORDER BY object_id").fetch_all(&pool).await?;
				if rows == expected {
					break;
				}
				tokio::time::sleep(std::time::Duration::from_millis(20)).await;
			}
			assert_eq!(rows, expected);

			let queued = StreamEvent::OpenAIResponsesResponse { response: json!({"id": "resp_unpolled", "status": "queued"}) };
			let refused = relay(&pool, ids, (ProviderKind::OpenAICompat, json!({"input": "hi", "background": true})), vec![queued]).await;
			assert!(refused.is_err());
			Ok(())
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn usage_named_before_a_background_response_ends_is_not_recorded(pool: PgPool) -> TestResult {
			use crate::utils::omniference_cost::OxideCostQueue;
			use omniference::middleware::{MiddlewareChain, cost::CostMiddleware};
			crate::config::Config::init(&pool).await?;
			crate::i18n::I18n::init(&pool).await;
			let user = create_user(&pool).await?;
			let (key_id, _) = create_key_in_new_team(&pool, user, json!(["inference:write"])).await?;
			let (provider_id, model_id) = create_provider_model(&pool, "Keeper", "m").await?;
			let queue = OxideCostQueue::spawn(job_state(pool.clone()));
			let cost = std::sync::Arc::new(CostMiddleware::with_sink(std::sync::Arc::default(), queue.clone()));
			let named = StreamEvent::Cost { cost: omniference::stream::CostDetails { total: 0.5, prompt: None, completion: None, reasoning: None } };
			for (status, taken) in [("queued", 9), ("queued", 2), ("completed", 9), ("completed", 2)] {
				let mut model = model_ref();
				model.provider.endpoint.kind = ProviderKind::OpenAI;
				model.provider.catalog_provider_slug = None;
				let metadata = [("oxide_user_id", user), ("oxide_api_key_id", key_id), ("oxide_provider_id", provider_id), ("oxide_model_id", model_id)];
				let request = ChatRequestIR {
					model,
					openai_responses_request: Some(Box::new(json!({"input": "hi", "background": true}))),
					metadata: metadata.into_iter().map(|(name, id)| (name.to_owned(), id.to_string())).collect(),
					..ChatRequestIR::default()
				};
				let response = StreamEvent::OpenAIResponsesResponse { response: json!({"id": format!("resp_{status}_{taken}"), "status": status}) };
				let events = vec![named.clone(), StreamEvent::Tokens { input: 0, output: 0 }, response, StreamEvent::Done];
				let chain = MiddlewareChain::new(cost.clone(), std::sync::Arc::new(Answers(events)));
				let stream = StoredResponsesMiddleware::new(job_state(pool.clone())).handle(request, CancellationToken::new(), &chain).await?;
				stream.take(taken).count().await;
			}
			queue.shutdown().await;
			let recorded: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM usage_events").fetch_one(&pool).await?;
			assert_eq!(recorded, 2, "only the completed responses are recorded, also when the client leaves early");
			Ok(())
		}
	}
}

#[cfg(test)]
mod videos {
	use crate::types::provider_objects::{BilledVideo, billed_video};
	use crate::types::ProviderJob;
	use crate::types::models::PriceSheet;
	use omniference::types::VideoJob;
	use serde_json::{Value, json};

	/// The requested fields and cost a video ends up with, or the tokens it is billed by.
	fn billed(sheet: Value, requested: Value, finished: Value) -> Result<(Value, Option<f64>), Box<dyn std::error::Error>> {
		let created = VideoJob { id: "v".to_owned(), raw: json!({"id": "v", "status": "queued"}), provider_cost: None, requested: requested.as_object().cloned().unwrap_or_default() };
		let job = ProviderJob { model: "m".to_owned(), metadata: Default::default(), estimated_cost: 7.into(), created: None, relayed: false };
		let pricing = serde_json::from_value::<PriceSheet>(sheet)?.to_engine();
		Ok(match billed_video((&job, &created), &finished, pricing.as_ref(), false) {
			BilledVideo::Tokens(video) => (video, None),
			BilledVideo::Length(created, finished) => {
				assert_eq!(finished["id"], "v");
				(Value::Object(created.requested), created.provider_cost)
			}
		})
	}

	#[test]
	fn a_video_is_billed_by_what_was_reserved_where_nobody_says_more() -> Result<(), Box<dyn std::error::Error>> {
		let listed = json!({"input": 0, "output": 0, "video_rates": [{"resolution": "720p", "per_second": 0.1}, {"resolution": "1080p", "per_second": 0.2}]});
		let assumed = json!({"seconds": 8, "resolution": "720p", "generate_audio": true});
		assert_eq!(billed(listed.clone(), json!({}), json!({"id": "other", "status": "completed"}))?, (assumed, None));
		let (requested, cost) = billed(listed.clone(), json!({"generate_audio": false}), json!({"id": "v", "size": "1920x1080", "seconds": "4"}))?;
		assert_eq!((requested, cost), (json!({"generate_audio": false}), None), "the reply names a video the list knows");
		assert_eq!(billed(listed, json!({"seconds": 4}), json!({"id": "v", "resolution": "4k"}))?.1, Some(7.0), "the list leaves it out");
		Ok(())
	}

	#[test]
	fn a_video_with_only_token_prices_is_billed_by_its_tokens() -> Result<(), Box<dyn std::error::Error>> {
		let tokens = json!({"input": 1.0, "output": 2.0});
		for usage in [json!({"output_tokens": 9}), json!({"completion_tokens": 9.0}), json!({"prompt_tokens": "1", "total_tokens": "10"})] {
			let (video, _) = billed(tokens.clone(), json!({"service_tier": "priority"}), json!({"id": "v", "status": "completed", "usage": usage}))?;
			assert_eq!((&video["usage"]["output_tokens"], &video["service_tier"]), (&json!(9), &json!("priority")));
		}
		let (failed, _) = billed(tokens.clone(), json!({}), json!({"id": "v", "status": "failed", "usage": {"output_tokens": 9}}))?;
		assert_eq!(failed["usage"], Value::Null, "a failed video is free");
		let (requested, cost) = billed(tokens, json!({}), json!({"id": "v", "status": "completed"}))?;
		assert_eq!((requested["seconds"].clone(), cost), (json!(8), None));
		Ok(())
	}
}
