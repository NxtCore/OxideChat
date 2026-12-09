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
	use crate::types::providers::{Provider, ProviderKind};
	use serde_json::json;
	use sqlx::types::Json;
	use uuid::Uuid;

	fn provider(api_key: Option<&str>, headers: serde_json::Value) -> Provider {
		Provider {
			id: Uuid::new_v4(),
			owner_id: None,
			kind: ProviderKind::Openai,
			name: "Upstream".to_string(),
			base_url: "https://api.example.com/v1".to_string(),
			api_key: api_key.map(str::to_string),
			extra_headers: Json(headers),
			is_enabled: true,
			reported_cost: None,
			protocols: Json(Vec::new()),
			paths: Json(Default::default()),
			chat_protocol: None,
			created_at: chrono::Utc::now(),
			updated_at: chrono::Utc::now(),
		}
	}

	#[test]
	fn a_new_host_must_come_with_a_new_key() {
		let stored = provider(Some("oxide:v1:ciphertext"), json!({}));
		assert!(stored.redirects_secrets(Some("https://evil.example/v1"), false, None));
		assert!(stored.redirects_secrets(Some("http://api.example.com/v1"), false, None));
		assert!(!stored.redirects_secrets(Some("https://evil.example/v1"), true, None));
		assert!(!stored.redirects_secrets(Some("https://api.example.com/v2"), false, None));
		assert!(!stored.redirects_secrets(None, false, None));
		assert!(!provider(None, json!({})).redirects_secrets(Some("https://evil.example/v1"), false, None));
	}

	#[test]
	fn a_new_host_must_not_keep_stored_headers() {
		let stored = provider(None, json!({"X-Token": "oxide:v1:ciphertext"}));
		assert!(stored.redirects_secrets(Some("https://evil.example/v1"), true, None));
		assert!(stored.redirects_secrets(Some("https://evil.example/v1"), true, Some(&json!({"X-Token": "***"}))));
		assert!(!stored.redirects_secrets(Some("https://evil.example/v1"), true, Some(&json!({"X-Token": "retyped"}))));
		assert!(!stored.redirects_secrets(Some("https://evil.example/v1"), true, Some(&json!({}))));
	}
}

#[cfg(test)]
mod chat_protocol {
	use crate::types::providers::{Protocol, ProviderKind, RouteResponse};

	#[test]
	fn a_chat_protocol_replaces_the_kinds_in_the_listed_routes() {
		let route = |chat_protocol, inbound| {
			RouteResponse::all(&ProviderKind::OpenaiCompat, &[], chat_protocol, "chat").into_iter().find(|route| route.inbound == inbound).map(|route| (route.outbound, route.native))
		};
		assert_eq!(route(None, Protocol::Chat), Some((Some(Protocol::Chat), true)));
		assert_eq!(route(None, Protocol::Responses), Some((Some(Protocol::Chat), false)));
		assert_eq!(route(Some(Protocol::Responses), Protocol::Chat), Some((Some(Protocol::Responses), false)));
		assert_eq!(route(Some(Protocol::Responses), Protocol::Responses), Some((Some(Protocol::Responses), true)));
		assert_eq!(route(Some(Protocol::Embeddings), Protocol::Chat), Some((Some(Protocol::Chat), true)));
		assert!(!Protocol::Embeddings.is_chat());
	}
}
