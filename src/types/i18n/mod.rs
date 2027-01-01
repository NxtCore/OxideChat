use crate::types::BaseType;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

mod config_file;
mod repository;
mod requests;
mod responses;
mod rows;

pub use config_file::ManagedTranslation;
pub use requests::*;
pub use responses::*;

#[derive(Debug, Serialize, Deserialize, FromRow)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Translation {
	pub id: Uuid,
	pub language: String,
	pub key_path: String,
	pub value: String,
	pub is_override: bool,
	/// Whether the configuration file sets it, so it cannot be changed here.
	#[sqlx(default)]
	pub managed_by_config_file: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

impl BaseType for Translation {}
