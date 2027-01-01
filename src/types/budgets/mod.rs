use crate::types::BaseType;
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

mod config_file;
mod ledger;
mod repository;
mod requests;
mod responses;
mod rows;

pub use config_file::ManagedBudget;
pub use ledger::*;
pub use requests::*;
pub use responses::*;

/// Why a budget change was refused.
#[derive(Debug, thiserror::Error)]
pub enum BudgetChangeError {
	#[error("the configuration file of the server sets this")]
	ManagedByConfigFile,
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize, sqlx::FromRow)]
pub struct Budget {
	pub id: Uuid,
	pub name: String,
	pub description: Option<String>,
	pub amount: Decimal,
	pub kind: String,
	pub interval: String,
	pub reset_strategy: String,
	pub on_exceed: String,
	pub is_enabled: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
pub struct EffectiveBudget {
	pub budget: Budget,
	pub assignment_id: Uuid,
	pub team_id: Option<Uuid>,
	pub user_id: Option<Uuid>,
	pub api_key_id: Option<Uuid>,
	pub assigned_at: DateTime<Utc>,
}

#[derive(Debug, Clone)]
/// Effective budget definition paired with its latest applicable reset timestamp, cached per subject.
pub struct CachedBudgetDef {
	pub effective: EffectiveBudget,
	pub latest_reset_at: Option<DateTime<Utc>>,
}

impl BaseType for Budget {}
