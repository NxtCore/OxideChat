use super::{ScimProviderSummary, ScimTokenResponse};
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

/// A token row joined with its sign-in provider.
pub(super) struct TokenRow {
	pub id: Uuid,
	pub name: String,
	pub provider_id: Uuid,
	pub provider_name: String,
	pub provider_slug: String,
	pub last_four: String,
	pub created_at: DateTime<Utc>,
	pub last_used_at: Option<DateTime<Utc>>,
	pub revoked_at: Option<DateTime<Utc>>,
}

/// A token that authenticated a request.
#[derive(sqlx::FromRow)]
pub(super) struct ActiveTokenRow {
	pub id: Uuid,
	pub name: String,
	pub last_used_at: Option<DateTime<Utc>>,
	pub provider: String,
}

impl TokenRow {
	pub(super) fn into_response(self, managed_by_config_file: bool) -> ScimTokenResponse {
		ScimTokenResponse {
			id: self.id,
			name: self.name,
			provider: ScimProviderSummary {
				id: self.provider_id,
				name: self.provider_name,
				slug: self.provider_slug,
			},
			last_four: self.last_four,
			created_at: self.created_at,
			last_used_at: self.last_used_at,
			revoked_at: self.revoked_at,
			managed_by_config_file,
		}
	}
}

/// A team SCIM manages as a group for the token's sign-in provider.
#[derive(Debug)]
pub struct ScimGroupRow {
	pub id: Uuid,
	pub name: String,
	pub external_id: Option<String>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
	pub total: i64,
}

/// A member of a SCIM group.
#[derive(Debug)]
pub struct ScimGroupMember {
	pub team_id: Uuid,
	pub user_id: Uuid,
	pub username: String,
}
