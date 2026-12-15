#[cfg(test)]
fn source(kind: &crate::types::providers::ProviderKind, base_url: &str) -> Option<crate::types::provider_status::sources::StatusSource> {
	crate::types::provider_status::sources::source_for(kind, base_url, &crate::types::providers::ProviderPaths::new())
}

#[cfg(test)]
fn page_for(base_url: &str) -> Option<&'static crate::types::provider_status::sources::StatusPage> {
	source(&crate::types::providers::ProviderKind::Openai, base_url)?.pages.first().copied()
}

#[cfg(test)]
mod sources {
	use super::{page_for, source};
	use crate::types::provider_status::sources::{Format, PAGES, VERTEX_GEMINI, VERTEX_MODEL_GARDEN, VERTEX_ONLINE_PREDICTION, download};
	use crate::types::providers::ProviderKind;
	use std::collections::HashMap;

	#[test]
	fn pages_match_their_api_hosts_and_subdomains_only() {
		assert_eq!(page_for("https://api.openai.com/v1").map(|page| page.url), Some("https://status.openai.com"));
		assert_eq!(page_for("https://API.anthropic.com").map(|page| page.url), Some("https://status.claude.com"));
		assert_eq!(page_for("https://eu.api.openai.com").map(|page| page.url), Some("https://status.openai.com"));
		for host in ["api.mistral.ai", "api.eu.mistral.ai", "api.us.mistral.ai"] {
			assert_eq!(page_for(&format!("https://{host}/v1")).map(|page| page.url), Some("https://status.mistral.ai"));
		}
		assert_eq!(page_for("https://openrouter.ai/api").map(|page| page.url), Some("https://status.openrouter.ai"));
		assert_eq!(page_for("https://api.cortecs.ai/v1").map(|page| page.url), Some("https://status.cortecs.ai"));
		assert!(page_for("https://cortecs.ai").is_none());
		assert!(page_for("https://fakeopenrouter.ai/api").is_none());
		assert!(page_for("https://api.mistral.ai.example.com").is_none());
		assert!(page_for("https://notapi.openai.com").is_none());
		assert!(page_for("https://myapi.openai.com.evil.example").is_none());
		assert!(page_for("http://localhost:11434").is_none());
		assert!(page_for("not a url").is_none());
	}

	#[test]
	fn component_filters_are_lower_case() {
		let names = PAGES.iter().filter(|page| page.format != Format::GoogleCloud).flat_map(|page| page.components);
		assert!(names.into_iter().all(|part| part.to_lowercase() == *part));
	}

	const LIVE: &[(ProviderKind, &str)] = &[
		(ProviderKind::Openai, "https://api.openai.com/v1"),
		(ProviderKind::Anthropic, "https://api.anthropic.com"),
		(ProviderKind::Mistral, "https://api.mistral.ai/v1"),
		(ProviderKind::Openrouter, "https://openrouter.ai/api"),
		(ProviderKind::Cortecs, "https://api.cortecs.ai/v1"),
		(ProviderKind::Anthropic, "https://demo.services.ai.azure.com/anthropic"),
		(ProviderKind::OpenaiCompat, "https://demo.openai.azure.com/openai/v1"),
		(ProviderKind::Anthropic, "https://claude.googleapis.com/v1/projects/demo/locations/global/workspaces/wrkspc_1/invoke"),
		(ProviderKind::OpenaiCompat, "https://bedrock-mantle.eu-west-1.api.aws/v1"),
		(ProviderKind::Bedrock, "https://bedrock-runtime.eu-west-1.amazonaws.com"),
		(ProviderKind::Anthropic, "https://europe-west4-aiplatform.googleapis.com/v1/projects/demo/locations/europe-west4"),
		(ProviderKind::OpenaiCompat, "https://1234.us-central1-567.prediction.vertexai.goog"),
	];

	#[tokio::test]
	#[ignore = "requests every public provider status feed"]
	async fn live_provider_status_feeds() -> Result<(), Box<dyn std::error::Error>> {
		let mut bodies = HashMap::new();
		for (kind, base_url) in LIVE {
			let source = source(kind, base_url).ok_or(*base_url)?;
			for feed in source.feeds() {
				let body = download(&feed).await.map_err(|error| format!("{feed}: {error}"))?;
				bodies.insert(feed, body);
			}
			let status = source.read(&bodies, chrono::Utc::now()).ok_or(format!("{base_url}: unreadable feed"))?;
			assert_eq!(status.page_url, source.url());
		}
		assert!(PAGES.iter().all(|page| LIVE.iter().any(|(kind, url)| source(kind, url).is_some_and(|source| source.pages.contains(&page)))));
		let products = download("https://status.cloud.google.com/products.json").await?;
		for id in [VERTEX_GEMINI, VERTEX_ONLINE_PREDICTION, VERTEX_MODEL_GARDEN] {
			assert!(products.contains(&format!("\"{id}\"")), "missing Google Cloud product {id}");
		}
		let claude = download("https://status.claude.com/api/v2/summary.json").await?;
		for name in ["Claude in Microsoft Foundry", "Claude Models on Google Cloud (Anthropic managed)"] {
			assert!(claude.contains(&format!("\"{name}\"")), "missing Claude component {name}");
		}
		Ok(())
	}
}

#[cfg(test)]
mod statuspage {
	use super::page_for;
	use crate::types::provider_status::sources::{Format, StatusPage, statuspage::parse};
	use crate::types::provider_status::{ProviderStatus, StatusLevel};
	use chrono::Utc;

	const PAGE: StatusPage = StatusPage {
		hosts: &["api.example.com"],
		kind: None,
		url: "https://status.example.com",
		feed: "api/v2/summary.json",
		format: Format::Statuspage,
		components: &["api"],
	};

	fn summary(indicator: &str, components: &str, incidents: &str, maintenances: &str) -> String {
		format!(
			r#"{{"page":{{"id":"p"}},"status":{{"indicator":"{indicator}","description":"x"}},"components":[{components}],"incidents":[{incidents}],"scheduled_maintenances":[{maintenances}]}}"#
		)
	}

