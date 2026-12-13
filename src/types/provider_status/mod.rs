//! Provider status pages (HEN-27): what the public status page of a provider's service reports, polled in the
//! background and stored as notices. Which page belongs to which provider is decided by the provider's base URL host in
//! [`sources::PAGES`]; each page format is one adapter in `sources/`.

pub mod sources;

use crate::types::notices::Notice;
use crate::types::providers::Provider;
use chrono::{DateTime, Utc};
use sqlx::PgPool;
use std::collections::HashMap;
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
	/// Polls each configured page once. Failed polls leave the previous notices to expire.
	///
	/// # Errors
	/// Returns a database error if providers cannot be read or a snapshot cannot be stored.
	pub async fn refresh(pool: &PgPool) -> Result<(), sqlx::Error> {
		let mut pages: HashMap<&str, (&sources::StatusPage, Vec<Uuid>)> = HashMap::new();
		for provider in Provider::list_enabled_system(pool).await? {
			if let Some(page) = sources::page_for(&provider.base_url) {
				pages.entry(page.url).or_insert_with(|| (page, Vec::new())).1.push(provider.id);
			}
		}
		let results = futures_util::future::join_all(pages.into_values().map(|(page, ids)| async move {
			match sources::fetch(page).await {
				Ok(status) => Notice::reconcile(pool, &ids, &status).await,
				Err(error) => {
					tracing::warn!(page = page.url, %error, "provider status page could not be read");
					Notice::mark_unavailable(pool, &ids).await
				}
			}
		}))
		.await;
		results.into_iter().collect()
	}
}
