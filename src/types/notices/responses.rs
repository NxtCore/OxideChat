use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, serde::Deserialize, Serialize, PartialEq, Eq, sqlx::Type, schemars::JsonSchema)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum NoticeLevel {
	Info,
	Warning,
	Critical,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, sqlx::Type)]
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
	Scheduled,
	Expired,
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
	pub starts_at: Option<DateTime<Utc>>,
	pub ends_at: Option<DateTime<Utc>>,
	pub source: NoticeSource,
	pub model_ids: Vec<Uuid>,
	pub preset_ids: Vec<Uuid>,
	pub provider_ids: Vec<Uuid>,
}

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AdminNotice {
	pub everyone: bool,
	pub model_scoped: bool,
	pub notice: Notice,
	pub provider_name: Option<String>,
	pub source: NoticeSource,
	pub state: NoticeState,
	pub muted: bool,
	pub provider_muted: bool,
	pub created_at: DateTime<Utc>,
	pub resolved_at: Option<DateTime<Utc>>,
	/// Whether the configuration file sets it, so it cannot be changed here.
	pub managed_by_config_file: bool,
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
