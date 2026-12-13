use super::Notice;
use super::rows::TargetRow;
use crate::types::{AppError, AssignmentKind, AssignmentTarget, AssignmentsResponse, ReplaceAssignmentsRequest};
use crate::utils::response::ErrorCode;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

impl Notice {
	pub(crate) const ASSIGNMENT_KINDS: &[AssignmentKind] = &[
		AssignmentKind::Everyone,
		AssignmentKind::Team,
		AssignmentKind::User,
		AssignmentKind::Model,
		AssignmentKind::Preset,
		AssignmentKind::Provider,
	];
}

fn response(everyone: bool, rows: Vec<TargetRow>) -> AssignmentsResponse {
	let mut targets = Vec::with_capacity(rows.len() + usize::from(everyone));
	if everyone {
		targets.push(AssignmentTarget {
			kind: AssignmentKind::Everyone,
			id: None,
			label: String::new(),
			inherited: false,
			owner: false,
			role: None,
		});
	}
	targets.extend(
		rows.into_iter()
			.filter_map(|row| Some(AssignmentTarget::from((row.kind?, row.id?, row.label?, false)))),
	);
	AssignmentsResponse {
		kinds: Notice::ASSIGNMENT_KINDS.to_vec(),
		single: false,
		roles: Vec::new(),
		targets,
	}
}

impl Notice {
	pub(crate) async fn assignments(pool: &PgPool, id: &Uuid) -> Result<AssignmentsResponse, AppError> {
		let rows = sqlx::query_as!(
			TargetRow,
			r#"
			SELECT n.everyone, c.kind AS "kind?", c.id AS "id?", c.label AS "label?"
			FROM notices n
			LEFT JOIN notice_assignments a ON a.notice_id=n.id
			LEFT JOIN assignment_candidates c ON c.id=COALESCE(a.user_id,a.team_id,a.model_id,a.preset_id,a.provider_id)
				AND c.kind=CASE WHEN a.user_id IS NOT NULL THEN 'user' WHEN a.team_id IS NOT NULL THEN 'team'
				    WHEN a.model_id IS NOT NULL THEN 'model' WHEN a.provider_id IS NOT NULL THEN 'provider' ELSE 'preset' END
			WHERE n.id=$1 AND n.source='manual' ORDER BY c.kind,c.label,c.id"#,
			id
		)
		.fetch_all(pool)
		.await?;
		let everyone = rows.first().ok_or(ErrorCode::NotFound)?.everyone;
		Ok(response(everyone, rows))
	}

	pub(super) async fn write_targets(tx: &mut Transaction<'_, Postgres>, id: &Uuid, req: &ReplaceAssignmentsRequest) -> Result<(), AppError> {
		if req.targets.is_empty() || !req.is_valid_for(Self::ASSIGNMENT_KINDS) || req.targets.iter().any(|target| target.role.is_some()) {
			return Err(ErrorCode::ValidationFailed.into());
		}
		let users = req.ids(AssignmentKind::User);
		let teams = req.ids(AssignmentKind::Team);
		let models = req.ids(AssignmentKind::Model);
		let presets = req.ids(AssignmentKind::Preset);
		let providers = req.ids(AssignmentKind::Provider);
		let everyone = users.is_empty() && teams.is_empty();
		let scoped = !(models.is_empty() && presets.is_empty() && providers.is_empty());
		if !everyone && req.targets.iter().any(|target| target.kind == AssignmentKind::Everyone) {
			return Err(ErrorCode::ValidationFailed.into());
		}
		let result = sqlx::query!(
			"UPDATE notices SET everyone=$2, model_scoped=$3 WHERE id=$1 AND source='manual'",
			id,
			everyone,
			scoped
		)
		.execute(&mut **tx)
		.await?;
		if result.rows_affected() == 0 {
			return Err(ErrorCode::NotFound.into());
		}
		sqlx::query!("DELETE FROM notice_assignments WHERE notice_id=$1", id).execute(&mut **tx).await?;
		let inserted = sqlx::query!(
			r#"
			INSERT INTO notice_assignments(notice_id,user_id,team_id,model_id,preset_id,provider_id)
			SELECT $1, CASE WHEN kind='user' THEN id END, CASE WHEN kind='team' THEN id END,
			    CASE WHEN kind='model' THEN id END, CASE WHEN kind='preset' THEN id END, CASE WHEN kind='provider' THEN id END
			FROM assignment_candidates WHERE (kind='user' AND id=ANY($2)) OR (kind='team' AND id=ANY($3))
			    OR (kind='model' AND id=ANY($4)) OR (kind='preset' AND id=ANY($5)) OR (kind='provider' AND id=ANY($6))"#,
			id,
			&users,
			&teams,
			&models,
			&presets,
			&providers
		)
		.execute(&mut **tx)
		.await
		.map_err(|e| AppError::foreign_key_or(e, ErrorCode::ValidationFailed))?;
		if inserted.rows_affected() != (users.len() + teams.len() + models.len() + presets.len() + providers.len()) as u64 {
			return Err(ErrorCode::ValidationFailed.into());
		}
		Ok(())
	}
}
