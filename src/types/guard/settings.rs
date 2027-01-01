//! Installation settings of the guard: how long its events are kept, and whether its rules check Office documents.

use super::GuardError;
use serde::{Deserialize, Serialize};

/// How many days events are kept when an admin never set it.
pub const DEFAULT_GUARD_RETENTION_DAYS: u16 = 90;
/// At least a week, since rule statistics cover the last seven days.
const MIN_GUARD_RETENTION_DAYS: u16 = 7;
const MAX_GUARD_RETENTION_DAYS: u16 = 3650;

/// Response of `/api/v1/admin/guard/settings`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardSettings {
	/// Events older than this many days are deleted every hour.
	pub retention_days: u16,
	/// Whether rules also check what the Office add-in reads from the open document.
	pub check_documents: bool,
}

/// Body of `PUT /api/v1/admin/guard/settings`; a setting left out stays as it is.
#[derive(Debug, Clone, Copy, Default, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(optional_fields = nullable))]
pub struct UpdateGuardSettings {
	pub retention_days: Option<u16>,
	pub check_documents: Option<bool>,
}

impl Default for GuardSettings {
	fn default() -> Self {
		Self {
			retention_days: DEFAULT_GUARD_RETENTION_DAYS,
			check_documents: false,
		}
	}
}

impl GuardSettings {
	/// These settings with the changes of `update`.
	#[must_use]
	pub fn with(self, update: UpdateGuardSettings) -> Self {
		Self {
			retention_days: update.retention_days.unwrap_or(self.retention_days),
			check_documents: update.check_documents.unwrap_or(self.check_documents),
		}
	}

	/// Checks that events are kept between a week and ten years.
	///
	/// # Errors
	///
	/// `RetentionRange` otherwise.
	pub const fn validate(&self) -> Result<(), GuardError> {
		if self.retention_days < MIN_GUARD_RETENTION_DAYS || self.retention_days > MAX_GUARD_RETENTION_DAYS {
			return Err(GuardError::RetentionRange);
		}
		Ok(())
	}
}
