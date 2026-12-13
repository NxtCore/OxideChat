#[cfg(test)]
mod sources {
	use crate::types::provider_status::sources::{PAGES, fetch, page_for};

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
		assert!(PAGES.iter().flat_map(|page| page.components).all(|part| part.to_lowercase() == *part));
	}

	#[tokio::test]
	#[ignore = "requests every public provider status feed"]
	async fn live_provider_status_feeds() -> Result<(), Box<dyn std::error::Error>> {
		for page in PAGES {
			let status = fetch(page).await.map_err(|error| format!("{}: {error}", page.url))?;
			assert_eq!(status.page_url, page.url);
		}
		Ok(())
	}
}

#[cfg(test)]
mod statuspage {
	use crate::types::provider_status::sources::{Format, StatusPage, page_for, statuspage::parse};
	use crate::types::provider_status::{ProviderStatus, StatusLevel};
	use chrono::Utc;

	const PAGE: StatusPage = StatusPage {
		hosts: &["api.example.com"],
		url: "https://status.example.com",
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
	use crate::types::provider_status::sources::{datadog::parse, page_for};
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
	use crate::types::provider_status::sources::{page_for, phare::parse};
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
