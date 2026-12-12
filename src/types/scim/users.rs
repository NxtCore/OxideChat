use super::{ScimContext, ScimError, ScimUserRow, UserChange, UserFilter};
use crate::logging::AuditLog;
use crate::types::User;
use crate::types::oauth::username_base;
use serde_json::json;
use sqlx::{PgExecutor, PgPool, Postgres, Transaction};
use uuid::Uuid;

/// What to look a user up by; every field that is set must match.
#[derive(Default)]
struct Lookup<'a> {
	id: Option<&'a Uuid>,
	user_name: Option<&'a str>,
	external_id: Option<&'a str>,
	email: Option<&'a str>,
}

/// A page of the users SCIM may see, and how many there are in all.
pub struct ScimUserPage {
	pub total: i64,
	pub users: Vec<ScimUserRow>,
}

impl ScimContext {
	/// Users this token may see, oldest first: accounts without a password that SCIM created or linked for the token's sign-in
	/// provider, or that signed in through it. Local accounts are never visible, so SCIM can never change a break-glass admin.
	/// A user not linked yet matches `userName` by email and `externalId` by the provider's subject.
	async fn select(&self, executor: impl PgExecutor<'_>, lookup: &Lookup<'_>, limit: i64, offset: i64) -> Result<Vec<ScimUserRow>, sqlx::Error> {
		sqlx::query_as!(
			ScimUserRow,
			r#"SELECT u.id, u.email, u.username, u.disabled_at, u.created_at, u.updated_at,
				su.user_name AS "user_name?", su.external_id AS "external_id?", COUNT(*) OVER () AS "total!"
			 FROM users u
			 LEFT JOIN scim_users su ON su.user_id = u.id AND su.provider = $1
			 LEFT JOIN LATERAL (
				SELECT ui.provider_user_id FROM user_identities ui WHERE ui.user_id = u.id AND ui.provider = $1 ORDER BY ui.created_at LIMIT 1
			 ) sso ON TRUE
			 WHERE u.password_hash IS NULL
			   AND (su.user_id IS NOT NULL OR sso.provider_user_id IS NOT NULL)
			   AND ($2::uuid IS NULL OR u.id = $2)
			   AND ($3::text IS NULL OR lower(COALESCE(su.user_name, u.email)) = lower($3))
			   AND ($4::text IS NULL OR COALESCE(su.external_id, sso.provider_user_id) = $4)
			   AND ($5::text IS NULL OR lower(u.email) = lower($5))
			 ORDER BY u.created_at, u.id
			 LIMIT $6 OFFSET $7"#,
			self.provider,
			lookup.id,
			lookup.user_name,
			lookup.external_id,
			lookup.email,
			limit,
			offset
		)
		.fetch_all(executor)
		.await
	}

	/// A visible user by ID.
	///
	/// # Errors
	/// Returns the database error when the query fails.
	pub async fn find(&self, executor: impl PgExecutor<'_>, id: &Uuid) -> Result<Option<ScimUserRow>, sqlx::Error> {
		let lookup = Lookup { id: Some(id), ..Lookup::default() };
		Ok(self.select(executor, &lookup, 1, 0).await?.pop())
	}

	/// One page of the visible users, `start_index` counted from 1 as SCIM does.
	///
	/// # Errors
	/// Returns the database error when a query fails.
	pub async fn list(&self, pool: &PgPool, filter: Option<&UserFilter>, start_index: i64, count: i64) -> Result<ScimUserPage, sqlx::Error> {
		let lookup = match filter {
			Some(UserFilter::UserName(name)) => Lookup { user_name: Some(name), ..Lookup::default() },
			Some(UserFilter::ExternalId(id)) => Lookup { external_id: Some(id), ..Lookup::default() },
			None => Lookup::default(),
		};
		let users = self.select(pool, &lookup, count.max(1), start_index - 1).await?;
		let total = match users.first() {
			Some(user) => user.total,
			None => self.select(pool, &lookup, 1, 0).await?.first().map_or(0, |user| user.total),
		};
		let users = if count == 0 { Vec::new() } else { users };
		Ok(ScimUserPage { total, users })
	}

