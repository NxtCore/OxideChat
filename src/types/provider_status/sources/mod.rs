//! Status page adapters. [`PAGES`] says which status page belongs to which API host and in which format it is
//! read, and [`source_for`] picks every page that concerns one provider. To add a provider whose page uses a known
//! format, add one entry; to add a format, add a file with its `parse` function, a [`Format`] variant and its arm
//! in [`StatusSource::read`].

pub mod datadog;
pub mod google_cloud;
pub mod phare;
pub mod rss;
pub mod statuspage;

use super::{ProviderStatus, StatusIncident, StatusLevel};
use crate::types::providers::{ProviderKind, ProviderPaths};
use chrono::{DateTime, Utc};
use std::collections::HashMap;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(15);
const REGION: &str = "{region}";
const SUMMARY: &str = "api/v2/summary.json";

/// Google Cloud products (`status.cloud.google.com/products.json`): Gemini on Vertex, and the online prediction and
/// Model Garden products that cover partner models such as Claude, managed open models and dedicated endpoints.
pub const VERTEX_GEMINI: &str = "Z0FZJAMvEB4j3NbCJs6B";
pub const VERTEX_ONLINE_PREDICTION: &str = "sdXM79fz1FS6ekNpu37K";
pub const VERTEX_MODEL_GARDEN: &str = "7epurefatFsU8InDYyU7";

/// How a status page is read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
	/// Atlassian Statuspage's `/api/v2/summary.json`, which other status page hosts serve too.
	Statuspage,
	/// A Statuspage summary read for the listed components only: when none matches, nothing counts, so a cloud
	/// offering's component on its vendor's page never raises the whole page.
	StatuspageComponents,
	/// Datadog public status pages with grouped components and incident history.
	Datadog,
	/// Phare's current component impacts and active events.
	Phare,
	/// Azure's RSS feed of open widespread issues, with the affected services and regions as categories.
	AzureRss,
	/// An AWS Health Dashboard RSS feed of one service in one region, one item per update.
	AwsRss,
	/// Google Cloud's `incidents.json`, matched by product ID (`components`) and location.
	GoogleCloud,
}

/// The status page of the service behind one or more API hosts.
#[derive(Debug, PartialEq, Eq)]
pub struct StatusPage {
	/// API hosts the page covers; a provider's base URL host matches one exactly or as a subdomain. `{region}` in a
	/// host stands for the provider's region inside that DNS label.
	pub hosts: &'static [&'static str],
	/// The only provider kind the page concerns; `None` for every kind.
	pub kind: Option<ProviderKind>,
	pub url: &'static str,
	/// The feed's path below `url`; `{region}` stands for the provider's region.
	pub feed: &'static str,
	pub format: Format,
	/// Case-insensitive parts of the names of the components that concern the API (or their group's); empty
	/// counts every component. When none matches, because the page renamed them, every component counts, except
	/// on cloud feeds, which count only what matches.
	pub components: &'static [&'static str],
}

