mod accounts;
mod assignments;
pub(crate) mod office;
mod overview;
mod patch;
mod repository;
mod requests;
mod responses;
mod rows;
mod sessions;

pub use office::office_token;
pub use requests::*;
pub use responses::*;

use crate::types::BaseType;
use sqlx::FromRow;
use uuid::Uuid;

#[derive(Clone, Debug, FromRow)]
pub struct User {
	pub id: Uuid,
	pub email: String,
	pub username: String,
	pub password_hash: Option<String>,
	pub auth_method: String,
	pub disabled_at: Option<chrono::DateTime<chrono::Utc>>,
	pub created_at: chrono::DateTime<chrono::Utc>,
}

impl BaseType for User {
	const DEFAULT_PAGE_SIZE: i64 = 20;
}