	const COMPONENTS: &str = r#"{"id":"api","name":"Claude API (api.example.com)","status":"partial_outage","group_id":null},
		{"id":"apps","name":"Apps","status":"operational","group":true,"group_id":null},
		{"id":"web","name":"claude.ai","status":"major_outage","group_id":"apps"}"#;

	fn read(body: &str) -> ProviderStatus {
		parse(body, &PAGE, Utc::now()).unwrap_or_else(|| panic!("summary did not parse"))
	}

	#[test]
	fn only_api_components_and_their_incidents_count() {
		let incidents = r#"{"name":"Elevated errors on the API","status":"investigating","impact":"major","shortlink":"https://stspg.io/a","components":[{"id":"api"}]},
			{"name":"claude.ai is down","status":"identified","impact":"critical","components":[{"id":"web"}]},
			{"name":"Fixed earlier","status":"resolved","impact":"critical","components":[]}"#;
		let status = read(&summary("critical", COMPONENTS, incidents, ""));
		assert_eq!(status.level, StatusLevel::PartialOutage);
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(status.incidents[0].name, "Elevated errors on the API");
		assert_eq!(status.incidents[0].url.as_deref(), Some("https://stspg.io/a"));
		assert_eq!(status.page_url, "https://status.example.com");
	}

	#[test]
	fn components_of_a_matching_group_count() {
		let components = r#"{"id":"g","name":"APIs","status":"operational","group_id":null},{"id":"chat","name":"Chat Completions","status":"degraded_performance","group_id":"g"},{"id":"web","name":"ChatGPT","status":"major_outage","group_id":null}"#;
		assert_eq!(read(&summary("critical", components, "", "")).level, StatusLevel::Degraded);
	}

