use super::{StatusPage, component_level};
use crate::types::provider_status::{ProviderStatus, StatusIncident, StatusLevel};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
struct Summary {
	current_incident_impact: String,
	components: Vec<Component>,
	#[serde(default)]
	active_incidents: Value,
	#[serde(default)]
	active_maintenance_windows: Value,
}

#[derive(Deserialize)]
struct Component {
	name: String,
	current_incident_impact: String,
}

#[derive(Deserialize)]
struct Event {
	id: u64,
	title: String,
	impact: Option<String>,
	#[serde(default)]
	monitors: Vec<String>,
}

fn events(value: Value) -> impl Iterator<Item = Event> {
	let entries = match value {
		Value::Array(entries) => entries,
		Value::Object(entries) => entries.into_values().collect(),
		_ => Vec::new(),
	};
	entries.into_iter().filter_map(|entry| serde_json::from_value(entry).ok())
}

/// Reads current Phare impacts without counting past outages or scheduled maintenance.
#[must_use]
pub fn parse(body: &str, page: &StatusPage, now: DateTime<Utc>) -> Option<ProviderStatus> {
	let summary: Summary = serde_json::from_str(body).ok()?;
	let selected = summary
		.components
		.iter()
		.filter(|component| page.matches(&component.name))
		.map(|component| component_level(&component.current_incident_impact))
		.max();
	let level = selected.unwrap_or_else(|| component_level(&summary.current_incident_impact));
	if level == StatusLevel::Operational {
		return Some(page.status(level, Vec::new(), now));
	}
	let active = events(summary.active_incidents).map(|event| (event, "incident", level));
	let maintenance = events(summary.active_maintenance_windows).map(|event| (event, "maintenance", StatusLevel::Maintenance));
	let incidents = active
		.chain(maintenance)
		.filter(|(event, ..)| selected.is_none() || event.monitors.is_empty() || event.monitors.iter().any(|name| page.matches(name)))
		.map(|(event, kind, fallback)| StatusIncident {
			external_id: format!("{kind}/{}", event.id),
			name: event.title,
			level: event.impact.as_deref().map_or(fallback, component_level),
			url: Some(format!("{}/{kind}/{}", page.url, event.id)),
		})
		.collect();
	Some(page.status(level, incidents, now))
}
