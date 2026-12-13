//! Provider status pages (HEN-27): what the public status page of a provider's service reports, polled in the
//! background and stored as notices. Which pages belong to which provider is decided by the provider's kind and base URL
//! host in [`sources::PAGES`]; each page format is one adapter in `sources/`.

pub mod sources;

use crate::types::notices::Notice;
use crate::types::providers::Provider;
use chrono::{DateTime, Utc};
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

/// How a status page rates the service, from best to worst.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum StatusLevel {
	Operational,
	Maintenance,
	Degraded,
	PartialOutage,
	MajorOutage,
}

/// An open incident or a maintenance in progress, as the provider names it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StatusIncident {
	pub external_id: String,
	pub name: String,
	pub level: StatusLevel,
	pub url: Option<String>,
}

/// What a provider's status page reports right now.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProviderStatus {
	pub level: StatusLevel,
	pub incidents: Vec<StatusIncident>,
	pub page_url: String,
	/// What the snapshot was read from (`StatusSource::key`); `Notice::reconcile` stores it only for providers that
	/// still read the same source.
	pub source: String,
	pub fetched_at: DateTime<Utc>,
}

impl StatusLevel {
	pub(crate) fn key(self) -> &'static str {
		match self {
			Self::Operational => "operational",
			Self::Maintenance => "maintenance",
			Self::Degraded => "degraded",
			Self::PartialOutage => "partial_outage",
			Self::MajorOutage => "major_outage",
		}
	}

	pub(crate) fn severity(self) -> &'static str {
		match self {
			Self::Operational | Self::Maintenance => "info",
			Self::Degraded | Self::PartialOutage => "warning",
			Self::MajorOutage => "critical",
		}
	}
}

impl ProviderStatus {
	/// Downloads each feed the enabled system providers need once, then reads every provider's pages from them.
	/// Failed polls leave the previous notices to expire.
	///
	/// # Errors
	/// Returns a database error if providers cannot be read or a snapshot cannot be stored.
	pub async fn refresh(pool: &PgPool) -> Result<(), sqlx::Error> {
		let mut watched: HashMap<String, (sources::StatusSource, Vec<Uuid>)> = HashMap::new();
		for provider in Provider::list_enabled_system(pool).await? {
			if let Some(source) = sources::source_for(&provider.kind, &provider.base_url, &provider.paths) {
				watched.entry(source.key()).or_insert_with(|| (source, Vec::new())).1.push(provider.id);
			}
		}
		let feeds: HashSet<String> = watched.values().flat_map(|(source, _)| source.feeds()).collect();
		let bodies: HashMap<String, String> = futures_util::future::join_all(feeds.into_iter().map(|feed| async move {
			match sources::download(&feed).await {
				Ok(body) => Some((feed, body)),
				Err(error) => {
					tracing::warn!(feed, %error, "provider status feed could not be read");
					None
				}
			}
		}))
		.await
		.into_iter()
		.flatten()
		.collect();
		let now = Utc::now();
		let bodies = &bodies;
		let results = futures_util::future::join_all(watched.into_iter().map(|(key, (source, ids))| async move {
			match source.read(bodies, now) {
				Some(status) => Notice::reconcile(pool, &ids, &status).await,
				None => {
					tracing::warn!(source = key, "provider status could not be read");
					Notice::mark_unavailable(pool, &ids).await
				}
			}
		}))
		.await;
		results.into_iter().collect()
	}
}
