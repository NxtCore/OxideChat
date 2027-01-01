//! Notices that the configuration file sets.

use super::{ManualNoticeInput, Notice, NoticeLevel};
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::types::{AppError, ManagedTargets};
use crate::utils::response::ErrorCode;
use chrono::{DateTime, Utc};
use sqlx::{PgConnection, PgExecutor, Postgres, Transaction};
use uuid::Uuid;

/// A notice of an administrator with what the configuration file can set.
#[derive(Debug, PartialEq, Eq, sqlx::FromRow)]
pub struct StoredNotice {
	pub id: Uuid,
	pub title: String,
	pub level: NoticeLevel,
	pub body: Option<String>,
	pub link: Option<String>,
	pub dismissible: bool,
	pub starts_at: Option<DateTime<Utc>>,
	pub ends_at: Option<DateTime<Utc>>,
}

impl StoredNotice {
	/// The notices that administrators wrote. Those that did not end yet come first.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn list(executor: impl PgExecutor<'_>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as(
			"SELECT id, title, level, body, link, dismissible, starts_at, ends_at FROM notices WHERE source = 'manual' \
			 ORDER BY ends_at <= NOW() NULLS FIRST, created_at DESC, id",
		)
		.fetch_all(executor)
		.await
	}

	/// Whether the notice already is what the file describes.
	#[must_use]
	pub fn matches(&self, wanted: &ManualNoticeInput) -> bool {
		self.title == wanted.title
			&& self.level == wanted.level
			&& self.body == wanted.body
			&& self.link == wanted.link
			&& self.dismissible == wanted.dismissible
			&& self.starts_at == wanted.starts_at
			&& self.ends_at == wanted.ends_at
	}
}

impl Notice {
	/// The notices that administrators wrote, locked against changes. Those that did not end yet come first.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_manual(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<StoredNotice>, sqlx::Error> {
		sqlx::query("SELECT 1 FROM notices WHERE source = 'manual' FOR UPDATE").execute(&mut **tx).await?;
		StoredNotice::list(&mut **tx).await
	}

	/// Creates the notice, or makes the one with `id` what `wanted` describes. Who sees it follows in
	/// [`Self::store_managed_targets`].
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: Option<&Uuid>, wanted: &ManualNoticeInput) -> Result<Uuid, AppError> {
		let Some(id) = id else {
			return Ok(wanted.insert(tx).await?);
		};
		wanted.update(tx, *id).await?;
		Ok(*id)
	}

	/// Shows a notice of the file to exactly these targets, and returns whether that changed something. A name that is not
	/// known shows it to nobody instead of to everyone.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_targets(tx: &mut Transaction<'_, Postgres>, id: &Uuid, targets: &ManagedTargets) -> Result<bool, sqlx::Error> {
		let flags = sqlx::query("UPDATE notices SET everyone = $2, model_scoped = $3 WHERE id = $1 AND (everyone, model_scoped) IS DISTINCT FROM ($2, $3)")
			.bind(id)
			.bind(targets.everyone)
			.bind(targets.is_scoped)
			.execute(&mut **tx)
			.await?;
		let removed = sqlx::query(
			"DELETE FROM notice_assignments WHERE notice_id = $1 AND (user_id IS NOT NULL OR NOT COALESCE(team_id = ANY($2), model_id = ANY($3), preset_id = ANY($4), provider_id = ANY($5)))",
		)
		.bind(id)
		.bind(&targets.team_ids)
		.bind(&targets.model_ids)
		.bind(&targets.preset_ids)
		.bind(&targets.provider_ids)
		.execute(&mut **tx)
		.await?;
		let added = sqlx::query(
			r"
			INSERT INTO notice_assignments (notice_id, team_id, model_id, preset_id, provider_id)
			SELECT $1, * FROM (
				SELECT id AS team_id, NULL::uuid AS model_id, NULL::uuid AS preset_id, NULL::uuid AS provider_id FROM UNNEST($2::uuid[]) id
				UNION ALL SELECT NULL, id, NULL, NULL FROM UNNEST($3::uuid[]) id
				UNION ALL SELECT NULL, NULL, id, NULL FROM UNNEST($4::uuid[]) id
				UNION ALL SELECT NULL, NULL, NULL, id FROM UNNEST($5::uuid[]) id
			) target
			ON CONFLICT DO NOTHING
			",
		)
		.bind(id)
		.bind(&targets.team_ids)
		.bind(&targets.model_ids)
		.bind(&targets.preset_ids)
		.bind(&targets.provider_ids)
		.execute(&mut **tx)
		.await?;
		Ok(flags.rows_affected() + removed.rows_affected() + added.rows_affected() > 0)
	}

	/// Ends the notice now, unless it ended before. One that did not start yet loses its start, which may not be after
	/// the end.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn end(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query(
			"UPDATE notices SET starts_at = CASE WHEN starts_at < NOW() THEN starts_at END, ends_at = NOW(), updated_at = clock_timestamp() \
			 WHERE id = $1 AND (ends_at IS NULL OR ends_at > NOW())",
		)
		.bind(id)
		.execute(&mut **tx)
		.await?;
		Ok(())
	}

	/// Refuses a change while the configuration file sets the notice.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid) -> Result<(), AppError> {
		if ConfigFileEntries::manages(connection, EntityKind::Notice, &[*id]).await? {
			return Err(ErrorCode::ManagedByConfigFile.into());
		}
		Ok(())
	}
}
