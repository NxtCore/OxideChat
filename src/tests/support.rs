#![cfg(test)]

use crate::types::PageQuery;
use sqlx::PgPool;
use uuid::Uuid;

pub type TestResult<T = ()> = Result<T, Box<dyn std::error::Error>>;

/// The environment of a server that starts with [`start_with_file`].
pub fn config_variable(name: &str) -> Option<String> {
	match name {
		"KEY" => Some("sk-first".to_owned()),
		"NEW_KEY" => Some("sk-second".to_owned()),
		"PASSWORD" => Some("Str0ng-password".to_owned()),
		_ => None,
	}
}

/// Applies a configuration file with this content after its version, as the server does when it starts.
pub async fn start_with_file(pool: &PgPool, content: &str) -> TestResult {
	start_with(pool, &format!("version: 1\n{content}"), &config_variable).await
}

/// Applies a whole configuration file, as the server does when it starts in this environment.
pub async fn start_with(pool: &PgPool, content: &str, variable: &(dyn Fn(&str) -> Option<String> + Sync)) -> TestResult {
	crate::utils::encryption::init_for_test([0x42; 32])?;
	let path = std::env::temp_dir().join(format!("oxidechat-startup-{}.yaml", Uuid::new_v4()));
	std::fs::write(&path, content)?;
	let result = crate::types::config_file::load(pool, path.to_str(), variable).await;
	std::fs::remove_file(&path)?;
	result?;
	Ok(())
}

pub async fn insert_user(pool: &PgPool, name: &str) -> Result<Uuid, sqlx::Error> {
	sqlx::query_scalar("INSERT INTO users (email, username, password_hash) VALUES ($1, $2, 'hash') RETURNING id")
		.bind(format!("{name}@example.com"))
		.bind(name)
		.fetch_one(pool)
		.await
}

pub async fn create_user(pool: &PgPool) -> TestResult<Uuid> {
	Ok(insert_user(pool, &format!("user{}", Uuid::new_v4().simple())).await?)
}

pub fn paged(page: i64, size: i64) -> PageQuery {
	PageQuery { page: Some(page), size: Some(size) }
}