pub const PAGES: &[StatusPage] = &[
	StatusPage {
		hosts: &["api.openai.com"],
		kind: None,
		url: "https://status.openai.com",
		feed: SUMMARY,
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
		kind: None,
		url: "https://status.claude.com",
		feed: SUMMARY,
		format: Format::Statuspage,
		components: &["api"],
	},
	StatusPage {
		hosts: &["api.mistral.ai", "api.eu.mistral.ai", "api.us.mistral.ai"],
		kind: None,
		url: "https://status.mistral.ai",
		feed: SUMMARY,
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
		kind: None,
		url: "https://status.openrouter.ai",
		feed: "config.json",
		format: Format::Datadog,
		components: &["api - gateway", "/api/v1/"],
	},
	StatusPage {
		hosts: &["api.cortecs.ai"],
		kind: None,
		url: "https://status.cortecs.ai",
		feed: "data?page=1",
		format: Format::Phare,
		components: &["chat completions", "models list"],
	},
	StatusPage {
		hosts: &["openai.azure.com", "services.ai.azure.com"],
		kind: None,
		url: "https://azure.status.microsoft/en-us/status",
		feed: "feed/",
		format: Format::AzureRss,
		components: &["azure openai", "foundry models", "azure ai services"],
	},
	StatusPage {
		hosts: &["services.ai.azure.com"],
		kind: Some(ProviderKind::Anthropic),
		url: "https://status.claude.com",
		feed: SUMMARY,
		format: Format::StatuspageComponents,
		components: &["claude in microsoft foundry"],
	},
	StatusPage {
		hosts: &["claude.googleapis.com"],
		kind: None,
		url: "https://status.claude.com",
		feed: SUMMARY,
		format: Format::StatuspageComponents,
		components: &["claude models on google cloud (anthropic managed)"],
	},
	StatusPage {
		hosts: &["bedrock-mantle.{region}.api.aws", "bedrock-runtime.{region}.amazonaws.com"],
		kind: None,
		url: "https://status.aws.amazon.com",
		feed: "rss/bedrock-{region}.rss",
		format: Format::AwsRss,
		components: &[],
	},
	StatusPage {
		hosts: &["{region}-aiplatform.googleapis.com", "aiplatform.{region}.rep.googleapis.com", "aiplatform.googleapis.com"],
		kind: None,
		url: "https://status.cloud.google.com",
		feed: "incidents.json",
		format: Format::GoogleCloud,
		components: &[VERTEX_GEMINI, VERTEX_ONLINE_PREDICTION, VERTEX_MODEL_GARDEN],
	},
	StatusPage {
		hosts: &["prediction.vertexai.goog"],
		kind: None,
		url: "https://status.cloud.google.com",
		feed: "incidents.json",
		format: Format::GoogleCloud,
		components: &[VERTEX_ONLINE_PREDICTION, VERTEX_MODEL_GARDEN],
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
			source: self.url.to_owned(),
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

/// The status pages that concern one provider and the region (or location) its host or paths name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatusSource {
	pub pages: Vec<&'static StatusPage>,
	pub region: Option<String>,
}

impl StatusSource {
	/// The page a provider's notices link to.
	#[must_use]
	pub fn url(&self) -> &'static str {
		self.pages.first().map_or("", |page| page.url)
	}

	fn feed(&self, page: &StatusPage) -> String {
		format!("{}/{}", page.url, page.feed.replace(REGION, self.region.as_deref().unwrap_or_default()))
	}

	/// The feeds to download, each once per run however many providers read it.
	pub fn feeds(&self) -> impl Iterator<Item = String> + '_ {
		self.pages.iter().map(|page| self.feed(page))
	}

	/// What identifies the source: providers with the same key share one snapshot. Pages that share a feed but watch
	/// different components get different keys.
	#[must_use]
	pub fn key(&self) -> String {
		let pages: Vec<String> = self.pages.iter().map(|page| format!("{}[{}]", self.feed(page), page.components.join(","))).collect();
		format!("{}#{}", pages.join(" "), self.region.as_deref().unwrap_or_default())
	}

	/// Reads every page of the source from the downloaded `bodies`; `None` when one is missing or unreadable.
	#[must_use]
	pub fn read(&self, bodies: &HashMap<String, String>, now: DateTime<Utc>) -> Option<ProviderStatus> {
		let mut level = StatusLevel::Operational;
		let mut incidents = Vec::new();
		for page in &self.pages {
			let body = bodies.get(&self.feed(page))?;
			let status = match page.format {
				Format::Statuspage | Format::StatuspageComponents => statuspage::parse(body, page, now),
				Format::Datadog => datadog::parse(body, page, now),
				Format::Phare => phare::parse(body, page, now),
				Format::AzureRss => rss::azure(body, page, now),
				Format::AwsRss => rss::aws(body, page, now),
				Format::GoogleCloud => google_cloud::parse(body, page, self.region.as_deref(), now),
			}?;
			level = level.max(status.level);
			incidents.extend(status.incidents.into_iter().map(|incident| StatusIncident {
				url: incident.url.or_else(|| Some(page.url.to_owned())),
				..incident
			}));
		}
		Some(ProviderStatus {
			level,
			incidents,
			page_url: self.url().to_owned(),
			source: self.key(),
			fetched_at: now,
		})
	}
}

fn host_region(pattern: &str, host: &str) -> Option<Option<String>> {
	let mut labels = host.rsplit('.');
	let mut region = None;
	for part in pattern.rsplit('.') {
		let label = labels.next()?;
		match part.split_once(REGION) {
			Some((before, after)) => {
				let inner = label.strip_prefix(before)?.strip_suffix(after)?;
				if inner.is_empty() {
					return None;
				}
				region = Some(inner.to_owned());
			}
			None if part == label => {}
			None => return None,
		}
	}
	Some(region)
}

fn path_location(path: &str) -> Option<String> {
	let mut segments = path.split('/');
	segments.find(|segment| *segment == "locations")?;
	segments.next().filter(|location| !location.is_empty()).map(str::to_ascii_lowercase)
}

/// The status pages covering a provider of `kind` at `base_url`, with the region its host names, else the
/// `/locations/<location>/` segment of its base URL or custom `paths`; `None` when no page covers it.
#[must_use]
pub fn source_for(kind: &ProviderKind, base_url: &str, paths: &ProviderPaths) -> Option<StatusSource> {
	let url = reqwest::Url::parse(base_url).ok()?;
	let host = url.host_str()?.to_ascii_lowercase();
	let mut pages = Vec::new();
	let mut region = None;
	for page in PAGES.iter().filter(|page| page.kind.as_ref().is_none_or(|only| only == kind)) {
		if let Some(found) = page.hosts.iter().find_map(|pattern| host_region(pattern, &host)) {
			region = region.or(found);
			pages.push(page);
		}
	}
	if pages.is_empty() {
		return None;
	}
	let region = region.or_else(|| std::iter::once(url.path()).chain(paths.values().map(String::as_str)).find_map(path_location));
	Some(StatusSource { pages, region })
}

/// Downloads one feed.
///
/// # Errors
/// Returns the request error when the feed cannot be reached or answers with an error status.
pub async fn download(feed: &str) -> Result<String, reqwest::Error> {
	omniference::adapter::shared_http_client()
		.get(feed)
		.timeout(TIMEOUT)
		.send()
		.await?
		.error_for_status()?
		.text()
		.await
}
