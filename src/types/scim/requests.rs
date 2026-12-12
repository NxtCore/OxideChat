use serde::Deserialize;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CreateScimTokenRequest {
	pub name: String,
	pub provider_id: Uuid,
}

/// `startIndex`, `count`, `filter` and `excludedAttributes` of `GET /Users` and `GET /Groups`.
#[derive(Debug, Deserialize)]
pub struct ScimListQuery {
	pub filter: Option<String>,
	#[serde(rename = "startIndex")]
	pub start_index: Option<i64>,
	pub count: Option<i64>,
	#[serde(rename = "excludedAttributes")]
	pub excluded_attributes: Option<String>,
}

impl ScimListQuery {
	/// Whether `excludedAttributes` leaves out `members`, as Entra ID and Okta ask when they only look a group up.
	#[must_use]
	pub fn excludes_members(&self) -> bool {
		self.excluded_attributes.as_deref().is_some_and(|attributes| attributes.split(',').any(|attribute| attribute.trim().eq_ignore_ascii_case("members")))
	}
}
