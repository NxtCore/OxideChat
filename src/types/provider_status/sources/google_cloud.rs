//! Google Cloud's `incidents.json`: every recent incident with its products and locations; open ones have no `end`.

use super::StatusPage;
use crate::types::provider_status::{ProviderStatus, StatusIncident, StatusLevel};
use chrono::{DateTime, Utc};
use serde::Deserialize;

#[derive(Deserialize)]
struct Incident {
	id: String,
	external_desc: String,
	end: Option<String>,
	#[serde(default)]
	status_impact: String,
	uri: Option<String>,
	#[serde(default)]
	affected_products: Vec<Reference>,
	#[serde(default)]
	currently_affected_locations: Vec<Reference>,
	#[serde(default)]
	previously_affected_locations: Vec<Reference>,
}

#[derive(Deserialize)]
struct Reference {
	id: String,
}

fn covers(area: &str, location: &str) -> bool {
	area == location
		|| area == "global"
		|| match area {
			"eu" | "europe" => location.starts_with("europe-") || matches!(location, "eu" | "europe"),
			"us" => location.starts_with("us-"),
			"asia" => location.starts_with("asia-"),
			_ => false,
		}
}

impl Incident {
	fn affects(&self, location: &str) -> bool {
		let listed = if self.currently_affected_locations.is_empty() {
			&self.previously_affected_locations
		} else {
			&self.currently_affected_locations
		};
		listed.is_empty() || listed.iter().any(|area| covers(&area.id, location) || covers(location, &area.id))
	}

	fn level(&self) -> StatusLevel {
		match self.status_impact.as_str() {
			"SERVICE_OUTAGE" => StatusLevel::MajorOutage,
			"SERVICE_DISRUPTION" => StatusLevel::PartialOutage,
			_ => StatusLevel::Degraded,
		}
	}
}

/// The open incidents of the page's products (`components` holds product IDs) that list the provider's `location`,
/// a multi-region or global location containing it, or no location; every location counts for `global` or none.
#[must_use]
pub fn parse(body: &str, page: &StatusPage, location: Option<&str>, now: DateTime<Utc>) -> Option<ProviderStatus> {
	let incidents: Vec<Incident> = serde_json::from_str(body).ok()?;
	let location = location.filter(|location| *location != "global");
	let incidents = incidents
		.into_iter()
		.filter(|incident| incident.end.is_none())
		.filter(|incident| incident.affected_products.iter().any(|product| page.components.contains(&product.id.as_str())))
		.filter(|incident| location.is_none_or(|location| incident.affects(location)))
		.map(|incident| StatusIncident {
			level: incident.level(),
			url: Some(incident.uri.as_deref().map_or_else(|| page.url.to_owned(), |uri| format!("{}/{uri}", page.url))),
			name: incident.external_desc,
			external_id: incident.id,
		})
		.collect();
	Some(page.status(StatusLevel::Operational, incidents, now))
}
