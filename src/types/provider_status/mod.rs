//! Provider status pages (HEN-27): what the public status page of a provider's service reports, polled in the
//! background and kept in memory. Which page belongs to which provider is decided by the provider's base URL host in
//! [`sources::PAGES`]; each page format is one adapter in `sources/`.

pub mod sources;

use crate::i18n::I18n;
use crate::types::models::ProviderTab;
use crate::types::notices::{Notice, NoticeLevel};
use crate::types::providers::Provider;
use arc_swap::ArcSwap;
use chrono::{DateTime, Duration, Utc};
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::LazyLock;
use uuid::Uuid;

/// A status older than this is dropped when its page cannot be read again, so an old outage is not shown forever.
const STALE_AFTER_MINUTES: i64 = 15;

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

	/// A notice for every provider in `providers` whose status page reports trouble.
	#[must_use]
	pub fn notices(providers: &[ProviderTab]) -> Vec<Notice> {
		let statuses = STATUSES.load();
		providers.iter().filter_map(|provider| statuses.get(&provider.id)?.notice(provider)).collect()
	}

	/// The notice for `provider`, or `None` while its page reports no trouble.
	#[must_use]
	pub fn notice(&self, provider: &ProviderTab) -> Option<Notice> {
		let (level, key) = match self.level {
			StatusLevel::Operational => return None,
			StatusLevel::Maintenance => (NoticeLevel::Info, "maintenance"),
			StatusLevel::Degraded => (NoticeLevel::Warning, "degraded"),
			StatusLevel::PartialOutage => (NoticeLevel::Warning, "partial_outage"),
			StatusLevel::MajorOutage => (NoticeLevel::Critical, "major_outage"),
		};
		let args = HashMap::from([("provider".to_owned(), provider.name.clone())]);
		let names: Vec<&str> = self.incidents.iter().map(|incident| incident.name.as_str()).collect();
		Some(Notice {
			id: format!("provider_status:{}", provider.id),
			level,
			title: I18n::get().translate(&format!("notices.provider_status.{key}"), &Some(args)),
			body: (!names.is_empty()).then(|| names.join(" · ")),
			link: Some(
				self.incidents
					.iter()
					.find_map(|incident| incident.url.clone())
					.unwrap_or_else(|| self.page_url.clone()),
			),
			dismissible: true,
			provider_id: Some(provider.id),
		})
	}
}
