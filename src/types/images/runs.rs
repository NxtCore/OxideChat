use super::rows::{ImageResultRow, ImageRunRow, SourceResult};
use super::{
	ImageAction, ImageContent, ImageCursor, ImageOutput, ImageResultResponse, ImageRun, ImageRunError, ImageRunResponse, ImageRunStatus, ImageVersionResponse, StartImageRunRequest,
	remove_stored_files, sanitize_svg, store_image_in,
};
use crate::types::files::{FileError, FileStorage, IMAGE_UPLOAD_SOURCE};
use crate::types::{BaseType, Page, PageQuery};
use sqlx::{PgConnection, PgPool, QueryBuilder};
use std::collections::HashMap;
use uuid::Uuid;

/// Which runs of a user to read.
enum Runs<'a> {
	/// The history: runs that made new images, newest first.
	Page(&'a PageQuery, &'a ImageCursor),
	One(&'a Uuid),
	/// Every version of the image that `root` is the first result of, oldest first.
	Versions(&'a Uuid),
}

/// A result about to be stored; `file_id` and `layer_ids` are stored files.
pub(super) struct NewResult {
	pub file_id: Uuid,
	pub kind: ImageOutput,
	pub width: i32,
	pub height: i32,
	pub layer_ids: Vec<Uuid>,
}

impl ImageRun {
	/// A page of the user's runs that made new images, newest first.
	///
	/// # Errors
	///
	/// Returns the database error when a query fails.
	pub async fn list(pool: &PgPool, user_id: &Uuid, query: &PageQuery, cursor: &ImageCursor) -> Result<Page<ImageRunResponse>, sqlx::Error> {
		let mut items = Self::load(pool, user_id, Runs::Page(query, cursor)).await?;
		let page_size = Self::pagination(query).page_size;
		let has_more = items.len() > page_size;
		items.truncate(page_size);
		Ok(Page { has_more, items })
	}

	/// One run of the user.
	///
	/// # Errors
	///
	/// [`ImageRunError::NotFound`], or the database error.
	pub async fn find(pool: &PgPool, user_id: &Uuid, id: &Uuid) -> Result<ImageRunResponse, ImageRunError> {
		Self::load(pool, user_id, Runs::One(id)).await?.pop().ok_or(ImageRunError::NotFound)
	}

	/// The original of a result and every change made to it or to one of its versions, oldest first.
	///
	/// # Errors
	///
	/// [`ImageRunError::NotFound`], or the database error.
	pub async fn versions(pool: &PgPool, user_id: &Uuid, result_id: &Uuid) -> Result<Vec<ImageVersionResponse>, ImageRunError> {
		let root_id = Self::source(pool, user_id, result_id).await?.root_id;
		let runs = Self::load(pool, user_id, Runs::Versions(&root_id)).await?;
		Ok(runs
			.into_iter()
			.map(|run| {
				let is_original = run.results.iter().any(|result| result.id == root_id);
				let result = run.results.iter().find(|result| !is_original || result.id == root_id).cloned();
				ImageVersionResponse { run, result }
			})
			.collect())
	}

	async fn load(pool: &PgPool, user_id: &Uuid, runs: Runs<'_>) -> Result<Vec<ImageRunResponse>, sqlx::Error> {
		let (id, root_id, page, cursor) = match runs {
			Runs::Page(query, cursor) => (None, None, Some(Self::pagination(query)), cursor.before.zip(cursor.before_id)),
			Runs::One(id) => (Some(id), None, None, None),
			Runs::Versions(root_id) => (None, Some(root_id), None, None),
		};
		let rows = sqlx::query_as!(
			ImageRunRow,
			r#"
			SELECT r.id, r.action AS "action: ImageAction", r.prompt, r.output AS "output: ImageOutput",
			       m.id AS "model_id?", m.model_id AS "model_key?", m.display_name AS "model_name?", p.name AS "provider_name?",
			       r.aspect_ratio, r.resolution, r.quality, r.count, r.status AS "status: ImageRunStatus", r.preview, r.error,
			       (SELECT SUM(u.cost_total)::float8 FROM usage_events u WHERE u.image_run_id = r.id) AS cost, r.created_at
			FROM image_runs r
			LEFT JOIN models m ON m.id = r.model_id
			LEFT JOIN providers p ON p.id = m.provider_id
			WHERE r.user_id = $1
			  AND CASE
			      WHEN $2::uuid IS NOT NULL THEN r.id = $2
			      WHEN $3::uuid IS NOT NULL THEN r.root_id = $3 OR r.id = (SELECT i.run_id FROM image_results i WHERE i.id = $3)
			      ELSE r.root_id IS NULL AND ($6::timestamptz IS NULL OR (r.created_at, r.id) < ($6, $7::uuid))
			  END
			ORDER BY CASE WHEN $3::uuid IS NULL THEN r.created_at END DESC, r.created_at, r.id DESC
			LIMIT $4 OFFSET $5
			"#,
			user_id,
			id,
			root_id,
			page.as_ref().map(|page| page.limit),
			page.as_ref().map_or(0, |page| page.offset),
			cursor.map(|(created_at, _)| created_at),
			cursor.map(|(_, id)| id)
		)
		.fetch_all(pool)
		.await?;
		let ids: Vec<Uuid> = rows.iter().map(|row| row.id).collect();
		let mut results = Self::results(pool, &ids).await?;
		Ok(rows
			.into_iter()
			.map(|row| {
				let results = results.remove(&row.id).unwrap_or_default();
				ImageRunResponse { results, ..row.into() }
			})
			.collect())
	}

	async fn results(pool: &PgPool, run_ids: &[Uuid]) -> Result<HashMap<Uuid, Vec<ImageResultResponse>>, sqlx::Error> {
		let rows = sqlx::query_as!(
			ImageResultRow,
			r#"
			SELECT i.id, i.run_id, i.file_id, i.kind AS "kind: ImageOutput", i.width, i.height, i.layer_ids,
			       1 + (SELECT COUNT(*) FROM image_runs r WHERE r.root_id = i.id AND r.status = 'done') AS "version_count!"
			FROM image_results i
			WHERE i.run_id = ANY($1)
			ORDER BY i.position
			"#,
			run_ids
		)
		.fetch_all(pool)
		.await?;
		let mut results: HashMap<Uuid, Vec<ImageResultResponse>> = HashMap::with_capacity(run_ids.len());
		for row in rows {
			results.entry(row.run_id).or_default().push(row.into());
		}
		Ok(results)
	}

	/// The result of the user that a change starts from.
	pub(super) async fn source(pool: &PgPool, user_id: &Uuid, result_id: &Uuid) -> Result<SourceResult, ImageRunError> {
		sqlx::query_as!(
			SourceResult,
			r#"
			SELECT COALESCE(r.root_id, i.id) AS "root_id!", i.file_id, i.kind AS "kind: ImageOutput"
			FROM image_results i
			JOIN image_runs r ON r.id = i.run_id
			WHERE i.id = $1 AND r.user_id = $2
			"#,
			result_id,
			user_id
		)
		.fetch_optional(pool)
		.await?
		.ok_or(ImageRunError::NotFound)
	}

	/// The files behind reference IDs, which may name earlier results or uploads.
	pub(super) async fn reference_files(pool: &PgPool, user_id: &Uuid, ids: &[Uuid]) -> Result<Vec<Uuid>, sqlx::Error> {
		sqlx::query_scalar!(
			r#"
			SELECT COALESCE(i.file_id, reference.id) AS "file_id!"
			FROM UNNEST($1::uuid[]) WITH ORDINALITY AS reference(id, position)
			LEFT JOIN (image_results i JOIN image_runs r ON r.id = i.run_id AND r.user_id = $2) ON i.id = reference.id
			ORDER BY reference.position
			"#,
			ids,
			user_id
		)
		.fetch_all(pool)
		.await
	}

	/// Stores a run that starts now.
	pub(super) async fn insert(pool: &PgPool, user_id: &Uuid, request: &StartImageRunRequest, root_id: Option<&Uuid>) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar!(
			r#"
			INSERT INTO image_runs (user_id, root_id, model_id, action, prompt, output, aspect_ratio, resolution, quality, count)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
			RETURNING id
			"#,
			user_id,
			root_id,
			request.model_id,
			request.action as ImageAction,
			request.prompt.trim(),
			request.output as ImageOutput,
			request.format.aspect_ratio,
			request.format.resolution,
			request.format.quality,
			i16::from(request.count.unwrap_or(1))
		)
		.fetch_one(pool)
		.await
	}

	/// Keeps a run from being deleted until the transaction ends; `false` when the user has no such run (any more).
	pub(super) async fn lock(connection: &mut PgConnection, user_id: &Uuid, id: &Uuid) -> Result<bool, sqlx::Error> {
		let run = sqlx::query_scalar!("SELECT id FROM image_runs WHERE id = $1 AND user_id = $2 FOR UPDATE", id, user_id)
			.fetch_optional(connection)
			.await?;
		Ok(run.is_some())
	}

	/// Stores the results of a run, at least one, and closes it.
	pub(super) async fn finish(connection: &mut PgConnection, run_id: &Uuid, results: &[NewResult], error: Option<&str>) -> Result<(), sqlx::Error> {
		let mut insert = QueryBuilder::new("INSERT INTO image_results (run_id, position, file_id, kind, width, height, layer_ids) ");
		insert.push_values((0_i16..).zip(results), |mut row, (position, result)| {
			row.push_bind(run_id)
				.push_bind(position)
				.push_bind(result.file_id)
				.push_bind(result.kind)
				.push_bind(result.width)
				.push_bind(result.height)
				.push_bind(&result.layer_ids);
		});
		insert.build().execute(&mut *connection).await?;
		sqlx::query!("UPDATE image_runs SET status = 'done', error = $2, preview = NULL WHERE id = $1", run_id, error).execute(connection).await?;
		Ok(())
	}

	/// Shows what a running run has drawn so far.
	pub(super) async fn show_preview(pool: &PgPool, run_id: &Uuid, preview: &str) -> Result<(), sqlx::Error> {
		sqlx::query!("UPDATE image_runs SET preview = $2 WHERE id = $1 AND status = 'running'", run_id, preview).execute(pool).await?;
		Ok(())
	}

	/// Closes a run that made nothing.
	pub(super) async fn fail(pool: &PgPool, run_id: &Uuid, error: Option<&str>) -> Result<(), sqlx::Error> {
		sqlx::query!("UPDATE image_runs SET status = 'failed', error = $2, preview = NULL WHERE id = $1", run_id, error).execute(pool).await?;
		Ok(())
	}

	/// Closes the runs a stopped server left unfinished; called once at startup, before a new run can start.
	pub async fn fail_interrupted(pool: &PgPool, reason: &str) {
		if let Err(error) = sqlx::query!("UPDATE image_runs SET status = 'failed', error = $1, preview = NULL WHERE status = 'running'", reason).execute(pool).await {
			tracing::error!(%error, "failed to close interrupted image runs");
		}
	}

	/// Stores an SVG edited by hand as a new version of `source_id`.
	///
	/// # Errors
	///
	/// [`ImageRunError::NotFound`], [`ImageRunError::InvalidSvg`], a storage error such as a full quota, or the database error.
	pub async fn save_svg(pool: &PgPool, user_id: &Uuid, source_id: &Uuid, svg: &str) -> Result<ImageVersionResponse, ImageRunError> {
		let source = Self::source(pool, user_id, source_id).await?;
		let markup = svg.to_owned();
		let svg = tokio::task::spawn_blocking(move || sanitize_svg(&markup)).await.ok().flatten().ok_or(ImageRunError::InvalidSvg)?;
		let mut tx = FileStorage::begin_store(pool, user_id, svg.markup.len()).await?;
		let run_id = sqlx::query_scalar!(
			"INSERT INTO image_runs (user_id, root_id, action, prompt, output) VALUES ($1, $2, 'edit', '', 'svg') RETURNING id",
			user_id,
			source.root_id
		)
		.fetch_one(&mut *tx)
		.await?;
		let stored = store_image_in(&mut tx, svg.markup.as_bytes(), "image/svg+xml", Some(*user_id), Some(IMAGE_UPLOAD_SOURCE))
			.await
			.map_err(|error| FileError::Storage(error.to_string()))?;
		let result = NewResult {
			file_id: stored.id,
			kind: ImageOutput::Svg,
			width: svg.width,
			height: svg.height,
			layer_ids: Vec::new(),
		};
		Self::finish(&mut tx, &run_id, &[result], None).await?;
		tx.commit().await?;
		let run = Self::find(pool, user_id, &run_id).await?;
		Ok(ImageVersionResponse { result: run.results.first().cloned(), run })
	}

	/// Locks a run, its results and the changes made to them until the transaction ends; returns the results.
	async fn lock_with_versions(connection: &mut PgConnection, user_id: &Uuid, id: &Uuid) -> Result<Vec<Uuid>, ImageRunError> {
		if !Self::lock(&mut *connection, user_id, id).await? {
			return Err(ImageRunError::NotFound);
		}
		let results = sqlx::query_scalar!("SELECT id FROM image_results WHERE run_id = $1 FOR UPDATE", id).fetch_all(&mut *connection).await?;
		sqlx::query!("SELECT id FROM image_runs WHERE root_id = ANY($1) FOR UPDATE", &results).fetch_all(connection).await?;
		Ok(results)
	}

	/// Deletes a run with its results, all their versions and their files. The file of a version split into layers belongs
	/// to the picture it was split from and stays with it. Waits for a change that is just storing its results, so that
	/// their files are deleted too; one that finishes later finds its run gone and stores nothing.
	///
	/// # Errors
	///
	/// [`ImageRunError::NotFound`], or the database error; nothing is deleted then.
	pub async fn delete(pool: &PgPool, user_id: &Uuid, id: &Uuid) -> Result<(), ImageRunError> {
		let mut tx = pool.begin().await?;
		let originals = Self::lock_with_versions(&mut tx, user_id, id).await?;
		let files: Vec<Uuid> = sqlx::query_scalar!(
			r#"
			SELECT DISTINCT file.id AS "id!"
			FROM image_results i
			JOIN image_runs r ON r.id = i.run_id
			CROSS JOIN LATERAL UNNEST(i.layer_ids || i.file_id) AS file(id)
			WHERE r.id = $1 OR r.root_id = ANY($2)
			"#,
			id,
			&originals
		)
		.fetch_all(&mut *tx)
		.await?;
		sqlx::query!("DELETE FROM image_runs WHERE id = $1", id).execute(&mut *tx).await?;
		let paths = ImageContent::delete_unused(&mut tx, Some(user_id), &files).await?;
		tx.commit().await?;
		remove_stored_files(paths).await;
		Ok(())
	}
}
