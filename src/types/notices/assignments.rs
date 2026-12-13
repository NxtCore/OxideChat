use super::Notice;
use super::rows::TargetRow;
use crate::types::{AppError, AssignmentKind, AssignmentTarget, AssignmentsResponse, ReplaceAssignmentsRequest};
use crate::utils::response::ErrorCode;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

const KINDS: &[AssignmentKind] = &[
	AssignmentKind::Everyone,
	AssignmentKind::Team,
	AssignmentKind::User,
	AssignmentKind::Model,
	AssignmentKind::Preset,
	AssignmentKind::Provider,
];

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
	targets.extend(rows.into_iter().map(AssignmentTarget::from));
	AssignmentsResponse {
		kinds: KINDS.to_vec(),
		single: false,
		roles: Vec::new(),
		targets,
	}
}

impl Notice {
	pub(crate) async fn options(pool: &PgPool, query: &str) -> Result<AssignmentsResponse, sqlx::Error> {
		let rows = sqlx::query_as!(
			TargetRow,
			r#"
			SELECT kind AS "kind!", id AS "id!", label AS "label!" FROM (
				SELECT *, row_number() OVER (PARTITION BY kind ORDER BY lower(label), id) AS position
				FROM notice_candidates WHERE strpos(lower(label),lower($1)) > 0
			) ranked WHERE position <= 50 ORDER BY kind,position"#,
			query.trim()
		)
		.fetch_all(pool)
		.await?;
		Ok(response(true, rows))
	}

	pub(crate) async fn assignments(pool: &PgPool, id: &Uuid) -> Result<AssignmentsResponse, AppError> {
		let everyone = sqlx::query_scalar!("SELECT everyone FROM notices WHERE id=$1 AND source='manual'", id)
			.fetch_optional(pool)
			.await?
			.ok_or(ErrorCode::NotFound)?;
		let rows = sqlx::query_as!(
			TargetRow,
			r#"
			SELECT CASE WHEN a.user_id IS NOT NULL THEN 'user' WHEN a.team_id IS NOT NULL THEN 'team'
				    WHEN a.model_id IS NOT NULL THEN 'model' WHEN a.provider_id IS NOT NULL THEN 'provider' ELSE 'preset' END AS "kind!",
				   COALESCE(a.user_id,a.team_id,a.model_id,a.preset_id,a.provider_id) AS "id!",
				   COALESCE(u.username,u.email,t.name,mp.name || ' / ' || m.display_name,s.name || ' / ' || s.slug,p.name) AS "label!"
			FROM notice_assignments a
			LEFT JOIN users u ON u.id=a.user_id LEFT JOIN teams t ON t.id=a.team_id
			LEFT JOIN models m ON m.id=a.model_id LEFT JOIN providers mp ON mp.id=m.provider_id
			LEFT JOIN model_presets s ON s.id=a.preset_id LEFT JOIN providers p ON p.id=a.provider_id
			WHERE a.notice_id=$1 ORDER BY 1,3"#,
			id
		)
		.fetch_all(pool)
		.await?;
		Ok(response(everyone, rows))
	}

	pub(super) async fn write_targets(tx: &mut Transaction<'_, Postgres>, id: &Uuid, req: &ReplaceAssignmentsRequest) -> Result<(), AppError> {
		if req.targets.is_empty() || !req.is_valid_for(KINDS) || req.targets.iter().any(|target| target.role.is_some()) {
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
			"UPDATE notices SET everyone=$2, model_scoped=$3, updated_at=clock_timestamp() WHERE id=$1 AND source='manual'",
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
			FROM notice_candidates WHERE (kind='user' AND id=ANY($2)) OR (kind='team' AND id=ANY($3))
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
