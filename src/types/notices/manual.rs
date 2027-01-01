use super::{ManualNoticeInput, Notice, NoticeLevel};
use crate::types::audit::{AuditEntry, AuditLog};
use crate::types::{AppError, ReplaceAssignmentsRequest};
use crate::utils::response::ErrorCode;
use serde_json::json;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

fn nonempty(value: &Option<String>) -> Option<&str> {
	value.as_deref().map(str::trim).filter(|s| !s.is_empty())
}

impl ManualNoticeInput {
	fn validate(&self) -> Result<(), AppError> {
		if self.title.trim().is_empty()
			|| self.title.chars().count() > 160
			|| self.body.as_ref().is_some_and(|s| s.chars().count() > 4000)
			|| self.starts_at.zip(self.ends_at).is_some_and(|(start, end)| start >= end)
		{
			return Err(ErrorCode::ValidationFailed.into());
		}
		if nonempty(&self.link).is_some_and(|link| !Self::is_valid_link(link)) {
			return Err(ErrorCode::ValidationFailed.into());
		}
		Ok(())
	}

	/// Whether users may be sent to this address.
	#[must_use]
	pub fn is_valid_link(link: &str) -> bool {
		reqwest::Url::parse(link).is_ok_and(|url| {
			link.len() <= 2048 && matches!(url.scheme(), "http" | "https") && url.has_host() && url.username().is_empty() && url.password().is_none()
		})
	}

	pub(super) async fn update(&self, tx: &mut Transaction<'_, Postgres>, id: Uuid) -> Result<(), AppError> {
		let updated = sqlx::query!(
			"UPDATE notices SET title=$2,level=$3,body=$4,link=$5,dismissible=$6,starts_at=$7,ends_at=$8,provider_id=NULL,
				updated_at=CASE WHEN (title,level,body,link,dismissible,starts_at,ends_at) IS DISTINCT FROM ($2,$3,$4,$5,$6,$7,$8)
					THEN clock_timestamp() ELSE updated_at END
				WHERE id=$1 AND source='manual'",
			id,
			self.title.trim(),
			self.level as _,
			nonempty(&self.body),
			nonempty(&self.link),
			self.dismissible && self.level != NoticeLevel::Critical,
			self.starts_at,
			self.ends_at
		)
		.execute(&mut **tx)
		.await?;
		if updated.rows_affected() == 0 {
			return Err(ErrorCode::NotFound.into());
		}
		Ok(())
	}

	pub(super) async fn insert(&self, tx: &mut Transaction<'_, Postgres>) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar!(
			"INSERT INTO notices(source,title,level,body,link,dismissible,starts_at,ends_at)
				VALUES ('manual',$1,$2,$3,$4,$5,$6,$7) RETURNING id",
			self.title.trim(),
			self.level as _,
			nonempty(&self.body),
			nonempty(&self.link),
			self.dismissible && self.level != NoticeLevel::Critical,
			self.starts_at,
			self.ends_at
		)
		.fetch_one(&mut **tx)
		.await
	}
}

async fn audit(tx: &mut Transaction<'_, Postgres>, actor: &Uuid, id: &Uuid, event: &str, targets: usize) -> Result<(), sqlx::Error> {
	AuditLog::write(
		tx,
		AuditEntry {
			event,
			actor_id: actor,
			target_type: "notice",
			target_id: id,
			metadata: json!({"targets":targets}),
		},
	)
	.await
}

impl Notice {
	pub(crate) async fn save(pool: &PgPool, actor: &Uuid, id: Option<Uuid>, input: &ManualNoticeInput) -> Result<Uuid, AppError> {
		input.validate()?;
		let mut tx = pool.begin().await?;
		let (id, event) = if let Some(id) = id {
			input.update(&mut tx, id).await?;
			Self::check_not_in_file(&mut tx, &id).await?;
			(id, "notice_updated")
		} else {
			(input.insert(&mut tx).await?, "notice_created")
		};
		Self::write_targets(&mut tx, &id, &input.assignments).await?;
		audit(&mut tx, actor, &id, event, input.assignments.targets.len()).await?;
		tx.commit().await?;
		Ok(id)
	}

	pub(crate) async fn replace_assignments(pool: &PgPool, actor: &Uuid, id: &Uuid, targets: &ReplaceAssignmentsRequest) -> Result<(), AppError> {
		let mut tx = pool.begin().await?;
		Self::write_targets(&mut tx, id, targets).await?;
		Self::check_not_in_file(&mut tx, id).await?;
		audit(&mut tx, actor, id, "notice_assignments_changed", targets.targets.len()).await?;
		tx.commit().await?;
		Ok(())
	}

	pub(crate) async fn delete(pool: &PgPool, actor: &Uuid, id: &Uuid) -> Result<(), AppError> {
		let mut tx = pool.begin().await?;
		let deleted = sqlx::query!("DELETE FROM notices WHERE id=$1 AND source='manual'", id).execute(&mut *tx).await?;
		if deleted.rows_affected() == 0 {
			return Err(ErrorCode::NotFound.into());
		}
		Self::check_not_in_file(&mut tx, id).await?;
		audit(&mut tx, actor, id, "notice_deleted", 0).await?;
		tx.commit().await?;
		Ok(())
	}
}
