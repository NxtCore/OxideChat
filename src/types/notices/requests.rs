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
