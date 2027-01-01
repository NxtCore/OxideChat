use sqlx::FromRow;
use uuid::Uuid;

#[derive(Debug, FromRow)]
pub(super) struct RoleNameRow {
	pub name: String,
}

#[derive(Debug, FromRow)]
pub(super) struct PermissionNameRow {
	pub name: String,
}

#[derive(Debug, FromRow)]
pub(super) struct CountRow {
	pub count: i64,
}

#[derive(Debug, FromRow)]
pub(super) struct UserRoleRow {
	pub user_id: Uuid,
	pub name: String,
}

#[derive(Debug, FromRow)]
pub(super) struct SessionUserRow {
	pub id: Uuid,
	pub email: String,
	pub username: String,
	pub password_hash: Option<String>,
	pub auth_method: String,
	pub disabled_at: Option<chrono::DateTime<chrono::Utc>>,
	pub created_at: chrono::DateTime<chrono::Utc>,
	pub preferred_language: Option<String>,
}
