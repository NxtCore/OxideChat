#[cfg(test)]
mod reported_cost {
	use crate::types::providers::{ProviderReportedCost, ReportedCostUnit};
	use omniference::reported_cost::{CostSource, CostUnit};
	use rust_decimal::Decimal;
	use serde_json::json;
	use std::collections::HashMap;
	use std::str::FromStr;

	fn cost(value: serde_json::Value) -> ProviderReportedCost {
		serde_json::from_value(value).unwrap_or(ProviderReportedCost {
			unit: ReportedCostUnit::Usd,
			currency: None,
			usd_per_credit: None,
			source: Some("invalid source".to_string()),
			scale: None,
		})
	}

	#[test]
	fn each_unit_requires_what_it_converts_with() {
		assert!(cost(json!({"unit": "usd"})).is_valid());
		assert!(cost(json!({"unit": "currency", "currency": "EUR"})).is_valid());
		assert!(!cost(json!({"unit": "currency"})).is_valid());
		assert!(!cost(json!({"unit": "currency", "currency": "eur"})).is_valid());
		assert!(!cost(json!({"unit": "currency", "currency": "EURO"})).is_valid());
		assert!(cost(json!({"unit": "credits", "usd_per_credit": "0.0001"})).is_valid());
		assert!(!cost(json!({"unit": "credits", "usd_per_credit": "0"})).is_valid());
		assert!(!cost(json!({"unit": "credits"})).is_valid());
	}

	#[test]
	fn sources_are_body_paths_or_headers() {
		for source in ["usage.cost", "usage.cost.total_cost", "x_nanogpt_pricing.cost", "header:x-litellm-response-cost"] {
			assert!(cost(json!({"unit": "usd", "source": source})).is_valid(), "{source}");
		}
		for source in ["", "usage..cost", ".cost", "header:", "header:x cost", "usage.cost[0]", &"a".repeat(201)] {
			assert!(!cost(json!({"unit": "usd", "source": source})).is_valid(), "{source}");
		}
	}

	#[test]
	fn a_scale_must_be_positive_and_reaches_omniference() {
		let rates = HashMap::from([("EUR".to_string(), Decimal::from_str("1.1").unwrap_or_default())]);
		let cortecs = cost(json!({"unit": "currency", "currency": "EUR", "scale": "0.000001"}));
		assert!(cortecs.is_valid());
		assert_eq!(cortecs.to_omniference(&rates).and_then(|config| config.scale), Some(0.000001));
		assert!(!cost(json!({"unit": "usd", "scale": "0"})).is_valid());
		assert!(!cost(json!({"unit": "usd", "scale": "-1"})).is_valid());
		assert_eq!(cost(json!({"unit": "usd"})).to_omniference(&rates).and_then(|config| config.scale), None);
	}

	#[test]
	fn the_omniference_config_converts_units_and_sources() {
		let rates = HashMap::from([("EUR".to_string(), Decimal::from_str("1.08").unwrap_or_default())]);

		let eur = cost(json!({"unit": "currency", "currency": "EUR", "source": "header:x-cost"})).to_omniference(&rates);
		let eur = eur.unwrap_or_else(|| panic!("EUR has a rate"));
		assert_eq!(eur.unit, CostUnit::Currency { code: "EUR".to_string(), usd_per_unit: 1.08 });
		assert_eq!(eur.source, Some(CostSource::Header { name: "x-cost".to_string() }));

		let credits = cost(json!({"unit": "credits", "usd_per_credit": "0.0001", "source": "usage.cost"})).to_omniference(&rates);
		let credits = credits.unwrap_or_else(|| panic!("credits have a value"));
		assert_eq!(credits.unit, CostUnit::Credits { usd_per_credit: 0.0001 });
		assert_eq!(credits.source, Some(CostSource::Body { path: "usage.cost".to_string() }));

		let usd = cost(json!({"unit": "usd"})).to_omniference(&rates).unwrap_or_else(|| panic!("usd needs nothing"));
		assert_eq!(usd.source, None);
		assert!(cost(json!({"unit": "currency", "currency": "CHF"})).to_omniference(&rates).is_none());
	}
}

