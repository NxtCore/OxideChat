use serde::Deserialize;

#[derive(Default, Deserialize)]
pub struct NoticeQuery {
	pub source: Option<String>,
	pub level: Option<String>,
	pub state: Option<String>,
}

#[derive(Default, Deserialize)]
pub struct MuteNotice {
	pub muted: bool,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ManualNoticeInput {
	pub title: String,
	pub level: super::NoticeLevel,
	pub body: Option<String>,
	pub link: Option<String>,
	pub dismissible: bool,
	pub starts_at: Option<chrono::DateTime<chrono::Utc>>,
	pub ends_at: Option<chrono::DateTime<chrono::Utc>>,
	pub assignments: crate::types::ReplaceAssignmentsRequest,
}

#[derive(Deserialize)]
pub struct NoticeSearch {
	pub q: Option<String>,
}