	#[test]
	fn openai_uses_flat_inference_components_and_ignores_consumer_outages() -> Result<(), &'static str> {
		let page = page_for("https://api.openai.com").ok_or("missing OpenAI")?;
		let components = r#"{"id":"chat","name":"Chat Completions","status":"operational"},
			{"id":"res","name":"Responses","status":"partial_outage"},
			{"id":"web","name":"Conversations","status":"major_outage"},
			{"id":"compliance","name":"Compliance API","status":"major_outage"}"#;
		let body = summary("critical", components, "", "");
		assert_eq!(parse(&body, page, Utc::now()).ok_or("bad summary")?.level, StatusLevel::PartialOutage);
		let body = summary(
			"critical",
			&components.replace("partial_outage", "operational"),
			r#"{"name":"ChatGPT down","impact":"critical"}"#,
			"",
		);
		assert_eq!(parse(&body, page, Utc::now()).ok_or("bad summary")?.level, StatusLevel::Operational);
		Ok(())
	}

	#[test]
	fn mistral_filters_console_and_fine_tuning() -> Result<(), &'static str> {
		let page = page_for("https://api.mistral.ai").ok_or("missing Mistral")?;
		let components = r#"{"id":"api","name":"Completion API","status":"degraded_performance"},
			{"id":"ft","name":"Fine-Tuning API","status":"major_outage"},
			{"id":"web","name":"Console","status":"partial_outage"}"#;
		let incidents = r#"{"name":"Slow inference","impact":"minor","components":[{"id":"api"}]},
			{"name":"Console outage","impact":"major","components":[{"id":"web"}]}"#;
		let status = parse(&summary("critical", components, incidents, ""), page, Utc::now()).ok_or("bad summary")?;
		assert_eq!(status.level, StatusLevel::Degraded);
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(status.incidents[0].name, "Slow inference");
		Ok(())
	}

	#[test]
	fn unknown_component_names_fall_back_to_the_whole_page() {
		let components = r#"{"id":"x","name":"Everything","status":"operational","group_id":null}"#;
		let incident = r#"{"name":"Something","status":"monitoring","impact":"minor","components":[{"id":"x"}]}"#;
		let status = read(&summary("minor", components, incident, ""));
		assert_eq!(status.level, StatusLevel::Degraded);
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(read(&summary("none", components, "", "")).level, StatusLevel::Operational);
	}

	#[test]
	fn only_running_maintenances_count() {
		let maintenances = r#"{"name":"Database upgrade","status":"in_progress","impact":"maintenance","components":[{"id":"api"}]},
			{"name":"Later","status":"scheduled","impact":"maintenance","components":[{"id":"api"}]}"#;
		let components = r#"{"id":"api","name":"API","status":"under_maintenance","group_id":null}"#;
		let status = read(&summary("maintenance", components, "", maintenances));
		assert_eq!(status.level, StatusLevel::Maintenance);
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(status.incidents[0].level, StatusLevel::Maintenance);
	}

	#[test]
	fn a_minimal_summary_parses_and_other_bodies_do_not() {
		assert_eq!(read(r#"{"status":{"indicator":"major"}}"#).level, StatusLevel::PartialOutage);
		assert!(parse("<html></html>", &PAGE, Utc::now()).is_none());
		assert!(parse(r#"{"page":{}}"#, &PAGE, Utc::now()).is_none());
	}
}

#[cfg(test)]
mod datadog {
	use super::page_for;
	use crate::types::provider_status::sources::datadog::parse;
	use crate::types::provider_status::{ProviderStatus, StatusLevel};
	use chrono::Utc;

	const COMPONENTS: &str = r#"{"id":"api","name":"API - Gateway","components":[
		{"id":"chat","name":"Chat","status":"operational"},
		{"id":"tts","name":"TTS","status":"operational"}]},
		{"id":"web","name":"Web & Application Services","status":"major_outage"}"#;

	fn read(components: &str, incidents: &str, maintenance: &str) -> Option<ProviderStatus> {
		let body = format!(r#"{{"components":[{components}],"incidents":[{incidents}],"maintenances":[{maintenance}]}}"#);
		parse(&body, page_for("https://openrouter.ai/api")?, Utc::now())
	}

	#[test]
	fn only_active_gateway_incidents_and_their_api_impact_count() -> Result<(), &'static str> {
		let incidents = r#"{"id":"old","title":"Old","resolved":true,"currentStatus":"resolved"},
			{"id":"login","title":"Login","currentStatus":"identified","componentsAffected":[{"id":"web","status":"major_outage"}]},
			{"id":"active","title":"Elevated errors","currentStatus":"investigating","componentsAffected":[
				{"id":"chat","status":"partial_outage"},{"id":"web","status":"major_outage"}]}"#;
		let status = read(COMPONENTS, incidents, "").ok_or("bad config")?;
		assert_eq!(status.level, StatusLevel::PartialOutage);
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(status.incidents[0].name, "Elevated errors");
		assert_eq!(status.incidents[0].url.as_deref(), Some("https://status.openrouter.ai/active"));
		Ok(())
	}

	#[test]
	fn only_current_maintenance_counts() -> Result<(), &'static str> {
		let maintenance = r#"{"id":"up","title":"Upgrade","currentStatus":"in_progress","componentsAffected":[{"id":"tts","status":"maintenance"}]},
			{"id":"next","title":"Future","currentStatus":"scheduled"},
			{"id":"done","title":"Past","currentStatus":"completed"}"#;
		let status = read(COMPONENTS, "", maintenance).ok_or("bad config")?;
		assert_eq!(status.level, StatusLevel::Maintenance);
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(status.incidents[0].name, "Upgrade");
		assert_eq!(status.incidents[0].url.as_deref(), Some("https://status.openrouter.ai/maintenances/up"));
		Ok(())
	}

	#[test]
	fn component_status_works_without_incidents_and_rejects_missing_data() -> Result<(), &'static str> {
		assert_eq!(read(COMPONENTS, "", "").ok_or("bad config")?.level, StatusLevel::Operational);
		let degraded = COMPONENTS.replace("operational", "degraded");
		assert_eq!(read(&degraded, "", "").ok_or("bad config")?.level, StatusLevel::Degraded);
		let incomplete = COMPONENTS.replace(r#""name":"TTS","status":"operational""#, r#""name":"TTS""#);
		assert_eq!(read(&incomplete, "", "").ok_or("lost valid siblings")?.level, StatusLevel::Operational);
		let incident = r#"{"id":"incident","title":"Errors","currentStatus":"identified","componentsAffected":[{"id":"tts"}]}"#;
		let status = read(&incomplete, incident, "").ok_or("missing impact")?;
		assert_eq!(status.level, StatusLevel::Degraded);
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(status.incidents[0].external_id, "incident");
		let renamed = r#"{"id":"other","name":"Renamed","status":"major_outage"}"#;
		assert_eq!(read(renamed, "", "").ok_or("bad config")?.level, StatusLevel::MajorOutage);
		assert!(read(r#"{"id":"api","name":"API - Gateway"}"#, "", "").is_none());
		assert!(read("not json", "", "").is_none());
		Ok(())
	}
}

#[cfg(test)]
mod phare {
	use super::page_for;
	use crate::types::provider_status::sources::phare::parse;
	use crate::types::provider_status::{ProviderStatus, StatusLevel};
	use chrono::Utc;

	fn read(body: &str) -> Option<ProviderStatus> {
		parse(body, page_for("https://api.cortecs.ai")?, Utc::now())
	}

	#[test]
	fn ignores_homepage_outages_and_historical_impact() -> Result<(), &'static str> {
		let status = read(
			r#"{
			"current_incident_impact":"major_outage",
			"components":[{"name":"Homepage","current_incident_impact":"major_outage"},
				{"name":"Chat Completions","current_incident_impact":"operational","highest_incident_impact":"partial_outage"}],
			"active_incidents":[{"id":1,"title":"Website down","monitors":["Homepage"]}],
			"maintenance_windows":{"2":{"id":2,"title":"Upgrade","state":"completed"}},
			"active_maintenance_windows":[]
		}"#,
		)
		.ok_or("bad Phare response")?;
		assert_eq!(status.level, StatusLevel::Operational);
		assert!(status.incidents.is_empty());
		Ok(())
	}

	#[test]
	fn shows_only_active_api_events() -> Result<(), &'static str> {
		let status = read(
			r#"{
			"current_incident_impact":"major_outage",
			"components":[{"name":"Homepage","current_incident_impact":"major_outage"},
				{"name":"Chat Completions","current_incident_impact":"partial_outage"},
				{"name":"Models List","current_incident_impact":"maintenance"}],
			"active_incidents":[{"id":1,"title":"Site down","monitors":["Homepage"],"impact":"major_outage"},
				{"id":2,"title":"Chat errors","monitors":["Chat Completions"],"impact":"partial_outage"}],
			"active_maintenance_windows":{"3":{"id":3,"title":"Catalog","monitors":["Models List"]}}
		}"#,
		)
		.ok_or("bad Phare response")?;
		assert_eq!(status.level, StatusLevel::PartialOutage);
		assert_eq!(status.incidents.len(), 2);
		assert_eq!(status.incidents[0].name, "Chat errors");
		assert_eq!(status.incidents[0].url.as_deref(), Some("https://status.cortecs.ai/incident/2"));
		assert_eq!(status.incidents[1].level, StatusLevel::Maintenance);
		assert_eq!(status.incidents[1].url.as_deref(), Some("https://status.cortecs.ai/maintenance/3"));
		Ok(())
	}

	#[test]
	fn active_events_have_a_minimum_severity_even_without_a_known_impact() -> Result<(), &'static str> {
		let status = read(
			r#"{
			"current_incident_impact":"none",
			"components":[{"name":"Chat Completions","current_incident_impact":"none"}],
			"active_incidents":[{"id":1,"title":"Errors","impact":"none"},{"id":2,"title":"Timeouts","impact":"unknown"}],
			"active_maintenance_windows":[{"id":3,"title":"Upgrade","impact":"none"}]
		}"#,
		)
		.ok_or("bad Phare response")?;
		assert_eq!(status.level, StatusLevel::Degraded);
		assert_eq!(status.incidents.len(), 3);
		assert_eq!(status.incidents[0].level, StatusLevel::Degraded);
		assert_eq!(status.incidents[1].level, StatusLevel::Degraded);
		assert_eq!(status.incidents[2].level, StatusLevel::Maintenance);
		Ok(())
	}

	#[test]
	fn keeps_component_status_without_event_details() -> Result<(), &'static str> {
		let status = read(r#"{"current_incident_impact":"maintenance","components":[{"name":"Models List","current_incident_impact":"maintenance"}]}"#)
			.ok_or("bad Phare response")?;
		assert_eq!(status.level, StatusLevel::Maintenance);
		assert!(status.incidents.is_empty());
		assert!(read("<html></html>").is_none());
		assert!(read(r#"{"components":[]}"#).is_none());
		Ok(())
	}
}

#[cfg(test)]
mod cloud_routing {
	use super::source;
	use crate::types::provider_status::sources::{Format, source_for};
	use crate::types::providers::{ProviderKind, ProviderPaths};

	fn formats(kind: &ProviderKind, base_url: &str) -> Vec<Format> {
		source(kind, base_url).map(|source| source.pages.iter().map(|page| page.format).collect()).unwrap_or_default()
	}

	#[test]
	fn azure_hosts_read_the_azure_feed_and_claude_on_foundry_also_its_component() -> Result<(), &'static str> {
		assert_eq!(formats(&ProviderKind::OpenaiCompat, "https://demo.openai.azure.com/openai/v1"), [Format::AzureRss]);
		assert_eq!(formats(&ProviderKind::Openai, "https://demo.services.ai.azure.com/models"), [Format::AzureRss]);
		let claude = source(&ProviderKind::Anthropic, "https://demo.services.ai.azure.com/anthropic").ok_or("missing Foundry")?;
		assert_eq!(claude.pages.iter().map(|page| page.format).collect::<Vec<_>>(), [Format::AzureRss, Format::StatuspageComponents]);
		assert_eq!(claude.pages[1].components, ["claude in microsoft foundry"]);
		assert_eq!(claude.url(), "https://azure.status.microsoft/en-us/status");
		assert_eq!(
			claude.feeds().collect::<Vec<_>>(),
			["https://azure.status.microsoft/en-us/status/feed/", "https://status.claude.com/api/v2/summary.json"]
		);
		assert!(source(&ProviderKind::Openai, "https://openai.azure.com.example.org").is_none());
		assert!(source(&ProviderKind::Openai, "https://demo.cognitiveservices.azure.com").is_none());
		Ok(())
	}

	#[test]
	fn bedrock_runtime_reads_the_feed_of_its_region() -> Result<(), &'static str> {
		let runtime = source(&ProviderKind::Bedrock, "https://bedrock-runtime.eu-west-1.amazonaws.com").ok_or("missing Bedrock")?;
		assert_eq!(runtime.region.as_deref(), Some("eu-west-1"));
		assert_eq!(runtime.feeds().collect::<Vec<_>>(), ["https://status.aws.amazon.com/rss/bedrock-eu-west-1.rss"]);
		let mantle = source(&ProviderKind::OpenaiCompat, "https://bedrock-mantle.eu-west-1.api.aws/v1").ok_or("missing Bedrock")?;
		assert_eq!(runtime.key(), mantle.key());
		assert!(source(&ProviderKind::Bedrock, "https://bedrock-runtime.amazonaws.com").is_none());
		assert!(source(&ProviderKind::Bedrock, "https://bedrock-runtime.eu-west-1.amazonaws.com.example.org").is_none());
		Ok(())
	}

	#[test]
	fn bedrock_reads_the_feed_of_its_region() -> Result<(), &'static str> {
		let ireland = source(&ProviderKind::OpenaiCompat, "https://bedrock-mantle.eu-west-1.api.aws/v1").ok_or("missing Bedrock")?;
		assert_eq!(ireland.region.as_deref(), Some("eu-west-1"));
		assert_eq!(ireland.feeds().collect::<Vec<_>>(), ["https://status.aws.amazon.com/rss/bedrock-eu-west-1.rss"]);
		let virginia = source(&ProviderKind::Anthropic, "https://bedrock-mantle.us-east-1.api.aws/anthropic").ok_or("missing Bedrock")?;
		assert_eq!(virginia.feeds().collect::<Vec<_>>(), ["https://status.aws.amazon.com/rss/bedrock-us-east-1.rss"]);
		assert_ne!(ireland, virginia);
		assert_ne!(ireland.key(), virginia.key());
		assert!(source(&ProviderKind::OpenaiCompat, "https://bedrock-mantle.api.aws").is_none());
		assert!(source(&ProviderKind::OpenaiCompat, "https://notbedrock-mantle.eu-west-1.api.aws").is_none());
		assert!(source(&ProviderKind::OpenaiCompat, "https://bedrock-mantle.eu-west-1.api.aws.example.org").is_none());
		Ok(())
	}

	#[test]
	fn vertex_takes_its_location_from_the_host_else_the_path() -> Result<(), &'static str> {
		let region = |kind: &ProviderKind, url: &str, paths: &ProviderPaths| source_for(kind, url, paths).map(|source| source.region);
		let none = ProviderPaths::new();
		assert_eq!(region(&ProviderKind::Anthropic, "https://us-east5-aiplatform.googleapis.com/v1/projects/p/locations/us-east5", &none), Some(Some("us-east5".into())));
		assert_eq!(region(&ProviderKind::Anthropic, "https://aiplatform.eu.rep.googleapis.com/v1/projects/p/locations/eu", &none), Some(Some("eu".into())));
		assert_eq!(region(&ProviderKind::Anthropic, "https://aiplatform.googleapis.com/v1/projects/p/locations/global", &none), Some(Some("global".into())));
		let open_models = ProviderPaths::from([("/v1/chat/completions".into(), "/v1/projects/p/locations/global/endpoints/openapi/chat/completions".into())]);
		assert_eq!(region(&ProviderKind::OpenaiCompat, "https://aiplatform.googleapis.com", &open_models), Some(Some("global".into())));
		let dedicated = ProviderPaths::from([("/v1/chat/completions".into(), "/v1beta1/projects/p/locations/europe-west4/endpoints/42/chat/completions".into())]);
		let endpoint = source_for(&ProviderKind::OpenaiCompat, "https://42.europe-west4-123.prediction.vertexai.goog", &dedicated).ok_or("missing dedicated")?;
		assert_eq!(endpoint.region.as_deref(), Some("europe-west4"));
		assert!(!endpoint.pages[0].components.contains(&crate::types::provider_status::sources::VERTEX_GEMINI));
		let vertex = source_for(&ProviderKind::OpenaiCompat, "https://europe-west4-aiplatform.googleapis.com/v1/projects/p/locations/europe-west4", &none).ok_or("missing Vertex")?;
		assert_eq!(vertex.region, endpoint.region);
		assert_eq!(vertex.feeds().collect::<Vec<_>>(), endpoint.feeds().collect::<Vec<_>>());
		assert_ne!(vertex.key(), endpoint.key());
		assert_eq!(region(&ProviderKind::OpenaiCompat, "https://aiplatform.googleapis.com", &none), Some(None));
		assert!(source(&ProviderKind::Google, "https://generativelanguage.googleapis.com/v1beta").is_none());
		assert!(source(&ProviderKind::OpenaiCompat, "https://aiplatform.googleapis.com.example.org").is_none());
		assert!(source(&ProviderKind::OpenaiCompat, "https://aiplatform-us-central1.googleapis.com").is_none());
		assert_eq!(formats(&ProviderKind::Anthropic, "https://claude.googleapis.com/v1/projects/p/locations/global/workspaces/wrkspc_1/invoke"), [Format::StatuspageComponents]);
		Ok(())
	}
}

