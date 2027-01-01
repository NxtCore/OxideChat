use chrono::{DateTime, Utc};
use serde::Serialize;
use uuid::Uuid;

/// A sign-in provider a SCIM token can be tied to.
#[derive(Debug, Serialize, sqlx::FromRow)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ScimProviderSummary {
	pub id: Uuid,
	pub name: String,
	pub slug: String,
}

/// A SCIM token without its secret.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ScimTokenResponse {
	pub id: Uuid,
	pub name: String,
	pub provider: ScimProviderSummary,
	pub last_four: String,
	pub created_at: DateTime<Utc>,
	pub last_used_at: Option<DateTime<Utc>>,
	pub revoked_at: Option<DateTime<Utc>>,
	/// Whether the configuration file sets it, so it cannot be revoked here.
	pub managed_by_config_file: bool,
}

/// The tokens, and the sign-in providers a new one can be tied to.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ScimTokensResponse {
	pub tokens: Vec<ScimTokenResponse>,
	pub providers: Vec<ScimProviderSummary>,
}

/// A new token; `secret` is shown this one time.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CreatedScimTokenResponse {
	pub token: ScimTokenResponse,
	pub secret: String,
}
