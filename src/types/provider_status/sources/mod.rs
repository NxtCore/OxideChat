//! Status page adapters. [`PAGES`] says which status page belongs to which API host and in which format it is
//! read. To add a provider whose page uses a known format, add one entry; to add a format, add a file with its
//! `parse` function, a [`Format`] variant and its arm in [`fetch`].

pub mod statuspage;

use super::ProviderStatus;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(15);

/// How a status page is read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
	/// Atlassian Statuspage's `/api/v2/summary.json`, which other status page hosts serve too.
	Statuspage,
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
		components: &["api"],
	},
	StatusPage {
		hosts: &["api.anthropic.com"],
		url: "https://status.claude.com",
		format: Format::Statuspage,
		components: &["api"],
	},
];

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
	let client = omniference::adapter::shared_http_client();
	match page.format {
		Format::Statuspage => {
			let body = client
				.get(format!("{}/api/v2/summary.json", page.url))
				.timeout(TIMEOUT)
				.send()
				.await?
				.error_for_status()?
				.text()
				.await?;
			statuspage::parse(&body, page, chrono::Utc::now()).ok_or(StatusPageError::Format)
		}
	}
}