#[cfg(test)]
mod shared_feeds {
	use super::source;
	use crate::types::provider_status::StatusLevel;
	use crate::types::provider_status::sources::StatusSource;
	use crate::types::providers::ProviderKind;
	use chrono::Utc;
	use std::collections::HashMap;

	const AZURE: &str = "https://azure.status.microsoft/en-us/status/feed/";
	const CLAUDE: &str = "https://status.claude.com/api/v2/summary.json";

	fn claude(api: &str, foundry: &str, google: &str, incidents: &str) -> String {
		format!(
			r#"{{"components":[{{"id":"rwppv331jlwc","name":"claude.ai","status":"major_outage","group_id":null,"group":false}},
			{{"id":"w14q5j51spbm","name":"Claude Platform on AWS","status":"major_outage","group_id":"60k546tlxqz7","group":false}},
			{{"id":"69zh8pryjjgp","name":"Claude in Microsoft Foundry","status":"{foundry}","group_id":"60k546tlxqz7","group":false}},
			{{"id":"k8w3r06qmzrp","name":"Claude API (api.anthropic.com)","status":"{api}","group_id":null,"group":false}},
			{{"id":"csth13wtqbd6","name":"Claude Models on Google Cloud (Anthropic managed)","status":"{google}","group_id":"60k546tlxqz7","group":false}},
			{{"id":"60k546tlxqz7","name":"Claude on Cloud Platforms","status":"operational","group_id":null,"group":true}}],
			"incidents":[{incidents}],"scheduled_maintenances":[],"status":{{"indicator":"critical","description":"Major System Outage"}}}}"#
		)
	}

	fn read(source: &StatusSource, bodies: &[(&str, &str)]) -> Option<crate::types::provider_status::ProviderStatus> {
		let bodies: HashMap<String, String> = bodies.iter().map(|(feed, body)| ((*feed).to_owned(), (*body).to_owned())).collect();
		source.read(&bodies, Utc::now())
	}

	#[test]
	fn one_claude_summary_serves_each_offering_its_own_component() -> Result<(), &'static str> {
		let incident = r#"{"id":"f1","name":"Errors in Foundry","status":"investigating","impact":"major","shortlink":"https://stspg.io/f1","components":[{"id":"69zh8pryjjgp"}]}"#;
		let body = claude("operational", "partial_outage", "operational", incident);
		let azure = super::azure::feed("");
		let api = source(&ProviderKind::Anthropic, "https://api.anthropic.com").ok_or("missing API")?;
		let foundry = source(&ProviderKind::Anthropic, "https://demo.services.ai.azure.com/anthropic").ok_or("missing Foundry")?;
		let google = source(&ProviderKind::Anthropic, "https://claude.googleapis.com/v1/projects/p/locations/global/workspaces/wrkspc_1/invoke").ok_or("missing Google")?;
		let api_status = read(&api, &[(CLAUDE, &body)]).ok_or("API unread")?;
		assert_eq!(api_status.level, StatusLevel::Operational);
		assert!(api_status.incidents.is_empty());
		let foundry_status = read(&foundry, &[(CLAUDE, &body), (AZURE, &azure)]).ok_or("Foundry unread")?;
		assert_eq!(foundry_status.level, StatusLevel::PartialOutage);
		assert_eq!(foundry_status.incidents.len(), 1);
		assert_eq!(foundry_status.incidents[0].external_id, "f1");
		assert_eq!(foundry_status.page_url, "https://azure.status.microsoft/en-us/status");
		assert_eq!(foundry_status.source, foundry.key());
		assert_eq!(read(&google, &[(CLAUDE, &body)]).ok_or("Google unread")?.level, StatusLevel::Operational);
		Ok(())
	}

	#[test]
	fn a_missing_cloud_component_never_raises_the_whole_page() -> Result<(), &'static str> {
		let renamed = claude("major_outage", "operational", "operational", "").replace("Claude in Microsoft Foundry", "Claude on Azure");
		let incident = r#"{"id":"x","name":"Everything is down","status":"investigating","impact":"critical","components":[{"id":"k8w3r06qmzrp"}]}"#;
		let renamed = renamed.replace(r#""incidents":[]"#, &format!(r#""incidents":[{incident}]"#));
		let foundry = source(&ProviderKind::Anthropic, "https://demo.services.ai.azure.com/anthropic").ok_or("missing Foundry")?;
		let status = read(&foundry, &[(CLAUDE, &renamed), (AZURE, &super::azure::feed(""))]).ok_or("Foundry unread")?;
		assert_eq!(status.level, StatusLevel::Operational);
		assert!(status.incidents.is_empty());
		Ok(())
	}

	#[test]
	fn a_failed_feed_fails_every_provider_that_reads_it() -> Result<(), &'static str> {
		let body = claude("operational", "operational", "operational", "");
		let foundry = source(&ProviderKind::Anthropic, "https://demo.services.ai.azure.com/anthropic").ok_or("missing Foundry")?;
		assert!(read(&foundry, &[(CLAUDE, &body)]).is_none());
		assert!(read(&foundry, &[(CLAUDE, &body), (AZURE, "<html>busy</html>")]).is_none());
		let azure = source(&ProviderKind::OpenaiCompat, "https://demo.openai.azure.com").ok_or("missing Azure")?;
		assert!(read(&azure, &[(CLAUDE, &body)]).is_none());
		Ok(())
	}
}

