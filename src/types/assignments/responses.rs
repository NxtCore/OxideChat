use super::{AssignmentKind, AssignmentTarget};
use crate::types::{Page, models::ProviderTab};
use serde::Serialize;

/// One page of searchable assignment options, separate from the saved targets.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AssignmentOptionsPage {
	#[serde(flatten)]
	#[cfg_attr(test, ts(flatten))]
	pub page: Page<AssignmentTarget>,
	pub total: i64,
	pub kinds: Vec<AssignmentKind>,
	pub providers: Option<Vec<ProviderTab>>,
}
