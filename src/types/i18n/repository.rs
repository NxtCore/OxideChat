use super::Translation;
use super::rows::IdRow;
use crate::types::AppError;
use uuid::Uuid;

impl Translation {
	pub async fn list_all(pool: &sqlx::PgPool) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query_as::<_, Translation>(
			"SELECT t.*, entry.entity_id IS NOT NULL AS managed_by_config_file FROM i18n_translations t \
			 LEFT JOIN config_file_entries entry ON entry.kind = 'translation' AND entry.entity_id = t.id ORDER BY t.language, t.key_path",
		)
		.fetch_all(pool)
		.await
	}

	/// Stores a text and returns its ID.
	///
	/// # Errors
	/// `ManagedByConfigFile` when the configuration file sets the text, or the database error when a write fails.
	pub async fn upsert(pool: &sqlx::PgPool, language: &str, key_path: &str, value: &str, is_override: bool) -> Result<Uuid, AppError> {
		let mut tx = pool.begin().await?;
		let row: IdRow = sqlx::query_as(
			r#"
			INSERT INTO i18n_translations (language, key_path, value, is_override)
			VALUES ($1, $2, $3, $4)
			ON CONFLICT (language, key_path) DO UPDATE
				SET value = EXCLUDED.value, is_override = EXCLUDED.is_override, updated_at = NOW()
			RETURNING id
			"#,
		)
		.bind(language)
		.bind(key_path)
		.bind(value)
		.bind(is_override)
		.fetch_one(&mut *tx)
		.await?;
		Self::check_not_in_file(&mut tx, &row.id).await?;
		tx.commit().await?;
		Ok(row.id)
	}

	/// Deletes a text and returns whether it existed.
	///
	/// # Errors
	/// `ManagedByConfigFile` when the configuration file sets the text, or the database error when a write fails.
	pub async fn delete(pool: &sqlx::PgPool, id: &Uuid) -> Result<bool, AppError> {
		let mut tx = pool.begin().await?;
		let result = sqlx::query("DELETE FROM i18n_translations WHERE id = $1").bind(id).execute(&mut *tx).await?;
		Self::check_not_in_file(&mut tx, id).await?;
		tx.commit().await?;
		Ok(result.rows_affected() > 0)
	}
}
