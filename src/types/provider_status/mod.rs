//! Provider status pages (HEN-27): what the public status page of a provider's service reports, polled in the
//! background and kept in memory. Which page belongs to which provider is decided by the provider's base URL host in
//! [`sources::PAGES`]; each page format is one adapter in `sources/`.

pub mod sources;

use crate::types::providers::Provider;
use arc_swap::ArcSwap;
use chrono::{DateTime, Duration, Utc};
use serde::Serialize;
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::LazyLock;
use uuid::Uuid;

/// A status older than this is dropped when its page cannot be read again, so an old outage is not shown forever.
const STALE_AFTER_MINUTES: i64 = 15;

/// How a status page rates the service, from best to worst.
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum StatusLevel {
	Operational,
	Maintenance,
	Degraded,
	PartialOutage,
	MajorOutage,
}

/// An open incident or a maintenance in progress, as the provider names it.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct StatusIncident {
	pub name: String,
	pub level: StatusLevel,
	pub url: Option<String>,
}

/// What a provider's status page reports right now.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProviderStatus {
	pub level: StatusLevel,
	pub incidents: Vec<StatusIncident>,
	pub page_url: String,
	pub fetched_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProviderStatusResponse {
	pub provider_id: Uuid,
	pub status: ProviderStatus,
}

static STATUSES: LazyLock<ArcSwap<HashMap<Uuid, ProviderStatus>>> = LazyLock::new(|| ArcSwap::from_pointee(HashMap::new()));

impl ProviderStatus {
	/// Reads the status page of every enabled system provider that has one, each page once, and replaces the
	/// stored statuses. A page that cannot be read keeps its last status until it is stale.
	///
	/// # Errors
	/// Returns the database error when the providers cannot be listed.
	pub async fn refresh(pool: &PgPool) -> Result<(), sqlx::Error> {
		let mut pages: HashMap<&'static str, (&'static sources::StatusPage, Vec<Uuid>)> = HashMap::new();
		for provider in Provider::list_enabled_system(pool).await? {
			if let Some(page) = sources::page_for(&provider.base_url) {
				pages.entry(page.url).or_insert((page, Vec::new())).1.push(provider.id);
			}
		}
		let results = futures_util::future::join_all(pages.into_values().map(|(page, ids)| async move { (page, ids, sources::fetch(page).await) })).await;
		let previous = STATUSES.load();
		let fresh_since = Utc::now() - Duration::minutes(STALE_AFTER_MINUTES);
		let mut next = HashMap::new();
		for (page, ids, result) in results {
			match result {
				Ok(status) => next.extend(ids.into_iter().map(|id| (id, status.clone()))),
				Err(error) => {
					tracing::warn!(page = page.url, %error, "provider status page could not be read");
					next.extend(
						ids.into_iter()
							.filter_map(|id| previous.get(&id).filter(|status| status.fetched_at > fresh_since).map(|status| (id, status.clone()))),
					);
				}
			}
		}
		STATUSES.store(std::sync::Arc::new(next));
		Ok(())
	}

	/// The stored statuses of `provider_ids` that have one.
	#[must_use]
	pub fn for_providers(provider_ids: impl IntoIterator<Item = Uuid>) -> Vec<ProviderStatusResponse> {
		let statuses = STATUSES.load();
		provider_ids
			.into_iter()
			.filter_map(|provider_id| {
				statuses.get(&provider_id).map(|status| ProviderStatusResponse {
					provider_id,
					status: status.clone(),
				})
			})
			.collect()
	}
}
