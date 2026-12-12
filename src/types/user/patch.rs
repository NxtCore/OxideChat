use crate::types::user::User;
use crate::logging::AuditLog;
use crate::types::{AuditEntry, CreateAdminUserRequest, Role, RoleActor, RoleError, Team};
use serde_json::json;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

impl User {
	pub async fn update(&mut self, pool: &PgPool, email: Option<&str>, username: Option<&str>) -> Result<(), sqlx::Error> {
		let new_email = email.unwrap_or(&self.email);
		let new_username = username.unwrap_or(&self.username);

		let updated = sqlx::query_as::<_, User>("UPDATE users SET email = $2, username = $3, updated_at = NOW() WHERE id = $1 RETURNING *")
			.bind(self.id)
			.bind(new_email)
			.bind(new_username)
			.fetch_one(pool)
			.await?;

		*self = updated;
		Ok(())
	}

	/// Deletes the user unless nobody could manage roles afterwards.
	///
	/// # Errors
	/// Returns [`RoleError::LockOut`] when the user was the last one able to manage roles, and the database error when a statement fails.
	pub async fn delete(&self, pool: &PgPool) -> Result<bool, RoleError> {
		let mut tx = pool.begin().await?;
		let held_before = Role::lock_managers(&mut tx).await?;
		crate::types::rag::KnowledgeBase::delete_user_personal(&mut tx, &self.id).await?;
		let result = sqlx::query("DELETE FROM users WHERE id = $1").bind(self.id).execute(&mut *tx).await?;
		Role::check_managers_kept(&mut tx, held_before).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_access();
		Ok(result.rows_affected() > 0)
	}

	/// Disables the user, signs them out everywhere and revokes their personal API keys, or enables them again
	/// without bringing revoked keys back. Returns whether the state changed. The actor must outrank the user, checked
	/// under the role-manager lock and the user's row lock, so a promotion cannot slip in between.
	///
	/// # Errors
	/// Returns [`RoleError::Outranked`] when the user holds a permission the actor does not, [`RoleError::LockOut`] when
	/// disabling would leave nobody able to manage roles, and the database error when a statement fails.
	pub async fn set_disabled(&self, pool: &PgPool, actor: &RoleActor<'_>, disabled: bool) -> Result<bool, RoleError> {
		let actor_id = actor.id;
		let mut tx = pool.begin().await?;
		Role::lock_managers(&mut tx).await?;
		sqlx::query!("SELECT id FROM users WHERE id = $1 FOR UPDATE", self.id).fetch_optional(&mut *tx).await?;
		actor.check_outranks(&mut *tx, self).await?;
		let Some(revoked_keys) = Self::set_disabled_in(&mut tx, &self.id, Some(actor_id), disabled).await? else {
			return Ok(false);
		};
		let entry = AuditEntry {
			event: if disabled { "user_disabled" } else { "user_enabled" },
			actor_id,
			target_type: "user",
			target_id: &self.id,
			metadata: json!({ "revoked_keys": revoked_keys }),
		};
		AuditLog::write(&mut tx, entry).await?;
		tx.commit().await?;
		crate::types::gateway::cache::invalidate_access();
		Ok(true)
	}

	/// The disabling or enabling step of [`Self::set_disabled`] inside the caller's transaction, without audit or cache invalidation.
	/// Returns the number of revoked keys, or `None` when the user already was in that state.
	///
	/// # Errors
	/// Returns [`RoleError::LockOut`] when disabling would leave nobody able to manage roles, and the database error when a statement fails.
	pub(crate) async fn set_disabled_in(tx: &mut Transaction<'_, Postgres>, user_id: &Uuid, actor_id: Option<&Uuid>, disabled: bool) -> Result<Option<u64>, RoleError> {
		let held_before = Role::lock_managers(tx).await?;
		let changed = sqlx::query!(
			"UPDATE users SET disabled_at = CASE WHEN $2 THEN NOW() END, disabled_by = CASE WHEN $2 THEN $3::uuid END, updated_at = NOW()
			 WHERE id = $1 AND (disabled_at IS NULL) = $2",
			user_id,
			disabled,
			actor_id
		)
		.execute(&mut **tx)
		.await?
		.rows_affected() > 0;
		if !changed {
			return Ok(None);
		}
		if !disabled {
			return Ok(Some(0));
		}
		sqlx::query!("DELETE FROM sessions WHERE user_id = $1", user_id).execute(&mut **tx).await?;
		let revoked = sqlx::query!("UPDATE gateway_api_keys SET revoked_at = NOW(), revoked_by = $2 WHERE user_id = $1 AND revoked_at IS NULL", user_id, actor_id)
			.execute(&mut **tx)
			.await?
			.rows_affected();
		Role::check_managers_kept(tx, held_before).await?;
		Ok(Some(revoked))
	}

	/// Creates a local account with its defaults, roles and teams in one transaction; nothing is stored when a step fails.
	///
	/// # Errors
	/// Returns [`RoleError::TeamManaged`] when a team SCIM manages is among the teams, and the database error when a statement
	/// fails, for example a foreign key violation for a team that does not exist.
	pub async fn create_with_assignments(pool: &PgPool, request: &CreateAdminUserRequest, password_hash: &str) -> Result<Self, RoleError> {
		let mut tx = pool.begin().await?;
		let user = Self::create(&mut *tx, &request.email, &request.username, password_hash).await?;
		user.initialize_defaults(&mut tx).await?;
		sqlx::query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = ANY($2)")
			.bind(user.id)
			.bind(&request.roles)
			.execute(&mut *tx)
			.await?;
		if let Some(team_ids) = &request.team_ids {
			if Team::joins_managed_team(&mut tx, &user.id, team_ids).await? {
				return Err(RoleError::TeamManaged);
			}
			Team::replace_user_teams(&mut tx, &user.id, team_ids).await?;
		}
		tx.commit().await?;
		Ok(user)
	}

	#[cfg(test)]
	pub async fn set_roles(&self, pool: &PgPool, role_names: &[String]) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;

		sqlx::query("DELETE FROM user_roles WHERE user_id = $1").bind(self.id).execute(&mut *tx).await?;

		for role_name in role_names {
			sqlx::query(
				"INSERT INTO user_roles (user_id, role_id)
                 SELECT $1, id FROM roles WHERE name = $2
                 ON CONFLICT DO NOTHING",
			)
			.bind(self.id)
			.bind(role_name)
			.execute(&mut *tx)
			.await?;
		}

		tx.commit().await?;
		Ok(())
	}

	pub async fn assign_role(&self, pool: &PgPool, role_name: &str) -> Result<(), sqlx::Error> {
		sqlx::query(
			"INSERT INTO user_roles (user_id, role_id)
             SELECT $1, id FROM roles WHERE name = $2",
		)
		.bind(self.id)
		.bind(role_name)
		.execute(pool)
		.await?;
		Ok(())
	}

	/// Sets a new password and signs the user out everywhere, so whoever knew the old one loses access.
	///
	/// # Errors
	///
	/// Returns a database error when a write fails; nothing is changed then.
	pub async fn set_password(&self, pool: &PgPool, password_hash: &str) -> Result<(), sqlx::Error> {
		let mut tx = pool.begin().await?;
		sqlx::query("UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1")
			.bind(self.id)
			.bind(password_hash)
			.execute(&mut *tx)
			.await?;
		sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(self.id).execute(&mut *tx).await?;
		tx.commit().await
	}
}
