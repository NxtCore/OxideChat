use super::{ScimContext, ScimUserRow, UserFilter};
use sqlx::{PgExecutor, PgPool};
use uuid::Uuid;

/// What to look a user up by; every field that is set must match.
#[derive(Default)]
pub(super) struct Lookup<'a> {
	pub id: Option<&'a Uuid>,
	pub user_name: Option<&'a str>,
	pub external_id: Option<&'a str>,
	pub email: Option<&'a str>,
}

/// A page of the users SCIM may see, and how many there are in all.
pub struct ScimUserPage {
	pub total: i64,
	pub users: Vec<ScimUserRow>,
}

impl ScimContext {
	/// Users this token may see, oldest first: accounts without a password that SCIM created or linked for the token's sign-in
	/// provider, or that signed in through it. Local accounts are never visible, so SCIM can never change a break-glass admin.
	/// A user not linked yet shows (and matches) their email as `userName` and the provider's subject as `externalId`; once
	/// linked, only the stored values count, so a removed `externalId` stays removed.
	pub(super) async fn select(&self, executor: impl PgExecutor<'_>, lookup: &Lookup<'_>, limit: i64, offset: i64) -> Result<Vec<ScimUserRow>, sqlx::Error> {
		sqlx::query_as!(
			ScimUserRow,
			r#"SELECT u.id, u.email, u.username, u.disabled_at, u.created_at, u.updated_at,
				su.user_name AS "user_name?",
				CASE WHEN su.user_id IS NULL THEN sso.provider_user_id ELSE su.external_id END AS "external_id?",
				COUNT(*) OVER () AS "total!"
			 FROM users u
			 LEFT JOIN scim_users su ON su.user_id = u.id AND su.provider = $1
			 LEFT JOIN LATERAL (
				SELECT ui.provider_user_id FROM user_identities ui WHERE ui.user_id = u.id AND ui.provider = $1 ORDER BY ui.created_at LIMIT 1
			 ) sso ON TRUE
			 WHERE u.password_hash IS NULL
			   AND (su.user_id IS NOT NULL OR sso.provider_user_id IS NOT NULL)
			   AND ($2::uuid IS NULL OR u.id = $2)
			   AND ($3::text IS NULL OR lower(COALESCE(su.user_name, u.email)) = lower($3))
			   AND ($4::text IS NULL OR (CASE WHEN su.user_id IS NULL THEN sso.provider_user_id ELSE su.external_id END) = $4)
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

	/// The IDs among `ids` of users this token may see, by the same rule as [`Self::select`].
	///
	/// # Errors
	/// Returns the database error when the query fails.
	pub async fn visible_user_ids(&self, executor: impl PgExecutor<'_>, ids: &[Uuid]) -> Result<Vec<Uuid>, sqlx::Error> {
		sqlx::query_scalar!(
			r#"SELECT u.id FROM users u
			 WHERE u.id = ANY($2) AND u.password_hash IS NULL
			   AND (EXISTS (SELECT 1 FROM scim_users su WHERE su.user_id = u.id AND su.provider = $1)
			     OR EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = u.id AND ui.provider = $1))"#,
			self.provider,
			ids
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
}