#[cfg(test)]
mod azure {
	use super::page_for;
	use crate::types::provider_status::sources::rss::azure;
	use crate::types::provider_status::{ProviderStatus, StatusLevel};
	use chrono::Utc;

	const STORAGE: &str = r#"<item>
      <guid
        isPermaLink="false">active-storage-latency-timeouts-or-http-500-errors-in-south-central-us</guid>
      <link>https://status.azure.com/en-us/status/</link>
      <category>App Service</category>
      <category>Storage Accounts</category>
      <category>Virtual Machines</category>
      <category>South Central US</category>
      <category>Public Non-Regional</category>
      <title>Active - Storage latency, timeouts, or HTTP 500 errors in South Central US</title>
      <description>&lt;p&gt;&lt;strong&gt;Impact Statement:&lt;/strong&gt; Starting at 18:44 UTC on 26 Dec 2024, you have been identified as a customer who was impacted by a power incident in South Central US.&lt;/p&gt;</description>
      <pubDate>Thu, 26 Dec 2024 18:44:00 Z</pubDate>
    </item>"#;

	pub(super) fn feed(items: &str) -> String {
		format!(
			r#"<?xml version="1.0" encoding="utf-8"?>
<rss xmlns:a10="http://www.w3.org/2005/Atom"
  version="2.0">
  <channel xmlns:slash="http://purl.org/rss/1.0/modules/slash/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:wfw="http://wellformedweb.org/CommentAPI/" xmlns:dc="http://purl.org/dc/elements/1.1/">
    <title>Azure Status</title>
    <link>https://azure.status.microsoft/en-us/status/</link>
    <description>Azure Status</description>
    <language>en-us</language>
    <lastBuildDate>Sun, 13 Dec 2026 18:15:00 Z</lastBuildDate>
    {items}
  </channel>
</rss>"#
		)
	}

