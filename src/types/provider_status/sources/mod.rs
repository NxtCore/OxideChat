//! Status page adapters. [`PAGES`] says which status page belongs to which API host and in which format it is
//! read. To add a provider whose page uses a known format, add one entry; to add a format, add a file with its
//! `parse` function, a [`Format`] variant and its arm in [`fetch`].

pub mod datadog;
pub mod phare;
pub mod statuspage;

use super::{ProviderStatus, StatusIncident, StatusLevel};
use chrono::{DateTime, Utc};
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(15);
type Parser = fn(&str, &StatusPage, DateTime<Utc>) -> Option<ProviderStatus>;

/// How a status page is read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
	/// Atlassian Statuspage's `/api/v2/summary.json`, which other status page hosts serve too.
	Statuspage,
	/// Datadog public status pages with grouped components and incident history.
	Datadog,
	/// Phare's current component impacts and active events.
	Phare,
}

/// The status page of the service behind one or more API hosts.
#[derive(Debug)]
pub struct StatusPage {
	/// API hosts the page covers; a provider's base URL host matches one exactly or as a subdomain.
	pub hosts: &'static [&'static str],
	pub url: &'static str,
	pub format: Format,
	/// Case-insensitive parts of the names of the components that concern the API (or their group's); empty
	/// counts every component. When none matches, because the page renamed them, every component counts.
	pub components: &'static [&'static str],
}

pub const PAGES: &[StatusPage] = &[
	StatusPage {
		hosts: &["api.openai.com"],
		url: "https://status.openai.com",
		format: Format::Statuspage,
		components: &[
			"apis",
			"chat completions",
			"responses",
			"embeddings",
			"images",
			"audio",
			"realtime",
			"moderations",
			"batch",
			"decisions",
		],
	},
	StatusPage {
		hosts: &["api.anthropic.com"],
		url: "https://status.claude.com",
		format: Format::Statuspage,
		components: &["api"],
	},
	StatusPage {
		hosts: &["api.mistral.ai", "api.eu.mistral.ai", "api.us.mistral.ai"],
		url: "https://status.mistral.ai",
		format: Format::Statuspage,
		components: &[
			"completion api",
			"responses api",
			"embedding api",
			"ocr api",
			"audio api",
			"conversations api",
			"agents api",
		],
	},
	StatusPage {
		hosts: &["openrouter.ai"],
		url: "https://status.openrouter.ai",
		format: Format::Datadog,
		components: &["api - gateway", "/api/v1/"],
	},
	StatusPage {
		hosts: &["api.cortecs.ai"],
		url: "https://status.cortecs.ai",
		format: Format::Phare,
		components: &["chat completions", "models list"],
	},
];

impl StatusPage {
	fn matches(&self, name: &str) -> bool {
		let name = name.to_ascii_lowercase();
		self.components.iter().any(|part| name.contains(part))
	}

	fn status(&self, components: StatusLevel, incidents: Vec<StatusIncident>, now: DateTime<Utc>) -> ProviderStatus {
		ProviderStatus {
			level: incidents.iter().map(|incident| incident.level).fold(components, StatusLevel::max),
			incidents,
			page_url: self.url.to_owned(),
			fetched_at: now,
		}
	}
}

fn component_level(status: &str) -> StatusLevel {
	match status {
		"major_outage" => StatusLevel::MajorOutage,
		"partial_outage" => StatusLevel::PartialOutage,
		"degraded_performance" | "degraded" => StatusLevel::Degraded,
		"under_maintenance" | "maintenance" => StatusLevel::Maintenance,
		_ => StatusLevel::Operational,
	}
}

/// Why a status page could not be read.
#[derive(Debug, thiserror::Error)]
pub enum StatusPageError {
	#[error("the status page could not be reached: {0}")]
	Request(#[from] reqwest::Error),
	#[error("the status page answered in an unknown format")]
	Format,
}

/// The status page covering the host of `base_url`, if any.
#[must_use]
pub fn page_for(base_url: &str) -> Option<&'static StatusPage> {
	let host = reqwest::Url::parse(base_url).ok()?.host_str()?.to_ascii_lowercase();
	PAGES.iter().find(|page| {
		page.hosts
			.iter()
			.any(|known| host == *known || host.strip_suffix(known).is_some_and(|rest| rest.ends_with('.')))
	})
}

/// Reads `page` now.
///
/// # Errors
/// Returns a [`StatusPageError`] when the page cannot be fetched or read.
pub async fn fetch(page: &StatusPage) -> Result<ProviderStatus, StatusPageError> {
	let (path, parse): (&str, Parser) = match page.format {
		Format::Statuspage => ("api/v2/summary.json", statuspage::parse),
		Format::Datadog => ("config.json", datadog::parse),
		Format::Phare => ("data?page=1", phare::parse),
	};
	let body = omniference::adapter::shared_http_client()
		.get(format!("{}/{path}", page.url))
		.timeout(TIMEOUT)
		.send()
		.await?
		.error_for_status()?
		.text()
		.await?;
	parse(&body, page, Utc::now()).ok_or(StatusPageError::Format)
}
