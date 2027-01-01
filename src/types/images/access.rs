use crate::config::Config;
use crate::types::{AppError, AssignmentKind, AssignmentTarget, AssignmentsResponse, AuthUser, ReplaceAssignmentsRequest};
use crate::utils::response::ErrorCode;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::collections::HashSet;
use uuid::Uuid;

/// Who may use the Images page while it is on; everyone unless an admin chose.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImagesPageAccess {
	pub everyone: bool,
	pub team_ids: Vec<Uuid>,
	pub user_ids: Vec<Uuid>,
}

impl Default for ImagesPageAccess {
	fn default() -> Self {
		Self {
			everyone: true,
			team_ids: Vec::new(),
			user_ids: Vec::new(),
		}
	}
}

impl From<&ReplaceAssignmentsRequest> for ImagesPageAccess {
	fn from(request: &ReplaceAssignmentsRequest) -> Self {
		Self {
			everyone: request.targets.iter().any(|target| target.kind == AssignmentKind::Everyone),
			team_ids: request.ids(AssignmentKind::Team),
			user_ids: request.ids(AssignmentKind::User),
		}
	}
}

impl ImagesPageAccess {
	pub const ASSIGNMENT_KINDS: [AssignmentKind; 3] = [AssignmentKind::Everyone, AssignmentKind::Team, AssignmentKind::User];

	/// Whether both choose the same teams and users, in any order.
	#[must_use]
	pub fn is_same(&self, other: &Self) -> bool {
		let set = |ids: &[Uuid]| ids.iter().copied().collect::<HashSet<Uuid>>();
		self.everyone == other.everyone && set(&self.team_ids) == set(&other.team_ids) && set(&self.user_ids) == set(&other.user_ids)
	}

	/// Whether the user is among those chosen here, directly or through a team.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn includes(&self, pool: &PgPool, user_id: &Uuid) -> Result<bool, sqlx::Error> {
		if self.everyone || self.user_ids.contains(user_id) {
			return Ok(true);
		}
		if self.team_ids.is_empty() {
			return Ok(false);
		}
		sqlx::query_scalar!(
			r#"SELECT EXISTS (SELECT 1 FROM team_members WHERE user_id = $1 AND team_id = ANY($2)) AS "exists!""#,
			user_id,
			&self.team_ids
		)
		.fetch_one(pool)
		.await
	}

	/// Refuses a user who may not use the Images page, or everyone while it is off.
	///
	/// # Errors
	///
	/// `InsufficientPermissions`, or the database error.
	pub async fn require(pool: &PgPool, user: &AuthUser) -> Result<(), AppError> {
		if Config::get().allows_images(pool, &user.id).await? {
			Ok(())
		} else {
			Err(ErrorCode::InsufficientPermissions.into())
		}
	}

	/// The chosen targets that still exist.
	///
	/// # Errors
	///
	/// Returns the database error when the query fails.
	pub async fn assignments(&self, pool: &PgPool) -> Result<AssignmentsResponse, sqlx::Error> {
		let rows = sqlx::query!(
			r#"
			SELECT kind AS "kind!", id AS "id!", label AS "label!" FROM assignment_candidates
			WHERE (kind = 'team' AND id = ANY($1)) OR (kind = 'user' AND id = ANY($2))
			ORDER BY kind, lower(label), id
			"#,
			&self.team_ids,
			&self.user_ids
		)
		.fetch_all(pool)
		.await?;
		let everyone = self.everyone.then(|| AssignmentTarget {
			kind: AssignmentKind::Everyone,
			id: None,
			label: String::new(),
			inherited: false,
			owner: false,
			role: None,
		});
		Ok(AssignmentsResponse {
			kinds: Self::ASSIGNMENT_KINDS.to_vec(),
			single: false,
			roles: Vec::new(),
			targets: everyone.into_iter().chain(rows.into_iter().map(|row| (row.kind, row.id, row.label, false).into())).collect(),
		})
	}
}