#[cfg(test)]
mod storage {
	use crate::tests::gateway::support::{TestResult, create_provider_model};
	use crate::types::providers::{Provider, ProviderReportedCost, ProviderResponse};
	use crate::types::AppError;
	use crate::utils::response::ErrorCode;
	use serde_json::json;
	use sqlx::PgPool;

	#[sqlx::test(migrations = "./migrations")]
	async fn reported_cost_is_saved_returned_and_cleared(pool: PgPool) -> TestResult {
		let (provider_id, _) = create_provider_model(&pool, "Cortecs", "cortecs-model").await?;
		assert!(!Provider::any_reports_cost_in_currency(&pool).await?);

		let config: ProviderReportedCost = serde_json::from_value(json!({"unit": "currency", "currency": "EUR"}))?;
		let saved = Provider::set_reported_cost(&pool, &provider_id, Some(&config)).await?.ok_or("provider missing")?;
		let response: ProviderResponse = saved.into();
		assert_eq!(response.reported_cost, Some(config));
		assert!(Provider::any_reports_cost_in_currency(&pool).await?);
		let reloaded = Provider::find_for_admin(&pool, &provider_id).await?.ok_or("provider missing")?;
		assert!(reloaded.reported_cost.is_some());

		let cleared = Provider::set_reported_cost(&pool, &provider_id, None).await?.ok_or("provider missing")?;
		assert!(cleared.reported_cost.is_none());
		assert!(!Provider::any_reports_cost_in_currency(&pool).await?);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn the_pricing_region_is_saved_and_reaches_omniference(pool: PgPool) -> TestResult {
		use crate::types::providers::ProviderPatch;
		let (provider_id, _) = create_provider_model(&pool, "Azure", "gpt-5").await?;
		let patch = ProviderPatch { vendor: Some(Some("openai")), region: Some(Some("eu")), ..Default::default() };
		let saved = Provider::patch_system(&pool, &provider_id, &patch).await?.ok_or("provider missing")?;
		assert_eq!(saved.region.as_deref(), Some("eu"));
		assert_eq!(crate::ai::provider_to_config(&saved)?.endpoint.options.region.as_deref(), Some("eu"));

		let untouched = Provider::patch_system(&pool, &provider_id, &ProviderPatch { name: Some("Azure EU"), ..Default::default() }).await?.ok_or("provider missing")?;
		assert_eq!(untouched.region.as_deref(), Some("eu"), "a patch without a region keeps it");
		let unpriced = ProviderPatch { vendor: Some(Some("mistral")), ..Default::default() };
		assert!(matches!(Provider::patch_system(&pool, &provider_id, &unpriced).await, Err(AppError::Code(ErrorCode::ValidationFailed))), "a vendor without regional prices keeps no region");
		let us_only = ProviderPatch { vendor: Some(Some("anthropic")), ..Default::default() };
		assert!(matches!(Provider::patch_system(&pool, &provider_id, &us_only).await, Err(AppError::Code(ErrorCode::ValidationFailed))), "Anthropic prices only US processing apart");
		let cleared = Provider::patch_system(&pool, &provider_id, &ProviderPatch { region: Some(None), ..Default::default() }).await?.ok_or("provider missing")?;
		assert!(cleared.region.is_none());
		Ok(())
	}
}

#[cfg(test)]
mod custom_paths {
	use crate::types::providers::{ProviderPaths, valid_paths};

	fn paths(usual: &str, custom: &str) -> ProviderPaths {
		ProviderPaths::from([(usual.to_string(), custom.to_string())])
	}

	#[test]
	fn only_plain_paths_are_accepted() {
		assert!(valid_paths(&ProviderPaths::new()));
		assert!(valid_paths(&paths("/v1/responses", "/openai/v1/responses")));
		assert!(!valid_paths(&paths("/v1/responses", "https://evil.example/v1/responses")));
		assert!(!valid_paths(&paths("/v1/responses", "/v1/responses?key=1")));
		assert!(!valid_paths(&paths("/v1/responses", "/v1/res ponses")));
		assert!(!valid_paths(&paths("v1/responses", "/openai/v1/responses")));
	}
}

#[cfg(test)]
mod secret_redirect {
	use crate::types::providers::rows::ProviderCredentials;
	use serde_json::json;

