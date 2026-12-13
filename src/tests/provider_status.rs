#[cfg(test)]
mod sources {
	use crate::types::provider_status::sources::{PAGES, page_for};

	#[test]
	fn pages_match_their_api_hosts_and_subdomains_only() {
		assert_eq!(page_for("https://api.openai.com/v1").map(|page| page.url), Some("https://status.openai.com"));
		assert_eq!(page_for("https://API.anthropic.com").map(|page| page.url), Some("https://status.claude.com"));
		assert_eq!(page_for("https://eu.api.openai.com").map(|page| page.url), Some("https://status.openai.com"));
		assert!(page_for("https://notapi.openai.com").is_none());
		assert!(page_for("https://myapi.openai.com.evil.example").is_none());
		assert!(page_for("http://localhost:11434").is_none());
		assert!(page_for("not a url").is_none());
	}

	#[test]
	fn component_filters_are_lower_case() {
		assert!(PAGES.iter().flat_map(|page| page.components).all(|part| part.to_lowercase() == *part));
	}
}

#[cfg(test)]
mod statuspage {
	use crate::types::provider_status::sources::{Format, StatusPage, statuspage::parse};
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
mod notices {
	use crate::types::models::ProviderTab;
	use crate::types::notices::NoticeLevel;
	use crate::types::provider_status::{ProviderStatus, StatusIncident, StatusLevel};
	use chrono::Utc;
	use sqlx::PgPool;
	use uuid::Uuid;

	fn status(level: StatusLevel, incidents: Vec<StatusIncident>) -> ProviderStatus {
		ProviderStatus {
			level,
			incidents,
			page_url: "https://status.example.com".to_owned(),
			fetched_at: Utc::now(),
		}
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn trouble_becomes_a_translated_notice_for_the_provider(pool: PgPool) -> Result<(), Box<dyn std::error::Error>> {
		crate::config::Config::init(&pool).await?;
		crate::i18n::I18n::init(&pool).await;
		let provider = ProviderTab {
			id: Uuid::new_v4(),
			name: "OpenAI".to_owned(),
		};
		assert!(status(StatusLevel::Operational, Vec::new()).notice(&provider).is_none());

		let incidents = vec![
			StatusIncident {
				name: "Elevated errors".to_owned(),
				level: StatusLevel::PartialOutage,
				url: None,
			},
			StatusIncident {
				name: "Slow embeddings".to_owned(),
				level: StatusLevel::Degraded,
				url: Some("https://stspg.io/b".to_owned()),
			},
		];
		let notice = status(StatusLevel::MajorOutage, incidents).notice(&provider).unwrap_or_else(|| panic!("no notice"));
		assert_eq!(notice.level, NoticeLevel::Critical);
		assert!(notice.title.contains("OpenAI") && !notice.title.starts_with("notices."), "{}", notice.title);
		assert_eq!(notice.body.as_deref(), Some("Elevated errors · Slow embeddings"));
		assert_eq!(notice.link.as_deref(), Some("https://stspg.io/b"));
		assert_eq!(notice.provider_id, Some(provider.id));
		assert!(notice.dismissible);

		let maintenance = status(StatusLevel::Maintenance, Vec::new()).notice(&provider).unwrap_or_else(|| panic!("no notice"));
		assert_eq!(
			(maintenance.level, maintenance.body, maintenance.link.as_deref()),
			(NoticeLevel::Info, None, Some("https://status.example.com"))
		);
		Ok(())
	}
}
