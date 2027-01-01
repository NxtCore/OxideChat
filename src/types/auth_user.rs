//! Authenticated user extractor for handlers.

use crate::types::{AppError, CurrentSession, RequestContext, RoleActor, User};
use crate::utils::response::ErrorCode;
use axum::{extract::FromRequestParts, http::request::Parts};
use sqlx::PgPool;
use std::ops::Deref;

// Internal Types

/// The signed-in user; extraction fails with `NotAuthenticated` when there is none.
#[derive(Debug, Clone)]
pub struct AuthUser {
	pub user: User,
	/// The session making this request.
	pub session: CurrentSession,
}

impl AuthUser {
	/// Checks a permission against the database.
	///
	/// # Errors
	///
	/// Returns `InsufficientPermissions` when the permission is missing and a server error when the lookup fails.
	pub async fn require(&self, pool: &PgPool, permission: &str) -> Result<(), AppError> {
		self.require_permissions(pool, permission).await.map(|_| ())
	}

	/// Checks a permission like [`AuthUser::require`] and returns every permission the user holds, for callers that
	/// need both.
	///
	/// # Errors
	///
	/// Returns `InsufficientPermissions` when the permission is missing and a server error when the lookup fails.
	pub async fn require_permissions(&self, pool: &PgPool, permission: &str) -> Result<Vec<String>, AppError> {
		let permissions = self.user.permissions(pool).await?;
		if permissions.iter().any(|held| User::permission_matches(held, permission)) {
			Ok(permissions)
		} else {
			Err(ErrorCode::InsufficientPermissions.into())
		}
	}

	/// Checks that the user holds at least one of `permissions`.
	///
	/// # Errors
	///
	/// Returns `InsufficientPermissions` when all are missing and a server error when the lookup fails.
	pub async fn require_any(&self, pool: &PgPool, permissions: &[&str]) -> Result<(), AppError> {
		let held = self.user.permissions(pool).await?;
		if permissions.iter().any(|permission| held.iter().any(|held| User::permission_matches(held, permission))) {
			Ok(())
		} else {
			Err(ErrorCode::InsufficientPermissions.into())
		}
	}

	/// The user as a [`RoleActor`] holding `permissions`, as returned by [`AuthUser::require_permissions`].
	#[must_use]
	pub fn role_actor<'a>(&'a self, permissions: &'a [String]) -> RoleActor<'a> {
		RoleActor { id: &self.id, permissions }
	}
}

impl Deref for AuthUser {
	type Target = User;

	fn deref(&self) -> &User {
		&self.user
	}
}

impl<S: Send + Sync> FromRequestParts<S> for AuthUser {
	type Rejection = AppError;

	async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, AppError> {
		parts
			.extensions
			.get::<RequestContext>()
			.and_then(|context| Some(Self { user: context.user.clone()?, session: context.session? }))
			.ok_or_else(|| ErrorCode::NotAuthenticated.into())
	}
}
