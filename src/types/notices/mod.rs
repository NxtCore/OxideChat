//! Notices shown above the chat composer (HEN-27): one shape for every source, so the frontend renders them all
//! the same way. Provider status pages are the first source; admin notices (HEN-169) are planned as the next.

use crate::types::models::{Model, ModelViewer};
use crate::types::provider_status::ProviderStatus;
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum NoticeLevel {
	Info,
	Warning,
	Critical,
}

/// A notice with its text already in the user's language. `provider_id` limits it to models of that provider;
/// without it, it concerns everyone.
#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Notice {
	pub id: String,
	pub level: NoticeLevel,
	pub title: String,
	pub body: Option<String>,
	pub link: Option<String>,
	pub dismissible: bool,
	pub provider_id: Option<Uuid>,
}

impl Notice {
	/// The notices for the providers `user_id` may use.
	///
	/// # Errors
	/// Returns the database error when the user's providers cannot be listed.
	pub async fn list_for_user(pool: &PgPool, user_id: &Uuid) -> Result<Vec<Self>, sqlx::Error> {
		let providers = Model::list_providers_for_user(pool, ModelViewer { user_id }).await?;
		Ok(ProviderStatus::notices(&providers))
	}
}