	fn provider(api_key: Option<&str>, headers: serde_json::Value) -> ProviderCredentials {
		ProviderCredentials {
			kind: crate::types::providers::ProviderKind::Openai,
			base_url: "https://api.example.com/v1".to_string(),
			paths: sqlx::types::Json(crate::types::providers::ProviderPaths::new()),
			api_key: api_key.map(str::to_string),
			extra_headers: Some(headers),
			google_auth: false,
			aws_region: None,
			aws_credentials: None,
		}
	}

	#[test]
	fn a_new_host_must_come_with_a_new_key() {
		let stored = provider(Some("oxide:v1:ciphertext"), json!({}));
		assert!(stored.redirects_secrets(Some("https://evil.example/v1"), false, None, false));
		assert!(stored.redirects_secrets(Some("http://api.example.com/v1"), false, None, false));
		assert!(!stored.redirects_secrets(Some("https://evil.example/v1"), true, None, false));
		assert!(!stored.redirects_secrets(Some("https://api.example.com/v2"), false, None, false));
		assert!(!stored.redirects_secrets(None, false, None, false));
		assert!(!provider(None, json!({})).redirects_secrets(Some("https://evil.example/v1"), false, None, false));
	}

	#[test]
	fn a_new_host_must_not_keep_stored_headers() {
		let stored = provider(None, json!({"X-Token": "oxide:v1:ciphertext"}));
		assert!(stored.redirects_secrets(Some("https://evil.example/v1"), true, None, false));
		assert!(stored.redirects_secrets(Some("https://evil.example/v1"), true, Some(&json!({"X-Token": "***"})), false));
		assert!(!stored.redirects_secrets(Some("https://evil.example/v1"), true, Some(&json!({"X-Token": "retyped"})), false));
		assert!(!stored.redirects_secrets(Some("https://evil.example/v1"), true, Some(&json!({})), false));
	}
}

#[cfg(test)]
mod chat_protocol {
	use crate::types::providers::{Protocol, ProviderKind, RouteResponse};

	#[test]
	fn a_chat_protocol_replaces_the_kinds_in_the_listed_routes() {
		let route = |chat_protocol, inbound| {
			RouteResponse::all(&ProviderKind::OpenaiCompat, None, &[], chat_protocol, "chat").into_iter().find(|route| route.inbound == inbound).map(|route| (route.outbound, route.native))
		};
		assert_eq!(route(None, Protocol::Chat), Some((Some(Protocol::Chat), true)));
		assert_eq!(route(None, Protocol::Responses), Some((Some(Protocol::Chat), false)));
		assert_eq!(route(Some(Protocol::Responses), Protocol::Chat), Some((Some(Protocol::Responses), false)));
		assert_eq!(route(Some(Protocol::Responses), Protocol::Responses), Some((Some(Protocol::Responses), true)));
		assert_eq!(route(Some(Protocol::Embeddings), Protocol::Chat), Some((Some(Protocol::Chat), true)));
		assert!(!Protocol::Embeddings.is_chat());
	}

	#[test]
	fn a_bedrock_model_with_messages_serves_messages_natively() {
		let route = |chat_protocol, inbound| {
			RouteResponse::all(&ProviderKind::Bedrock, None, &[], chat_protocol, "chat").into_iter().find(|route| route.inbound == inbound).map(|route| (route.outbound, route.native))
		};
		assert_eq!(route(Some(Protocol::Messages), Protocol::Messages), Some((Some(Protocol::Messages), true)));
		assert_eq!(route(Some(Protocol::Messages), Protocol::Chat), Some((Some(Protocol::Messages), false)));
		assert_ne!(route(None, Protocol::Messages), Some((Some(Protocol::Messages), true)));
	}
}

#[cfg(test)]
mod cloud_settings {
	use crate::types::providers::{FixedModel, google_auth_allowed, valid_models, valid_region, valid_vendor};
	use serde_json::json;

	fn model(id: &str, alias: Option<&str>) -> FixedModel {
		FixedModel {
			id: id.to_string(),
			alias: alias.map(str::to_string),
			capabilities: Vec::new(),
			input_modalities: Vec::new(),
			output_modalities: Vec::new(),
			chat_protocol: None,
		}
	}