	fn read(items: &str) -> Option<ProviderStatus> {
		azure(&feed(items), page_for("https://demo.openai.azure.com")?, Utc::now())
	}

	fn openai(title: &str) -> String {
		STORAGE
			.replace("active-storage-latency-timeouts-or-http-500-errors-in-south-central-us", "active-azure-openai-errors")
			.replace("<category>App Service</category>", "<category>Azure OpenAI Service</category>")
			.replace("Active - Storage latency, timeouts, or HTTP 500 errors in South Central US", title)
	}

	#[test]
	fn only_issues_of_azure_ai_services_count() -> Result<(), &'static str> {
		assert_eq!(read("").ok_or("empty feed")?.level, StatusLevel::Operational);
		let status = read(STORAGE).ok_or("bad feed")?;
		assert_eq!(status.level, StatusLevel::Operational);
		assert!(status.incidents.is_empty());
		let status = read(&format!("{STORAGE}{}", openai("Active - Errors &amp; timeouts with Azure OpenAI"))).ok_or("bad feed")?;
		assert_eq!(status.level, StatusLevel::Degraded);
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(status.incidents[0].external_id, "active-azure-openai-errors");
		assert_eq!(status.incidents[0].name, "Active - Errors & timeouts with Azure OpenAI");
		assert_eq!(status.incidents[0].url.as_deref(), Some("https://status.azure.com/en-us/status/"));
		let foundry = STORAGE.replace("<category>Storage Accounts</category>", "<category>Foundry Models</category>");
		assert_eq!(read(&foundry).ok_or("bad feed")?.incidents.len(), 1);
		Ok(())
	}

	#[test]
	fn mitigated_issues_and_other_bodies_do_not_count() -> Result<(), &'static str> {
		assert!(read(&openai("Mitigated - Errors with Azure OpenAI")).ok_or("bad feed")?.incidents.is_empty());
		assert!(read(&openai("Resolved - Errors with Azure OpenAI")).ok_or("bad feed")?.incidents.is_empty());
		let page = page_for("https://demo.openai.azure.com").ok_or("missing Azure")?;
		assert!(azure("<html></html>", page, Utc::now()).is_none());
		assert!(azure(r#"{"items":[]}"#, page, Utc::now()).is_none());
		Ok(())
	}

	#[test]
	fn an_unclosed_item_is_unreadable() {
		assert!(read("<item><title>Active - Errors with Azure OpenAI</title>").is_none());
		assert!(read(&openai("Active - Errors with Azure OpenAI").replace("</category>", "")).is_none());
		assert!(read(&format!("<item><title>Resolved - an earlier issue</title>{}", openai("Active - Errors with Azure OpenAI"))).is_none());
	}
}

#[cfg(test)]
mod aws {
	use super::page_for;
	use crate::types::provider_status::sources::rss::aws;
	use crate::types::provider_status::{ProviderStatus, StatusLevel};
	use chrono::Utc;

