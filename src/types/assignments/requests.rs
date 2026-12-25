use super::AssignmentKind;
use serde::Deserialize;
use uuid::Uuid;

/// Editors that use the shared candidate search. No default context grants access.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum AssignmentContext {
	Notices,
	Budgets,
	Guardrails,
	#[serde(rename = "interactive_ui")]
	InteractiveUi,
	Images,
}

#[derive(Deserialize)]
pub struct AssignmentOptionsQuery {
	pub context: AssignmentContext,
	pub kind: Option<AssignmentKind>,
	pub provider_id: Option<Uuid>,
	pub q: Option<String>,
	/// Include the model dropdown filters. Provider assignment targets are controlled by kind.
	#[serde(default)]
	pub include_provider_filters: bool,
}
