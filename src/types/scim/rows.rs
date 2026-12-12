use chrono::{DateTime, Utc};
use uuid::Uuid;

/// A user SCIM may see, with its SCIM link when it has one (`user_name` is `None` for an SSO user not linked yet).
#[derive(Debug)]
pub struct ScimUserRow {
	pub id: Uuid,
	pub email: String,
	pub username: String,
	pub disabled_at: Option<DateTime<Utc>>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
	pub user_name: Option<String>,
	pub external_id: Option<String>,
	pub total: i64,
}