	const FIRST: &str = r#"<item>
	  <title><![CDATA[Service impact: Increased Connectivity issues in US-EAST-1]]></title>
	  <link>https://status.aws.amazon.com/</link>
	  <pubDate>Sun, 15 Nov 2026 04:38:02 PST</pubDate>
	  <guid isPermaLink="false">https://status.aws.amazon.com/#multipleservices-us-east-1_1794746282</guid>
	  <description><![CDATA[We are investigating reports of Connectivity issues in the US-EAST-1 Region.]]></description>
	 </item>"#;
	const SECOND: &str = r#"<item>
	  <title><![CDATA[Service disruption: Increased Connectivity issues in US-EAST-1]]></title>
	  <link>https://status.aws.amazon.com/</link>
	  <pubDate>Sun, 15 Nov 2026 05:15:45 PST</pubDate>
	  <guid isPermaLink="false">https://status.aws.amazon.com/#multipleservices-us-east-1_1794748545</guid>
	  <description><![CDATA[We continue to investigate Connectivity issues in the US-EAST-1 Region.]]></description>
	 </item>"#;
	const RESOLVED: &str = r#"<item>
	  <title><![CDATA[Service is operating normally: [RESOLVED] Increased Connectivity issues in US-EAST-1]]></title>
	  <link>https://status.aws.amazon.com/</link>
	  <pubDate>Sun, 15 Nov 2026 06:02:11 PST</pubDate>
	  <guid isPermaLink="false">https://status.aws.amazon.com/#multipleservices-us-east-1_1794751331</guid>
	  <description><![CDATA[Between 4:10 AM and 5:55 AM PST we experienced connectivity issues. The issue has been resolved.]]></description>
	 </item>"#;
	const LATER: &str = r#"<item>
	  <title><![CDATA[Informational message: Increased Error Rates and Latencies]]></title>
	  <link>https://status.aws.amazon.com/</link>
	  <pubDate>Sun, 15 Nov 2026 09:08:00 PST</pubDate>
	  <guid isPermaLink="false">https://status.aws.amazon.com/#multipleservices-us-east-1_1794765280</guid>
	  <description><![CDATA[We are investigating increased error rates and latencies in the US-EAST-1 Region.]]></description>
	 </item>"#;

	fn read(items: &str) -> Option<ProviderStatus> {
		let body = format!(
			r#"<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title><![CDATA[Amazon Bedrock (N. Virginia) Service Status]]></title>
    <link>https://status.aws.amazon.com/</link>
    <language>en-us</language>
    <lastBuildDate>Sun, 15 Nov 2026 05:47:34 PST</lastBuildDate>
    <generator>AWS Service Health Dashboard RSS Generator</generator>
    <description><![CDATA[Receive the most recent update for events affecting the overall availability of Amazon Bedrock in N. Virginia.]]></description>
    <ttl>5</ttl>
{items}
  </channel>
</rss>"#
		);
		aws(&body, page_for("https://bedrock-mantle.us-east-1.api.aws")?, Utc::now())
	}

	#[test]
	fn the_updates_of_an_open_event_are_one_incident() -> Result<(), &'static str> {
		assert_eq!(read("").ok_or("empty feed")?.level, StatusLevel::Operational);
		let first = read(FIRST).ok_or("bad feed")?;
		assert_eq!(first.level, StatusLevel::PartialOutage);
		assert_eq!(first.incidents.len(), 1);
		assert_eq!(first.incidents[0].name, "Increased Connectivity issues in US-EAST-1");
		let updated = read(&format!("{FIRST}{SECOND}")).ok_or("bad feed")?;
		assert_eq!(updated.level, StatusLevel::MajorOutage);
		assert_eq!(updated.incidents.len(), 1);
		assert_eq!(updated.incidents[0].external_id, first.incidents[0].external_id);
		assert_eq!(updated.incidents[0].external_id, "https://status.aws.amazon.com/#multipleservices-us-east-1_1794746282");
		assert_eq!(updated.incidents[0].url.as_deref(), Some("https://status.aws.amazon.com/"));
		Ok(())
	}

	#[test]
	fn a_resolved_event_closes_and_a_later_one_starts_anew() -> Result<(), &'static str> {
		let resolved = read(&format!("{RESOLVED}{SECOND}{FIRST}")).ok_or("bad feed")?;
		assert_eq!(resolved.level, StatusLevel::Operational);
		assert!(resolved.incidents.is_empty());
		let later = read(&format!("{FIRST}{LATER}{RESOLVED}{SECOND}")).ok_or("bad feed")?;
		assert_eq!(later.level, StatusLevel::Degraded);
		assert_eq!(later.incidents.len(), 1);
		assert_eq!(later.incidents[0].external_id, "https://status.aws.amazon.com/#multipleservices-us-east-1_1794765280");
		assert_eq!(later.incidents[0].name, "Increased Error Rates and Latencies");
		assert!(aws("not xml", page_for("https://bedrock-mantle.us-east-1.api.aws").ok_or("no page")?, Utc::now()).is_none());
		Ok(())
	}
}

#[cfg(test)]
mod google_cloud {
	use super::source;
	use crate::types::provider_status::sources::{StatusSource, google_cloud::parse};
	use crate::types::provider_status::{ProviderStatus, StatusLevel};
	use crate::types::providers::{ProviderKind, ProviderPaths};
	use chrono::Utc;

