use super::rows::GuardRuleRow;
use super::{EVENT_GUARD_RULE_ASSIGNMENTS_UPDATED, EVENT_GUARD_RULE_UPDATED};
use super::{GuardError, GuardMode, GuardRule, GuardRuleInput, GuardStage};
use crate::types::flow::FlowGraph;
use crate::types::{AssignmentKind, ReplaceAssignmentsRequest};
use serde_json::json;
use sqlx::PgPool;
use sqlx::types::Json;
use uuid::Uuid;

fn includes_everyone(req: &ReplaceAssignmentsRequest) -> bool {
	req.targets.iter().any(|target| target.kind == AssignmentKind::Everyone)
}

impl GuardRule {
	/// Replaces a rule's settings, bumps its version and audits the change in one transaction, with the rule locked so
	/// the audit names the version it replaced.
	///
	/// # Errors
	///
	/// `NotFound`, `ManagedByConfigFile` when the configuration file sets the rule, `Conflict` when `input.version` is not the stored one, or the database error; nothing is changed then.
	pub async fn update(pool: &PgPool, id: &Uuid, actor_id: &Uuid, input: &GuardRuleInput) -> Result<Self, GuardError> {
		let mut tx = pool.begin().await?;
		let before: Self = sqlx::query_as!(
			GuardRuleRow,
			r#"SELECT id, name, description, enabled, mode AS "mode: GuardMode", priority, flow AS "flow: Json<serde_json::Value>", applies_to, stage AS "stage: GuardStage", version, created_at, updated_at FROM guard_rules WHERE id = $1 FOR UPDATE"#,
			id
		)
		.fetch_optional(&mut *tx)
		.await?
		.ok_or(GuardError::NotFound)?
		.into();
		Self::check_not_in_file(&mut tx, id).await?;
		if input.version.is_some_and(|version| version != before.version) {
			return Err(GuardError::Conflict);
		}
		let applies_to: Vec<String> = input.applies_to.iter().map(|source| source.as_str().to_string()).collect();
		let rule: Self = sqlx::query_as!(
			GuardRuleRow,
			r#"
			UPDATE guard_rules
			SET name = $2, description = $3, enabled = $4, mode = $5, priority = $6, flow = $7, applies_to = $8,
			    version = version + 1, updated_at = NOW()
			WHERE id = $1
			RETURNING id, name, description, enabled, mode AS "mode: GuardMode", priority, flow AS "flow: Json<serde_json::Value>", applies_to, stage AS "stage: GuardStage", version, created_at, updated_at
			"#,
			id,
			input.name.trim(),
			input.description.as_deref().map(str::trim).filter(|s| !s.is_empty()),
			input.enabled,
			input.mode as GuardMode,
			input.priority,
			Json(&input.flow) as Json<&FlowGraph>,
			&applies_to
		)
		.fetch_one(&mut *tx)
		.await?
		.into();
		Self::audit(&mut tx, EVENT_GUARD_RULE_UPDATED, actor_id, &rule.id, json!({ "before": before, "after": rule })).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_guards();
		Ok(rule)
	}

	/// Makes the request's targets the rule's only targets and audits the change in one transaction; the rule is locked
	/// first, so two replacements at once do not merge their targets.
	///
	/// # Errors
	///
	/// Returns `ManagedByConfigFile` when the configuration file sets the rule, or the database error (a foreign key violation for a target that does not exist); nothing is changed then.
	pub async fn replace_assignments(&self, pool: &PgPool, actor_id: &Uuid, req: &ReplaceAssignmentsRequest) -> Result<(), GuardError> {
		let everyone = includes_everyone(req);
		let (teams, users, keys) = (req.ids(AssignmentKind::Team), req.ids(AssignmentKind::User), req.ids(AssignmentKind::Key));
		let (models, presets) = (req.ids(AssignmentKind::Model), req.ids(AssignmentKind::Preset));
		let mut tx = pool.begin().await?;
		sqlx::query!("DELETE FROM guard_rule_assignments WHERE rule_id = (SELECT id FROM guard_rules WHERE id = $1 FOR UPDATE)", self.id)
			.execute(&mut *tx)
			.await?;
		Self::check_not_in_file(&mut tx, &self.id).await?;
		sqlx::query!(
			r#"
			INSERT INTO guard_rule_assignments (rule_id, team_id, user_id, api_key_id, model_id, preset_id)
			SELECT $1, t.team_id, t.user_id, t.api_key_id, t.model_id, t.preset_id FROM (
			  SELECT NULL::uuid AS team_id, NULL::uuid AS user_id, NULL::uuid AS api_key_id, NULL::uuid AS model_id, NULL::uuid AS preset_id WHERE $2::bool
			  UNION ALL SELECT unnest($3::uuid[]), NULL, NULL, NULL, NULL
			  UNION ALL SELECT NULL, unnest($4::uuid[]), NULL, NULL, NULL
			  UNION ALL SELECT NULL, NULL, unnest($5::uuid[]), NULL, NULL
			  UNION ALL SELECT NULL, NULL, NULL, unnest($6::uuid[]), NULL
			  UNION ALL SELECT NULL, NULL, NULL, NULL, unnest($7::uuid[])
			) t
			"#,
			self.id,
			everyone,
			&teams,
			&users,
			&keys,
			&models,
			&presets
		)
		.execute(&mut *tx)
		.await?;
		let metadata =
			json!({ "after": { "everyone": everyone, "team_ids": teams, "user_ids": users, "api_key_ids": keys, "model_ids": models, "preset_ids": presets } });
		Self::audit(&mut tx, EVENT_GUARD_RULE_ASSIGNMENTS_UPDATED, actor_id, &self.id, metadata).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_guards();
		Ok(())
	}
}
