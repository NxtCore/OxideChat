use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum NoticeLevel {
	Info,
	Warning,
	Critical,
}

#[derive(Debug, Serialize, PartialEq, Eq, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum NoticeSource {
	Manual,
	ProviderStatus,
}

#[derive(Debug, Serialize, PartialEq, Eq, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum NoticeState {
	Active,
	Muted,
	Resolved,
	Disabled,
	Stale,
}

/// A localized composer notice. A provider ID restricts it to models of that provider.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Notice {
	pub id: Uuid,
	pub level: NoticeLevel,
	pub title: String,
	pub body: Option<String>,
	pub link: Option<String>,
	pub dismissible: bool,
	pub provider_id: Option<Uuid>,
	pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AdminNotice {
	pub notice: Notice,
	pub provider_name: Option<String>,
	pub source: NoticeSource,
	pub state: NoticeState,
	pub muted: bool,
	pub provider_muted: bool,
	pub created_at: DateTime<Utc>,
	pub resolved_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct NoticeProvider {
	pub id: Uuid,
	pub name: String,
	pub page_url: Option<&'static str>,
	pub status: String,
	pub checked_at: Option<DateTime<Utc>>,
	pub muted: bool,
}