	const GEMINI: &str = r#"{"id": "41E5S3mkTGDfkZuJZH5k", "number": "6876619551109882402", "begin": "2026-02-27T12:37:00+00:00", "created": "2026-02-27T16:12:30+00:00", "end": "2026-02-27T14:35:00+00:00", "modified": "2026-03-09T05:25:43+00:00", "external_desc": "Vertex AI Gemini API customers experienced increased error rates when accessing the global endpoint.", "status_impact": "SERVICE_INFORMATION", "severity": "low", "service_key": "zall", "service_name": "Multiple Products", "affected_products": [{"title": "Agent Assist", "id": "eUntUKqUrHdbBLNcVVXq", "current_title": "Agent Assist"}, {"title": "Vertex Gemini API", "id": "Z0FZJAMvEB4j3NbCJs6B", "current_title": "Gemini on Agent Platform"}], "uri": "incidents/41E5S3mkTGDfkZuJZH5k", "currently_affected_locations": [], "previously_affected_locations": [{"title": "Global", "id": "global"}, {"title": "Montréal (northamerica-northeast1)", "id": "northamerica-northeast1"}]}"#;
	const LONDON: &str = r#"{"id": "Xs2XTHzAVC9YnafnPyzj", "number": "7057439711403861453", "begin": "2026-10-20T06:00:00+00:00", "created": "2026-10-20T08:35:37+00:00", "end": "2026-10-20T12:08:00+00:00", "modified": "2026-11-05T06:17:42+00:00", "external_desc": "Multiple services were experiencing issues in the europe-west2 region.", "status_impact": "SERVICE_DISRUPTION", "severity": "medium", "service_key": "zall", "service_name": "Multiple Products", "affected_products": [{"title": "AlloyDB for PostgreSQL", "id": "fPovtKbaWN9UTepMm3kJ", "current_title": "AlloyDB for PostgreSQL"}, {"title": "Apigee", "id": "9Y13BNFy4fJydvjdsN3X", "current_title": "Apigee"}], "uri": "incidents/Xs2XTHzAVC9YnafnPyzj", "currently_affected_locations": [], "previously_affected_locations": [{"title": "London (europe-west2)", "id": "europe-west2"}]}"#;

	fn open(incident: &str) -> String {
		incident.replace(r#""end": "2026-02-27T14:35:00+00:00", "#, "").replace(r#""end": "2026-10-20T12:08:00+00:00", "#, r#""end": null, "#)
	}

	fn vertex(base_url: &str) -> Option<StatusSource> {
		source(&ProviderKind::Anthropic, base_url)
	}

	fn read(source: &StatusSource, incidents: &[&str]) -> Option<ProviderStatus> {
		parse(&format!("[{}]", incidents.join(",")), source.pages.first()?, source.region.as_deref(), Utc::now())
	}

	#[test]
	fn only_open_incidents_of_vertex_products_count() -> Result<(), &'static str> {
		let global = vertex("https://aiplatform.googleapis.com/v1/projects/p/locations/global").ok_or("missing Vertex")?;
		assert!(read(&global, &[GEMINI, LONDON]).ok_or("bad feed")?.incidents.is_empty());
		let prediction = open(LONDON).replace("fPovtKbaWN9UTepMm3kJ", "sdXM79fz1FS6ekNpu37K");
		let status = read(&global, &[&open(GEMINI), &open(LONDON), &prediction]).ok_or("bad feed")?;
		assert_eq!(status.level, StatusLevel::PartialOutage);
		assert_eq!(status.incidents.len(), 2);
		assert_eq!(status.incidents[0].external_id, "41E5S3mkTGDfkZuJZH5k");
		assert_eq!(status.incidents[0].level, StatusLevel::Degraded);
		assert_eq!(status.incidents[0].url.as_deref(), Some("https://status.cloud.google.com/incidents/41E5S3mkTGDfkZuJZH5k"));
		assert_eq!(status.incidents[1].level, StatusLevel::PartialOutage);
		let dedicated = ProviderPaths::from([("/v1/chat/completions".into(), "/v1beta1/projects/p/locations/europe-west2/endpoints/1/chat/completions".into())]);
		let endpoint = crate::types::provider_status::sources::source_for(&ProviderKind::OpenaiCompat, "https://1.europe-west2-9.prediction.vertexai.goog", &dedicated).ok_or("missing endpoint")?;
		let status = read(&endpoint, &[&open(GEMINI), &prediction]).ok_or("bad feed")?;
		assert_eq!(status.incidents.len(), 1);
		assert_eq!(status.incidents[0].external_id, "Xs2XTHzAVC9YnafnPyzj");
		assert!(parse("<html></html>", endpoint.pages[0], None, Utc::now()).is_none());
		Ok(())
	}

	#[test]
	fn incidents_count_where_their_locations_cover_the_provider() -> Result<(), &'static str> {
		let prediction = open(LONDON).replace("fPovtKbaWN9UTepMm3kJ", "sdXM79fz1FS6ekNpu37K");
		let count = |url: &str, incident: &str| vertex(url).and_then(|source| read(&source, &[incident])).map(|status| status.incidents.len());
		assert_eq!(count("https://europe-west2-aiplatform.googleapis.com", &prediction), Some(1));
		assert_eq!(count("https://us-central1-aiplatform.googleapis.com", &prediction), Some(0));
		assert_eq!(count("https://aiplatform.eu.rep.googleapis.com", &prediction), Some(1));
		assert_eq!(count("https://aiplatform.us.rep.googleapis.com", &prediction), Some(0));
		assert_eq!(count("https://aiplatform.googleapis.com", &prediction), Some(1));
		let multi = prediction.replace(r#"[{"title": "London (europe-west2)", "id": "europe-west2"}]"#, r#"[{"title": "Multi-region: eu", "id": "eu"}]"#);
		assert_eq!(count("https://europe-west4-aiplatform.googleapis.com", &multi), Some(1));
		assert_eq!(count("https://us-east5-aiplatform.googleapis.com", &multi), Some(0));
		let current = prediction.replace(r#""currently_affected_locations": []"#, r#""currently_affected_locations": [{"title": "Iowa (us-central1)", "id": "us-central1"}]"#);
		assert_eq!(count("https://us-central1-aiplatform.googleapis.com", &current), Some(1));
		assert_eq!(count("https://europe-west2-aiplatform.googleapis.com", &current), Some(0));
		let unlocated = prediction.replace(r#"[{"title": "London (europe-west2)", "id": "europe-west2"}]"#, "[]");
		assert_eq!(count("https://us-central1-aiplatform.googleapis.com", &unlocated), Some(1));
		assert_eq!(count("https://us-east5-aiplatform.googleapis.com", &open(GEMINI)), Some(1));
		Ok(())
	}
}
