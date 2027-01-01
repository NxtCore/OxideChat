use rust_decimal::Decimal;
use serde::Deserialize;
use uuid::Uuid;

pub const BUDGET_KINDS: [&str; 2] = ["pooled", "per_user"];
pub const BUDGET_INTERVALS: [&str; 4] = ["daily", "weekly", "monthly", "total"];
pub const BUDGET_RESET_STRATEGIES: [&str; 3] = ["rolling", "anchored", "calendar"];
pub const BUDGET_ON_EXCEED: [&str; 3] = ["block", "warn", "allow"];

#[derive(Debug, Deserialize)]
pub struct ListBudgetsQuery {
	pub search: Option<String>,
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BudgetPayload", optional_fields = nullable))]
pub struct CreateBudgetRequest {
	pub name: String,
	pub description: Option<String>,
	#[cfg_attr(test, ts(type = "string"))]
	pub amount: Decimal,
	pub kind: String,
	pub interval: String,
	pub reset_strategy: String,
	pub on_exceed: String,
	pub is_enabled: Option<bool>,
}

impl CreateBudgetRequest {
	#[must_use]
	pub fn has_valid_enums(&self) -> bool {
		BUDGET_KINDS.contains(&self.kind.as_str())
			&& BUDGET_INTERVALS.contains(&self.interval.as_str())
			&& BUDGET_RESET_STRATEGIES.contains(&self.reset_strategy.as_str())
			&& BUDGET_ON_EXCEED.contains(&self.on_exceed.as_str())
	}
}

#[derive(Debug, Deserialize)]
pub struct UpdateBudgetRequest {
	pub name: Option<String>,
	pub description: Option<Option<String>>,
	pub amount: Option<Decimal>,
	pub kind: Option<String>,
	pub interval: Option<String>,
	pub reset_strategy: Option<String>,
	pub on_exceed: Option<String>,
	pub is_enabled: Option<bool>,
}

impl UpdateBudgetRequest {
	#[must_use]
	pub fn has_valid_enums(&self) -> bool {
		self.kind.as_deref().is_none_or(|kind| BUDGET_KINDS.contains(&kind))
			&& self.interval.as_deref().is_none_or(|interval| BUDGET_INTERVALS.contains(&interval))
			&& self.reset_strategy.as_deref().is_none_or(|reset_strategy| BUDGET_RESET_STRATEGIES.contains(&reset_strategy))
			&& self.on_exceed.as_deref().is_none_or(|on_exceed| BUDGET_ON_EXCEED.contains(&on_exceed))
	}
}

#[derive(Debug, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "BudgetResetPayload", optional_fields = nullable))]
pub struct BudgetResetRequest {
	pub assignment_id: Option<Uuid>,
	pub budget_id: Option<Uuid>,
	pub team_id: Option<Uuid>,
	pub user_id: Option<Uuid>,
	pub kind: Option<String>,
	pub reason: Option<String>,
}
