use super::repository::Lookup;
use super::{ScimContext, ScimError, ScimUserRow, UserChange};
use crate::logging::AuditLog;
use crate::types::oauth::username_base;
use crate::types::{Role, User};
use serde_json::json;
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

impl ScimContext {
	/// Creates a user, or links the user this provider's SSO already created (same subject as `externalId`, same email or
	/// `userName`) instead of making a second account. Returns the user and whether a new account was created.
	///
	/// Every SCIM write takes the role-manager lock first and then the user's row, in the order admin changes take them, so
	/// they never deadlock and two writes for the same user run one after the other.
	///
	/// # Errors
	/// Returns `uniqueness` when SCIM already manages a user with this `userName` or `externalId`, when the lookups name
	/// different accounts, or when an account SCIM may not see uses the email; `mutability` when creating the user inactive
	/// would leave nobody able to manage roles.
	pub async fn create(&self, pool: &PgPool, change: &UserChange) -> Result<(ScimUserRow, bool), ScimError> {
		let user_name = change.user_name.as_deref().ok_or(ScimError::invalid_value("user_name_required"))?;
		let email = change.email.as_deref().ok_or(ScimError::invalid_value("email_required"))?;
		let username = User::unique_username(pool, &username_base(user_name.split('@').next(), &Uuid::new_v4().simple().to_string())).await?;
		let mut tx = pool.begin().await?;
		Role::lock_managers(&mut tx).await?;
		let (id, current_email, event) = match self.matching(&mut tx, change).await? {
			Some(found) => {
				let user = self.lock_visible(&mut tx, &found.id).await?.ok_or(ScimError::uniqueness("user_exists"))?;
				(user.id, user.email, "scim_user_linked")
			}
			None => (Self::insert_user(&mut tx, email, &username).await?, email.to_owned(), "scim_user_created"),
		};
		let deactivated = self.apply(&mut tx, &id, &current_email, change).await?;
		self.audit(&mut tx, event, &id, change).await?;
		tx.commit().await?;
		if deactivated {
			crate::types::gateway::cache::invalidate_access();
		}
		let user = self.find(pool, &id).await?.ok_or(ScimError::internal())?;
		Ok((user, event == "scim_user_created"))
	}

	/// The one unlinked visible account the request's `userName`, `externalId` and email point to, if any.
	async fn matching(&self, tx: &mut Transaction<'_, Postgres>, change: &UserChange) -> Result<Option<ScimUserRow>, ScimError> {
		let lookups = [
			Lookup { user_name: change.user_name.as_deref(), ..Lookup::default() },
			Lookup { external_id: change.external_id.as_ref().and_then(Option::as_deref), ..Lookup::default() },
			Lookup { email: change.email.as_deref(), ..Lookup::default() },
		];
		let mut found: Option<ScimUserRow> = None;
		for lookup in lookups.iter().filter(|lookup| lookup.user_name.or(lookup.external_id).or(lookup.email).is_some()) {
			for user in self.select(&mut **tx, lookup, 1, 0).await? {
				if user.user_name.is_some() {
					return Err(ScimError::uniqueness("user_exists"));
				}
				match &found {
					Some(other) if other.id != user.id => return Err(ScimError::uniqueness("conflicting_match")),
					Some(_) => {}
					None => found = Some(user),
				}
			}
		}
		Ok(found)
	}

