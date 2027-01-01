//! Installation settings of the guard: how long its events are kept.

use super::GuardError;
use serde::{Deserialize, Serialize};

/// How many days events are kept when an admin never set it.
pub const DEFAULT_GUARD_RETENTION_DAYS: u16 = 90;
/// At least a week, since rule statistics cover the last seven days.
pub const MIN_GUARD_RETENTION_DAYS: u16 = 7;
pub const MAX_GUARD_RETENTION_DAYS: u16 = 3650;

/// Body and response of `/api/v1/admin/guard/settings`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct GuardSettings {
	/// Events older than this many days are deleted every hour.
	pub retention_days: u16,
}

impl Default for GuardSettings {
	fn default() -> Self {
		Self {
			retention_days: DEFAULT_GUARD_RETENTION_DAYS,
		}
	}
}

impl GuardSettings {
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
