use super::rows::IdImageRow;
use crate::types::files::{IMAGE_RUN_SOURCE, IMAGE_UPLOAD_SOURCE, IMAGEGEN_SOURCE};
use sqlx::PgPool;
use uuid::Uuid;

/// Metadata for an image row that is about to be inserted.
pub struct ImageInsert<'a> {
	pub id: Uuid,
	pub mime_type: &'a str,
	pub size_bytes: i64,
	pub user_id: Option<Uuid>,
	pub source: Option<&'a str>,
}

/// Stored image content: inline bytes or a file path.
#[derive(sqlx::FromRow)]
pub struct ImageContent {
	pub data: Option<Vec<u8>>,
	pub file_path: Option<String>,
	pub mime_type: String,
}

impl ImageInsert<'_> {
	/// Inserts the image with its bytes stored in the database.
	///
	/// # Errors
	///
	/// Returns a database error when the insert fails.
	pub async fn insert_data<'e, E: sqlx::PgExecutor<'e>>(&self, pool: E, data: &[u8]) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
				INSERT INTO files (id, kind, data, mime_type, size_bytes, user_id, source)
				VALUES ($1, 'image', $2, $3, $4, $5, $6)
				"#,
		)
		.bind(self.id)
		.bind(data)
		.bind(self.mime_type)
		.bind(self.size_bytes)
		.bind(self.user_id)
		.bind(self.source)
		.execute(pool)
		.await?;
		Ok(())
	}

	/// Inserts the image with its bytes stored in a file.
	///
	/// # Errors
	///
	/// Returns a database error when the insert fails.
	pub async fn insert_file<'e, E: sqlx::PgExecutor<'e>>(&self, pool: E, file_path: &str) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
				INSERT INTO files (id, kind, file_path, mime_type, size_bytes, user_id, source)
				VALUES ($1, 'image', $2, $3, $4, $5, $6)
				"#,
		)
		.bind(self.id)
		.bind(file_path)
		.bind(self.mime_type)
		.bind(self.size_bytes)
		.bind(self.user_id)
		.bind(self.source)
		.execute(pool)
		.await?;
		Ok(())
	}
}

impl ImageContent {
	/// Loads the stored content of an image (tests only).
	#[cfg(test)]
	pub async fn find(pool: &PgPool, id: Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as("SELECT data, file_path, mime_type FROM files WHERE id = $1 AND kind = 'image'").bind(id).fetch_optional(pool).await
	}

	/// Loads the stored content of an icon (`source` `icon` or `model_icon`), which every user may see.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn find_icon(pool: &PgPool, id: Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as("SELECT data, file_path, mime_type FROM files WHERE id = $1 AND kind = 'image' AND source IN ('icon', 'model_icon')")
			.bind(id)
			.fetch_optional(pool)
			.await
	}

	/// Loads an image only when the user may read it: their own images and icons, which every signed-in user sees.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn find_for_user(pool: &PgPool, id: Uuid, user_id: Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as("SELECT data, file_path, mime_type FROM files WHERE id = $1 AND kind = 'image' AND (user_id = $2 OR source IN ('icon', 'model_icon'))")
			.bind(id)
			.bind(user_id)
			.fetch_optional(pool)
			.await
	}

	/// Loads a batch of images the user may read: their own images and icons.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn find_many_for_user(pool: &PgPool, ids: &[Uuid], user_id: Uuid) -> Result<std::collections::HashMap<Uuid, Self>, sqlx::Error> {
		if ids.is_empty() {
			return Ok(std::collections::HashMap::new());
		}
		let rows = sqlx::query_as!(
			IdImageRow,
			"SELECT id, data, file_path, mime_type FROM files WHERE id = ANY($1) AND kind = 'image' AND (user_id = $2 OR source IN ('icon', 'model_icon'))",
			ids,
			user_id
		)
		.fetch_all(pool)
		.await?;
		Ok(rows
			.into_iter()
			.map(|row| {
				(
					row.id,
					Self {
						data: row.data,
						file_path: row.file_path,
						mime_type: row.mime_type,
					},
				)
			})
			.collect())
	}

	/// Deletes uploaded and generated images older than a day that no message or run shows any more, and returns the paths of
	/// those kept as files.
	///
	/// # Errors
	///
	/// Returns a database error when the delete fails.
	pub async fn delete_unreferenced(pool: &PgPool) -> Result<Vec<String>, sqlx::Error> {
		Self::delete_unused(&mut *pool.acquire().await?, None, &[]).await
	}

	pub(super) async fn delete_unused(connection: &mut sqlx::PgConnection, user: Option<&Uuid>, files: &[Uuid]) -> Result<Vec<String>, sqlx::Error> {
		let paths = sqlx::query_scalar!(
			r#"
			DELETE FROM files f
			WHERE f.kind = 'image'
			  AND CASE WHEN $1::uuid IS NULL THEN f.source = ANY($3) AND f.created_at < NOW() - INTERVAL '1 day'
			           ELSE f.user_id = $1 AND f.id = ANY($2) END
			  AND NOT EXISTS (
			      SELECT 1 FROM messages m
			      WHERE m.content_parts @> jsonb_build_array(jsonb_build_object('type', 'image', 'image_id', f.id::text))
			  )
			  AND NOT EXISTS (SELECT 1 FROM tool_executions t WHERE t.output ? 'image_id' AND t.output->>'image_id' = f.id::text)
			  AND NOT EXISTS (SELECT 1 FROM image_results r WHERE r.file_id = f.id)
			  AND NOT EXISTS (SELECT 1 FROM (SELECT UNNEST(layer_ids) AS id FROM image_results) layer WHERE layer.id = f.id)
			RETURNING f.file_path
			"#,
			user,
			files,
			&[IMAGE_UPLOAD_SOURCE, IMAGEGEN_SOURCE, IMAGE_RUN_SOURCE] as &[&str]
		)
		.fetch_all(connection)
		.await?;
		Ok(paths.into_iter().flatten().collect())
	}

	/// Stores a caption for an image.
	///
	/// # Errors
	///
	/// Returns a database error when the update fails.
	pub async fn set_caption(pool: &PgPool, id: Uuid, caption: &str) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE files SET text = $2 WHERE id = $1 AND kind = 'image'").bind(id).bind(caption).execute(pool).await?;
		Ok(())
	}

	/// Returns stored captions for a batch of the user's images.
	///
	/// # Errors
	///
	/// Returns a database error when the query fails.
	pub async fn captions_for_user(pool: &PgPool, ids: &[Uuid], user_id: Uuid) -> Result<std::collections::HashMap<Uuid, String>, sqlx::Error> {
		if ids.is_empty() {
			return Ok(std::collections::HashMap::new());
		}
		let rows = sqlx::query!(
			r#"SELECT id, text AS "text!" FROM files WHERE id = ANY($1) AND kind = 'image' AND user_id = $2 AND text IS NOT NULL"#,
			ids,
			user_id
		)
		.fetch_all(pool)
		.await?;
		Ok(rows.into_iter().map(|row| (row.id, row.text)).collect())
	}
}