	#[test]
	fn a_fixed_model_list_needs_unique_ids_and_names() {
		assert!(valid_models(&[model("zai-org/glm-5.2-maas", Some("glm")), model("claude-sonnet-4-6@default", None)]));
		assert!(valid_models(&[model("a", Some("b")), model("b", Some("a"))]));
		assert!(!valid_models(&[]));
		assert!(!valid_models(&[model("a", None), model("a", Some("other"))]));
		assert!(!valid_models(&[model("a", Some("Glm")), model("b", Some("glm"))]));
		assert!(!valid_models(&[model(" a", None)]));
		assert!(!valid_models(&[model("a", Some(""))]));
		assert!(!valid_models(&[model("Presets/x", None)]));
		assert!(valid_models(&[model(&"m".repeat(150), None)]));
		assert!(!valid_models(&[model(&"m".repeat(151), None)]));
	}

	#[test]
	fn a_fixed_alias_is_priced_and_sent_as_its_upstream_id() {
		use crate::types::models::PricedModel;
		use crate::types::providers::{ProviderKind, upstream_model_id};
		let models = [model("gpt-5", Some("friendly"))];
		assert_eq!(upstream_model_id(Some(&models), "friendly"), "gpt-5");
		assert_eq!(upstream_model_id(Some(&models), "gpt-5"), "gpt-5");
		assert_eq!(upstream_model_id(None, "friendly"), "friendly");
		let priced = PricedModel { provider_name: "house", provider_kind: &ProviderKind::OpenaiCompat, vendor: Some("openai"), region: Some("eu"), models: Some(&models), model_id: "house/friendly" };
		let provider = priced.stored_provider();
		let mut stored = crate::types::providers::Provider {
			id: uuid::Uuid::nil(),
			owner_id: None,
			kind: ProviderKind::OpenaiCompat,
			name: "House".into(),
			base_url: String::new(),
			api_key: None,
			extra_headers: sqlx::types::Json(serde_json::Value::Null),
			is_enabled: true,
			reported_cost: None,
			protocols: sqlx::types::Json(Vec::new()),
			paths: sqlx::types::Json(Default::default()),
			chat_protocol: None,
			vendor: None,
			models: Some(sqlx::types::Json(models.to_vec())),
			google_auth: false,
			region: None,
			aws_region: None,
			aws_credentials: None,
			created_at: chrono::Utc::now(),
			updated_at: chrono::Utc::now(),
		};
		assert_eq!(stored.fixed_upstream_id("house/friendly"), Some("gpt-5"));
		stored.name = "Research/EU".into();
		assert_eq!(stored.fixed_upstream_id("research/eu/friendly"), Some("gpt-5"));
		assert_eq!(stored.fixed_upstream_id("research/friendly"), Some("research/friendly"));
		stored.models = None;
		assert_eq!(stored.fixed_upstream_id("house/friendly"), None);
		assert_eq!(provider.catalog_provider_slug.as_deref(), Some("openai"));
		assert_eq!(provider.endpoint.options.region.as_deref(), Some("eu"));
		assert_eq!(provider.endpoint.options.models.map(|models| models[0].id.clone()).as_deref(), Some("gpt-5"));
	}

	#[test]
	fn a_fixed_model_list_reads_omniference_codes_only() {
		let parsed: FixedModel = serde_json::from_value(json!({"id": "m", "capabilities": ["TOOLS"], "input_modalities": ["IMAGE"]})).unwrap_or_else(|_| model("bad", None));
		assert_eq!(parsed.id, "m");
		assert!(serde_json::from_value::<FixedModel>(json!({"id": "m", "capabilities": ["FLYING"]})).is_err());
		assert!(serde_json::from_value::<FixedModel>(json!({"id": "m", "extra": true})).is_err());
	}

