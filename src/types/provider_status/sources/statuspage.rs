//! Atlassian Statuspage's `/api/v2/summary.json`: the page's overall indicator, every component's status, open
//! incidents and scheduled maintenances.

use super::StatusPage;
use crate::types::provider_status::{ProviderStatus, StatusIncident, StatusLevel};
use chrono::{DateTime, Utc};
use serde::Deserialize;

#[derive(Deserialize)]
struct Summary {
	status: Indicator,
	#[serde(default)]
	components: Vec<Component>,
	#[serde(default)]
	incidents: Vec<Incident>,
	#[serde(default)]
	scheduled_maintenances: Vec<Incident>,
}

#[derive(Deserialize)]
struct Indicator {
	indicator: String,
}

#[derive(Deserialize)]
struct Component {
	id: String,
	name: String,
	#[serde(default)]
	status: String,
	group_id: Option<String>,
}

#[derive(Deserialize)]
struct Incident {
	name: String,
	#[serde(default)]
	status: String,
	#[serde(default)]
	impact: String,
	shortlink: Option<String>,
	#[serde(default)]
	components: Vec<ComponentRef>,
}

#[derive(Deserialize)]
struct ComponentRef {
	id: String,
}

fn impact_level(impact: &str) -> StatusLevel {
	match impact {
		"critical" => StatusLevel::MajorOutage,
		"major" => StatusLevel::PartialOutage,
		"maintenance" => StatusLevel::Maintenance,
		"none" => StatusLevel::Operational,
		_ => StatusLevel::Degraded,
	}
}

fn component_level(status: &str) -> StatusLevel {
	match status {
		"major_outage" => StatusLevel::MajorOutage,
		"partial_outage" => StatusLevel::PartialOutage,
		"degraded_performance" => StatusLevel::Degraded,
		"under_maintenance" => StatusLevel::Maintenance,
		_ => StatusLevel::Operational,
	}
}

/// The status `body` reports for the components of `page`; `None` when it is not a summary.
#[must_use]
pub fn parse(body: &str, page: &StatusPage, now: DateTime<Utc>) -> Option<ProviderStatus> {
	let summary: Summary = serde_json::from_str(body).ok()?;
	let wanted = |name: &str| page.components.iter().any(|part| name.to_lowercase().contains(part));
	let names: std::collections::HashMap<&str, &str> = summary.components.iter().map(|component| (component.id.as_str(), component.name.as_str())).collect();
	let concerned: Vec<&Component> = summary
		.components
		.iter()
		.filter(|component| wanted(&component.name) || component.group_id.as_deref().and_then(|group| names.get(group)).is_some_and(|group| wanted(group)))
		.collect();
	let filtered = !concerned.is_empty();
	let concerns = |incident: &Incident| {
		!filtered || incident.components.is_empty() || incident.components.iter().any(|component| concerned.iter().any(|kept| kept.id == component.id))
	};
	let maintenance_running = |incident: &&Incident| matches!(incident.status.as_str(), "in_progress" | "verifying");
	let incidents: Vec<StatusIncident> = summary
		.incidents
		.iter()
		.filter(|incident| incident.status != "resolved" && incident.status != "postmortem")
		.map(|incident| (incident, impact_level(&incident.impact).max(StatusLevel::Degraded)))
		.chain(
			summary
				.scheduled_maintenances
				.iter()
				.filter(maintenance_running)
				.map(|incident| (incident, StatusLevel::Maintenance)),
		)
		.filter(|(incident, _)| concerns(incident))
		.map(|(incident, level)| StatusIncident {
			name: incident.name.clone(),
			level,
			url: incident.shortlink.clone(),
		})
		.collect();
	let components = if filtered {
		concerned
			.iter()
			.map(|component| component_level(&component.status))
			.max()
			.unwrap_or(StatusLevel::Operational)
	} else {
		impact_level(&summary.status.indicator)
	};
	let level = incidents.iter().map(|incident| incident.level).fold(components, StatusLevel::max);
	Some(ProviderStatus {
		level,
		incidents,
		page_url: page.url.to_string(),
		fetched_at: now,
	})
}