	/// Creates a user, or links the user this provider's SSO already created (same subject as `externalId`, same email or
	/// `userName`) instead of making a second account. Returns the user and whether a new account was created.
	///
	/// # Errors
	/// Returns `uniqueness` when SCIM already manages a user with this `userName` or `externalId`, or when an account SCIM may
	/// not see uses the email; `mutability` when creating the user inactive would leave nobody able to manage roles.
	pub async fn create(&self, pool: &PgPool, change: &UserChange) -> Result<(ScimUserRow, bool), ScimError> {
		let user_name = change.user_name.as_deref().ok_or(ScimError::invalid_value("user_name_required"))?;
		let email = change.email.as_deref().ok_or(ScimError::invalid_value("email_required"))?;
		let external_id = change.external_id.as_ref().and_then(Option::as_deref);
		let mut existing = self.select(pool, &Lookup { user_name: Some(user_name), ..Lookup::default() }, 1, 0).await?;
		if let Some(external_id) = external_id {
			existing.extend(self.select(pool, &Lookup { external_id: Some(external_id), ..Lookup::default() }, 1, 0).await?);
		}
		existing.extend(self.select(pool, &Lookup { email: Some(email), ..Lookup::default() }, 1, 0).await?);
		if existing.iter().any(|user| user.user_name.is_some()) {
			return Err(ScimError::uniqueness("user_exists"));
		}
		let username = match existing.first() {
			Some(_) => None,
			None => Some(User::unique_username(pool, &username_base(user_name.split('@').next(), &Uuid::new_v4().simple().to_string())).await?),
		};
		let mut tx = pool.begin().await?;
		let (id, current_email, event) = match (existing.first(), username) {
			(Some(user), _) => (user.id, user.email.clone(), "scim_user_linked"),
			(None, Some(username)) => (Self::insert_user(&mut tx, email, &username).await?, email.to_owned(), "scim_user_created"),
			(None, None) => return Err(ScimError::internal()),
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

	async fn insert_user(tx: &mut Transaction<'_, Postgres>, email: &str, username: &str) -> Result<Uuid, ScimError> {
		let taken: bool = sqlx::query_scalar!(r#"SELECT EXISTS (SELECT 1 FROM users WHERE lower(email) = lower($1)) AS "taken!""#, email).fetch_one(&mut **tx).await?;
		if taken {
			return Err(ScimError::uniqueness("email_taken"));
		}
		let user: User = sqlx::query_as("INSERT INTO users (email, username, auth_method) VALUES ($1, $2, 'oauth') RETURNING *")
			.bind(email)
			.bind(username)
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
		let user = self.find(&mut *tx, id).await?.ok_or(ScimError::not_found())?;
		let deactivated = self.apply(&mut tx, id, &user.email, change).await?;
		self.audit(&mut tx, event, id, change).await?;
		tx.commit().await?;
		if deactivated {
			crate::types::gateway::cache::invalidate_access();
		}
		self.find(pool, id).await?.ok_or(ScimError::not_found())
	}

	/// Links the user to this provider when needed and writes the change; returns whether the active state changed.
	async fn apply(&self, tx: &mut Transaction<'_, Postgres>, id: &Uuid, current_email: &str, change: &UserChange) -> Result<bool, ScimError> {
		let user_name = change.user_name.as_deref().unwrap_or(current_email);
		sqlx::query!(
			"INSERT INTO scim_users (provider, user_id, user_name) VALUES ($1, $2, $3) ON CONFLICT (provider, user_id) DO NOTHING",
			self.provider,
			id,
			user_name
		)
		.execute(&mut **tx)
		.await?;
		let external_id = change.external_id.as_ref();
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
		sqlx::query!("UPDATE users SET email = COALESCE($2, email), updated_at = NOW() WHERE id = $1", id, change.email)
			.execute(&mut **tx)
			.await
			.map_err(|error| if crate::types::is_unique_violation(&error) { ScimError::uniqueness("email_taken") } else { error.into() })?;
		let Some(active) = change.active else {
			return Ok(false);
		};
		Ok(User::set_disabled_in(tx, id, None, !active).await?.is_some())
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