	#[test]
	fn a_pricing_region_is_one_omniference_prices_by() {
		assert!(valid_region(None, None));
		assert!(valid_region(Some("global"), Some("cortecs")));
		assert!(valid_region(Some("eu"), Some("openai")));
		assert!(valid_region(Some("apac"), Some("google-vertex")));
		assert!(valid_region(Some("us"), Some("anthropic")));
		assert!(!valid_region(Some("eu"), Some("anthropic")));
		assert!(!valid_region(Some("eu"), Some("cortecs")));
		assert!(!valid_region(Some("eu"), None));
		assert!(!valid_region(Some("EU"), Some("openai")));
		assert!(!valid_region(Some("eu-west-1"), Some("openai")));
		assert_eq!(crate::ai::priced_vendor(&crate::types::providers::ProviderKind::OpenaiCompat, "https://contoso.openai.azure.com/openai", None).as_deref(), Some("azure"));
	}

	#[test]
	fn a_vendor_is_a_lowercase_slug() {
		assert!(valid_vendor("amazon-bedrock"));
		assert!(valid_vendor("google-vertex"));
		assert!(!valid_vendor(""));
		assert!(!valid_vendor("Azure"));
		assert!(!valid_vendor("-azure"));
		assert!(!valid_vendor("a/b"));
		assert!(!valid_vendor(&"a".repeat(65)));
	}

	#[test]
	fn google_credentials_only_go_to_google_cloud_hosts() {
		let none = json!({});
		assert!(google_auth_allowed("https://aiplatform.googleapis.com", &none));
		assert!(google_auth_allowed("https://us-east5-aiplatform.googleapis.com/v1/projects/p/locations/us-east5", &none));
		assert!(google_auth_allowed("https://claude.googleapis.com/v1/projects/p/locations/global/workspaces/wrkspc_1/invoke", &none));
		assert!(google_auth_allowed("https://1.us-west1-2.prediction.vertexai.goog", &none));
		assert!(!google_auth_allowed("http://aiplatform.googleapis.com", &none));
		assert!(!google_auth_allowed("https://googleapis.com.evil.example", &none));
		assert!(!google_auth_allowed("https://evilgoogleapis.com", &none));
		assert!(!google_auth_allowed("https://aiplatform.googleapis.com", &json!({"Authorization": "Bearer x"})));
		assert!(!google_auth_allowed("https://aiplatform.googleapis.com", &json!({"x-goog-api-key": "x"})));
		assert!(google_auth_allowed("https://aiplatform.googleapis.com", &json!({"x-trace": "1"})));
	}
}

#[cfg(test)]
mod bedrock {
	use crate::ai::{endpoint_options, provider_to_config};
	use crate::tests::gateway::support::TestResult;
	use crate::types::AppError;
	use crate::types::providers::{AwsRequest, CreateProviderRequest, FixedModel, OmniProviderKind, Protocol, Provider, ProviderKind, ProviderPatch, ProviderResponse, valid_aws, valid_models};
	use crate::utils::response::ErrorCode;
	use serde_json::json;
	use sqlx::PgPool;

	const URL: &str = "https://bedrock-runtime.eu-central-1.amazonaws.com";

	fn aws(region: &str) -> AwsRequest {
		AwsRequest { region: region.to_string(), access_key_id: "AKIA".to_string(), secret_access_key: "secret".to_string() }
	}

	fn create(kind: &str, with_aws: bool) -> Result<CreateProviderRequest, serde_json::Error> {
		let aws = with_aws.then(|| json!({"region": "eu-central-1", "access_key_id": "AKIA", "secret_access_key": "secret"}));
		serde_json::from_value(json!({"kind": kind, "name": "Bedrock", "base_url": URL, "aws": aws}))
	}

	#[test]
	fn bedrock_maps_to_the_omniference_kind() {
		assert_eq!(ProviderKind::Bedrock.to_omni_kind(), OmniProviderKind::Bedrock);
		assert_eq!(serde_json::to_value(ProviderKind::Bedrock).ok(), Some(json!("BEDROCK")));
		assert!(ProviderKind::ALL.contains(&ProviderKind::Bedrock));
		assert_eq!(ProviderKind::Bedrock.catalog_slug(), None);
	}

