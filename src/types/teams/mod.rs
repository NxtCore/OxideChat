mod config_file;
mod repository;
mod requests;
mod responses;
mod user_access;

pub use config_file::ManagedTeam;
pub use requests::*;
pub use responses::*;

use crate::types::{BaseType, ProviderAllowlists, TeamProviderRouting};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use sqlx::types::Json;
use uuid::Uuid;

/// Why a team change was refused.
#[derive(Debug, thiserror::Error)]
pub enum TeamError {
	#[error("an identity provider manages this team's name and members through SCIM")]
	Managed,
	#[error("the configuration file of the server sets this")]
	ManagedByConfigFile,
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

#[derive(Debug, Clone, Copy, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum TeamRole {
	Member,
	Admin,
}

impl TeamRole {
	#[must_use]
	pub fn as_str(self) -> &'static str {
		match self {
			Self::Member => "member",
			Self::Admin => "admin",
		}
	}

	/// Parses a stored role; unknown values are treated as a member.
	#[must_use]
	pub fn from_stored(value: &str) -> Self {
		if value == "admin" { Self::Admin } else { Self::Member }
	}
}

#[derive(Debug, FromRow)]
pub struct Team {
	pub id: Uuid,
	pub name: String,
	pub description: Option<String>,
	pub is_default: bool,
	pub allow_all_models: bool,
	pub budget_id: Option<Uuid>,
	pub default_model_id: Option<Uuid>,
	pub provider_selector_enabled: Option<bool>,
	pub allowed_upstream_providers: Json<ProviderAllowlists>,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
}

impl BaseType for Team {}

impl Team {
	/// The team's overrides of the installation's provider routing settings.
	#[must_use]
	pub fn provider_routing(&self) -> TeamProviderRouting {
		TeamProviderRouting {
			selector_enabled: self.provider_selector_enabled,
			allowed_providers: self.allowed_upstream_providers.0.clone(),
		}
	}
}
