use serde::Deserialize;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CreateScimTokenRequest {
	pub name: String,
	pub provider_id: Uuid,
}

/// `startIndex`, `count` and `filter` of `GET /Users`.
#[derive(Debug, Deserialize)]
pub struct ScimListQuery {
	pub filter: Option<String>,
	#[serde(rename = "startIndex")]
	pub start_index: Option<i64>,
	pub count: Option<i64>,
}