	#[test]
	fn aws_credentials_need_bedrock_no_google_auth_and_a_plain_region() {
		let ok = aws("eu-central-1");
		assert!(valid_aws(&ProviderKind::Bedrock, false, URL, Some(&ok)));
		assert!(valid_aws(&ProviderKind::Openai, false, URL, None));
		assert!(!valid_aws(&ProviderKind::Openai, false, URL, Some(&ok)));
		assert!(!valid_aws(&ProviderKind::Bedrock, true, URL, Some(&ok)));
		for region in ["", "US-east-1", "us east", "us_east", "../x"] {
			assert!(!valid_aws(&ProviderKind::Bedrock, false, URL, Some(&aws(region))), "{region}");
		}
		assert!(!valid_aws(&ProviderKind::Bedrock, false, URL, Some(&aws("us-east-1"))));
		assert!(valid_aws(&ProviderKind::Bedrock, false, "https://bedrock.example.com", Some(&aws("us-east-1"))));
		let blank = AwsRequest { secret_access_key: " ".to_string(), ..aws("us-east-1") };
		assert!(!blank.is_valid());
	}

	#[test]
	fn a_fixed_model_chat_protocol_reaches_omniference_and_must_be_a_chat_protocol() {
		let mut model: FixedModel = serde_json::from_value(json!({"id": "anthropic.claude", "chat_protocol": "messages"})).unwrap_or_else(|_| panic!("model"));
		assert_eq!(model.to_omni().chat_protocol, Some(omniference::types::Protocol::Messages));
		assert!(valid_models(std::slice::from_ref(&model)));
		model.chat_protocol = Some(Protocol::Embeddings);
		assert!(!valid_models(&[model]));
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn stored_aws_credentials_reach_the_endpoint_options_and_never_the_response(pool: PgPool) -> TestResult {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		let request = create("BEDROCK", true)?;
		let provider = Provider::create_system(&pool, &request, URL, None).await?;
		assert_ne!(provider.aws_credentials.as_deref(), Some("secret"));
		let aws = provider_to_config(&provider)?.endpoint.options.aws.ok_or("aws missing")?;
		assert_eq!((aws.region.as_str(), aws.access_key_id.as_str(), aws.secret_access_key.as_str(), aws.session_token), ("eu-central-1", "AKIA", "secret", None));
		assert!(endpoint_options(None, false, None)?.aws.is_none());
		let response = serde_json::to_value(ProviderResponse::from(provider))?;
		assert_eq!(response["aws"], json!({"region": "eu-central-1"}));
		assert!(!response.to_string().contains("secret"));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_new_host_needs_the_aws_credentials_again_and_null_removes_them(pool: PgPool) -> TestResult {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		let provider = Provider::create_system(&pool, &create("BEDROCK", true)?, URL, None).await?;
		let moved = "https://bedrock-runtime.us-east-1.amazonaws.com";
		let keep = ProviderPatch { base_url: Some(moved), ..Default::default() };
		assert!(matches!(Provider::patch_system(&pool, &provider.id, &keep).await, Err(AppError::Code(ErrorCode::SecretRequiredForNewHost))));

		let keys = aws("us-east-1").encrypted_keys()?;
		let resent = ProviderPatch { base_url: Some(moved), aws: Some(Some(("us-east-1", &keys))), ..Default::default() };
		let updated = Provider::patch_system(&pool, &provider.id, &resent).await?.ok_or("provider missing")?;
		assert_eq!(updated.aws_region.as_deref(), Some("us-east-1"));
		assert_eq!(provider_to_config(&updated)?.endpoint.options.aws.map(|aws| aws.region).as_deref(), Some("us-east-1"));

		let removed = ProviderPatch { base_url: Some(URL), aws: Some(None), ..Default::default() };
		let updated = Provider::patch_system(&pool, &provider.id, &removed).await?.ok_or("provider missing")?;
		assert!(updated.aws_region.is_none() && updated.aws_credentials.is_none());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn switching_to_aws_credentials_drops_the_api_key_so_a_new_host_only_needs_new_keys(pool: PgPool) -> TestResult {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		let provider = Provider::create_system(&pool, &create("BEDROCK", false)?, URL, Some("encrypted-key")).await?;
		let keys = aws("eu-central-1").encrypted_keys()?;
		let switched = ProviderPatch { aws: Some(Some(("eu-central-1", &keys))), ..Default::default() };
		let updated = Provider::patch_system(&pool, &provider.id, &switched).await?.ok_or("provider missing")?;
		assert!(updated.api_key.is_none());

		let moved = "https://bedrock-runtime.us-east-1.amazonaws.com";
		let keys = aws("us-east-1").encrypted_keys()?;
		let resent = ProviderPatch { base_url: Some(moved), aws: Some(Some(("us-east-1", &keys))), ..Default::default() };
		assert!(Provider::patch_system(&pool, &provider.id, &resent).await?.is_some());
		Ok(())
	}

	#[test]
	fn an_unset_fixed_model_chat_protocol_is_left_out_of_json() -> Result<(), serde_json::Error> {
		let model: FixedModel = serde_json::from_value(json!({"id": "nova"}))?;
		assert!(serde_json::to_value(&model)?.get("chat_protocol").is_none());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_update_cannot_put_aws_credentials_on_another_kind_or_beside_google_auth(pool: PgPool) -> TestResult {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		let provider = Provider::create_system(&pool, &create("OPENAI", false)?, "https://api.openai.com", None).await?;
		let keys = aws("us-east-1").encrypted_keys()?;
		let patch = ProviderPatch { aws: Some(Some(("us-east-1", &keys))), ..Default::default() };
		assert!(matches!(Provider::patch_system(&pool, &provider.id, &patch).await, Err(AppError::Code(ErrorCode::ValidationFailed))));

		let bedrock = Provider::create_system(&pool, &create("BEDROCK", true)?, URL, None).await?;
		let patch = ProviderPatch { google_auth: Some(true), ..Default::default() };
		assert!(matches!(Provider::patch_system(&pool, &bedrock.id, &patch).await, Err(AppError::Code(ErrorCode::ValidationFailed))));
		let patch = ProviderPatch { kind: Some(&ProviderKind::Openai), ..Default::default() };
		assert!(matches!(Provider::patch_system(&pool, &bedrock.id, &patch).await, Err(AppError::Code(ErrorCode::ValidationFailed))));
		let patch = ProviderPatch { api_key: Some(Some("encrypted-key")), ..Default::default() };
		assert!(matches!(Provider::patch_system(&pool, &bedrock.id, &patch).await, Err(AppError::Code(ErrorCode::ValidationFailed))));
		let patch = ProviderPatch { aws: Some(Some(("us-east-1", &keys))), ..Default::default() };
		assert!(matches!(Provider::patch_system(&pool, &bedrock.id, &patch).await, Err(AppError::Code(ErrorCode::ValidationFailed))));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn provider_response_sync_field_is_optional_and_reload_and_sync_captures_failures(pool: PgPool) -> TestResult {
		use crate::types::providers::{ProviderResponse, SyncProviderResponse};
		let disabled = Provider::create_system(&pool, &create("OPENAI_COMPAT", false)?, "http://127.0.0.1:1", None).await?;
		let disabled = Provider::patch_system(&pool, &disabled.id, &ProviderPatch { is_enabled: Some(false), ..Default::default() }).await?.ok_or("disabled provider missing")?;
		let disabled_sync = disabled.reload_and_sync(&pool).await;
		assert!(disabled_sync.is_none());
		let plain_json = serde_json::to_value(ProviderResponse::from(disabled).with_sync(disabled_sync))?;
		assert!(plain_json.get("sync").is_none());

		let enabled = Provider::create_system(&pool, &create("OPENAI_COMPAT", false)?, "http://127.0.0.1:1", None).await?;
		let failed_sync = enabled.reload_and_sync(&pool).await.ok_or("expected sync outcome for enabled provider")?;
		assert!(!failed_sync.success);
		assert!(!failed_sync.message.is_empty());

		let with_sync_json = serde_json::to_value(ProviderResponse::from(enabled).with_sync(Some(SyncProviderResponse {
			success: false,
			models_added: 0,
			models_updated: 0,
			models_removed: 0,
			message: failed_sync.message.clone(),
		})))?;
		assert_eq!(with_sync_json["sync"]["success"], json!(false));
		assert_eq!(with_sync_json["sync"]["message"], json!(failed_sync.message));
		Ok(())
	}
}
