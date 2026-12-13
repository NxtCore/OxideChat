use super::{StatusPage, component_level};
use crate::types::provider_status::{ProviderStatus, StatusIncident, StatusLevel};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use std::collections::HashSet;

#[derive(Deserialize)]
struct Summary {
	components: Vec<Component>,
	incidents: Vec<Incident>,
	#[serde(default)]
	maintenances: Vec<Incident>,
}

#[derive(Deserialize)]
struct Component {
	id: String,
	name: String,
	status: Option<String>,
	#[serde(default)]
	components: Vec<Component>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Incident {
	id: String,
	title: String,
	current_status: String,
	#[serde(default)]
	resolved: bool,
	#[serde(default)]
	components_affected: Vec<Affected>,
}

#[derive(Deserialize)]
struct Affected {
	id: String,
	status: Option<String>,
}

fn component_status<'a>(components: &'a [Component], page: &StatusPage) -> Option<(StatusLevel, HashSet<&'a str>)> {
	let mut wanted = HashSet::new();
	let mut all = None;
	let mut selected = None;
	for group in components {
		let matches = page.matches(&group.name);
		for component in std::iter::once(group).chain(&group.components) {
			let level = component.status.as_deref().map(component_level);
			if level.is_none() && component.components.is_empty() {
				continue;
			}
			all = all.max(level);
			if matches || page.matches(&component.name) {
				wanted.insert(component.id.as_str());
				selected = selected.max(level);
			}
		}
	}
	Some((selected.or(all)?, wanted))
}

impl Incident {
	fn active(&self) -> bool {
		!self.resolved && matches!(self.current_status.as_str(), "investigating" | "identified" | "monitoring")
	}

	fn running(&self) -> bool {
		matches!(self.current_status.as_str(), "in_progress" | "verifying")
	}
}

/// Reads the current component states and open notices from a Datadog public status page.
#[must_use]
pub fn parse(body: &str, page: &StatusPage, now: DateTime<Utc>) -> Option<ProviderStatus> {
	let summary: Summary = serde_json::from_str(body).ok()?;
	let (level, wanted) = component_status(&summary.components, page)?;
	let concerns = |component: &Affected| wanted.is_empty() || wanted.contains(component.id.as_str());
	let incidents = summary
		.incidents
		.into_iter()
		.filter(Incident::active)
		.map(|incident| (incident, StatusLevel::Degraded, ""));
	let maintenance = summary
		.maintenances
		.into_iter()
		.filter(Incident::running)
		.map(|incident| (incident, StatusLevel::Maintenance, "maintenances/"));
	let incidents = incidents
		.chain(maintenance)
		.filter_map(|(incident, minimum, path)| {
			let affected = incident.components_affected;
			let level = if affected.is_empty() {
				minimum
			} else {
				affected
					.iter()
					.filter(|component| concerns(component))
					.map(|component| component.status.as_deref().map_or(minimum, component_level))
					.max()?
					.max(minimum)
			};
			Some(StatusIncident {
				name: incident.title,
				level,
				url: Some(format!("{}/{path}{}", page.url, incident.id)),
				external_id: incident.id,
			})
		})
		.collect();
	Some(page.status(level, incidents, now))
}
