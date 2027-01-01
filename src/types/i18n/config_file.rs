use super::Translation;
use crate::types::AppError;
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::utils::response::ErrorCode;
use sqlx::{PgConnection, Postgres, Transaction};
use uuid::Uuid;

/// A text of the configuration file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManagedTranslation {
	pub language: &'static str,
	pub key_path: String,
	pub value: String,
}

impl Translation {
	/// The stored texts with the keys of these, locked until the transaction ends.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_managed(tx: &mut Transaction<'_, Postgres>, wanted: &[ManagedTranslation]) -> Result<Vec<Self>, sqlx::Error> {
		let languages: Vec<&str> = wanted.iter().map(|text| text.language).collect();
		let keys: Vec<&str> = wanted.iter().map(|text| text.key_path.as_str()).collect();
		sqlx::query_as(
			"SELECT t.* FROM i18n_translations t JOIN UNNEST($1::text[], $2::text[]) AS wanted(language, key_path) \
			 ON wanted.language = t.language AND wanted.key_path = t.key_path FOR UPDATE OF t",
		)
		.bind(languages)
		.bind(keys)
		.fetch_all(&mut **tx)
		.await
	}

	/// Replaces the text and marks it as edited.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: &Uuid, value: &str) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE i18n_translations SET value = $2, is_override = true, updated_at = NOW() WHERE id = $1")
			.bind(id)
			.bind(value)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	/// Refuses a change while the configuration file sets the text.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid) -> Result<(), AppError> {
		if ConfigFileEntries::manages(connection, EntityKind::Translation, &[*id]).await? {
			return Err(ErrorCode::ManagedByConfigFile.into());
		}
		Ok(())
	}
}