	/// Locks the user's row and returns them if this token may still see them.
	async fn lock_visible(&self, tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<Option<ScimUserRow>, sqlx::Error> {
		sqlx::query!("SELECT id FROM users WHERE id = $1 FOR UPDATE", id).fetch_optional(&mut **tx).await?;
		self.find(&mut **tx, id).await
	}

	async fn insert_user(tx: &mut Transaction<'_, Postgres>, email: &str, username: &str) -> Result<Uuid, ScimError> {
		let taken = sqlx::query_scalar!(r#"SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1)) AS "taken!""#, email).fetch_one(&mut **tx).await?;
		if taken {
			return Err(ScimError::uniqueness("email_taken"));
		}
		let user = sqlx::query_as!(
			User,
			"INSERT INTO users (email, username, auth_method) VALUES ($1, $2, 'oauth')
			 RETURNING id, email, username, password_hash, auth_method, disabled_at, created_at",
			email,
			username
		)
		.fetch_one(&mut **tx)
		.await?;
		sqlx::query!("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = 'user'", user.id).execute(&mut **tx).await?;
		user.initialize_defaults(tx).await?;
		Ok(user.id)
	}

	/// Applies `change` to a visible user in one transaction (replace and patch), and bumps `meta.lastModified` even when
	/// nothing differs, so the identity provider sees its write landed.
	///
	/// # Errors
	/// Returns `not_found` for a user this token may not see, `uniqueness` for a taken `userName`, `externalId` or email, and
	/// `mutability` when deactivating would leave nobody able to manage roles.
	pub async fn update(&self, pool: &PgPool, id: &Uuid, change: &UserChange, event: &str) -> Result<ScimUserRow, ScimError> {
		let mut tx = pool.begin().await?;
		Role::lock_managers(&mut tx).await?;
		let user = self.lock_visible(&mut tx, id).await?.ok_or(ScimError::not_found())?;
		let deactivated = self.apply(&mut tx, id, &user.email, change).await?;
		self.audit(&mut tx, event, id, change).await?;
		tx.commit().await?;
		if deactivated {
			crate::types::gateway::cache::invalidate_access();
		}
		self.find(pool, id).await?.ok_or(ScimError::not_found())
	}

	/// Writes the active state first (its lockout check counts role managers before anything else changed), then links the
	/// user to this provider when needed and writes the rest; returns whether the active state changed.
	async fn apply(&self, tx: &mut Transaction<'_, Postgres>, id: &Uuid, current_email: &str, change: &UserChange) -> Result<bool, ScimError> {
		let changed = match change.active {
			Some(active) => User::set_disabled_in(tx, id, None, !active).await?.is_some(),
			None => false,
		};
		self.link(tx, id, change.user_name.as_deref().unwrap_or(current_email), change).await?;
		sqlx::query!("UPDATE users SET email = COALESCE($2, email), updated_at = NOW() WHERE id = $1", id, change.email)
			.execute(&mut **tx)
			.await
			.map_err(|error| if crate::types::is_unique_violation(&error) { ScimError::uniqueness("email_taken") } else { error.into() })?;
		Ok(changed)
	}

	/// Stores the user's SCIM link for this provider and the `userName` and `externalId` the change sets. A new link takes
	/// `user_name` and the change's `externalId` (also a clear); without one it keeps the SSO subject SCIM already showed,
	/// unless another account holds that value, so only an `externalId` the request asks for can be refused as taken.
	async fn link(&self, tx: &mut Transaction<'_, Postgres>, id: &Uuid, user_name: &str, change: &UserChange) -> Result<(), sqlx::Error> {
		let external_id = change.external_id.as_ref();
		sqlx::query!(
			"INSERT INTO scim_users (provider, user_id, user_name, external_id)
			 VALUES ($1::varchar, $2, $3, CASE WHEN $4 THEN $5 ELSE (
				SELECT ui.provider_user_id FROM user_identities ui
				WHERE ui.user_id = $2 AND ui.provider = $1::varchar
				  AND NOT EXISTS (SELECT 1 FROM scim_users s WHERE s.provider = $1::varchar AND s.external_id = ui.provider_user_id)
				ORDER BY ui.created_at LIMIT 1
			 ) END)
			 ON CONFLICT (provider, user_id) DO NOTHING",
			self.provider,
			id,
			user_name,
			external_id.is_some(),
			external_id.and_then(Option::as_deref)
		)
		.execute(&mut **tx)
		.await?;
		sqlx::query!(
			"UPDATE scim_users SET user_name = COALESCE($3, user_name), external_id = CASE WHEN $4 THEN $5 ELSE external_id END
			 WHERE provider = $1 AND user_id = $2",
			self.provider,
			id,
			change.user_name,
			external_id.is_some(),
			external_id.and_then(Option::as_deref)
		)
		.execute(&mut **tx)
		.await?;
		Ok(())
	}

	async fn audit(&self, tx: &mut Transaction<'_, Postgres>, event: &str, id: &Uuid, change: &UserChange) -> Result<(), sqlx::Error> {
		let fields: Vec<&str> = [
			("userName", change.user_name.is_some()),
			("externalId", change.external_id.is_some()),
			("email", change.email.is_some()),
			("active", change.active.is_some()),
		]
		.into_iter()
		.filter_map(|(name, set)| set.then_some(name))
		.collect();
		let metadata = json!({
			"scim_token_id": self.token_id,
			"scim_token_name": self.token_name,
			"provider": self.provider,
			"fields": fields,
			"active": change.active,
		});
		AuditLog::write_without_actor(tx, event, "user", id, &metadata).await
	}
}
