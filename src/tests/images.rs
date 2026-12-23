#[cfg(test)]
mod tests {
	use crate::types::{get_image, parse_data_uri, store_from_data_uri};
	use crate::utils::images::{detected_image_mime, safe_image_mime};
	use base64::Engine as _;
	use sqlx::PgPool;
	use uuid::Uuid;

	const PNG_1X1: &str = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=";

	#[test]
	fn data_uri_accepts_matching_safe_raster_image() {
		let data_uri = format!("data:image/png;base64,{PNG_1X1}");
		let (mime_type, data) = parse_data_uri(&data_uri).unwrap();

		assert_eq!(mime_type, "image/png");
		assert_eq!(safe_image_mime(&data, &mime_type), Some("image/png"));
	}

	#[test]
	fn provider_output_uses_the_type_of_its_bytes() {
		let png = base64::engine::general_purpose::STANDARD.decode(PNG_1X1).unwrap();
		let jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, b'J', b'F', b'I', b'F', 0x00];

		assert_eq!(detected_image_mime(&png), Some("image/png"));
		assert_eq!(detected_image_mime(&jpeg), Some("image/jpeg"));
		assert_eq!(detected_image_mime(br#"<svg xmlns="http://www.w3.org/2000/svg"></svg>"#), None);
	}

	#[test]
	fn data_uri_rejects_active_content_types() {
		let html = base64::engine::general_purpose::STANDARD.encode(b"<script>alert(1)</script>");
		let svg = base64::engine::general_purpose::STANDARD.encode(br#"<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>"#);

		assert!(parse_data_uri(&format!("data:text/html;base64,{html}")).is_err());
		assert!(parse_data_uri(&format!("data:image/svg+xml;base64,{svg}")).is_err());
	}

	#[test]
	fn data_uri_rejects_declared_mime_mismatch() {
		let data_uri = format!("data:image/jpeg;base64,{PNG_1X1}");

		assert!(parse_data_uri(&data_uri).is_err());
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn store_and_get_image_roundtrip(pool: PgPool) {
		let data_uri = format!("data:image/png;base64,{PNG_1X1}");
		let stored = store_from_data_uri(&pool, &data_uri, None, Some("test")).await.unwrap();

		let (data, mime_type) = get_image(&pool, stored.id).await.unwrap().unwrap();
		assert_eq!(mime_type, "image/png");
		assert_eq!(data, base64::engine::general_purpose::STANDARD.decode(PNG_1X1).unwrap());

		assert!(get_image(&pool, Uuid::new_v4()).await.unwrap().is_none());
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn images_are_read_only_by_their_owner_unless_they_are_icons(pool: PgPool) -> crate::tests::gateway::support::TestResult {
		use crate::tests::support::insert_user;
		use crate::types::{get_image_for_user, image_captions, set_image_caption};

		let owner = insert_user(&pool, "image-owner").await?;
		let stranger = insert_user(&pool, "image-stranger").await?;
		let data_uri = format!("data:image/png;base64,{PNG_1X1}");

		let private = store_from_data_uri(&pool, &data_uri, Some(owner), None).await?;
		set_image_caption(&pool, private.id, "a private prompt").await?;
		assert!(get_image_for_user(&pool, private.id, owner).await?.is_some());
		assert!(get_image_for_user(&pool, private.id, stranger).await?.is_none());
		let captions = image_captions(&pool, &[private.id], owner).await?;
		assert_eq!(captions.get(&private.id).map(String::as_str), Some("a private prompt"));
		assert!(image_captions(&pool, &[private.id], stranger).await?.is_empty());

		let orphaned = store_from_data_uri(&pool, &data_uri, None, Some("upload")).await?;
		assert!(get_image_for_user(&pool, orphaned.id, stranger).await?.is_none());

		let icon = store_from_data_uri(&pool, &data_uri, Some(owner), Some("icon")).await?;
		let model_icon = store_from_data_uri(&pool, &data_uri, None, Some("model_icon")).await?;
		assert!(get_image_for_user(&pool, icon.id, stranger).await?.is_some());
		assert!(get_image_for_user(&pool, model_icon.id, stranger).await?.is_some());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn store_from_data_uri_rejects_invalid_payloads_without_storing(pool: PgPool) {
		assert!(store_from_data_uri(&pool, "not-a-data-uri", None, None).await.is_err());
		assert!(store_from_data_uri(&pool, "data:image/png;base64,!!!not-base64!!!", None, None).await.is_err());

		let html = base64::engine::general_purpose::STANDARD.encode(b"<script>alert(1)</script>");
		assert!(store_from_data_uri(&pool, &format!("data:text/html;base64,{html}"), None, None).await.is_err());

		let count = sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM files WHERE kind = 'image'")
			.fetch_one(&pool)
			.await
			.unwrap();
		assert_eq!(count, 0);
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn batch_images_and_captions_respect_ownership_and_missing_ids(pool: PgPool) -> crate::tests::gateway::support::TestResult {
		use crate::tests::support::insert_user;
		use crate::types::{get_images_for_user, image_captions, set_image_caption};

		let owner = insert_user(&pool, "batch-owner").await?;
		let stranger = insert_user(&pool, "batch-stranger").await?;
		let data_uri = format!("data:image/png;base64,{PNG_1X1}");

		let owned = store_from_data_uri(&pool, &data_uri, Some(owner), None).await?;
		let other = store_from_data_uri(&pool, &data_uri, Some(stranger), None).await?;
		let icon = store_from_data_uri(&pool, &data_uri, Some(stranger), Some("icon")).await?;
		let missing = Uuid::new_v4();
		set_image_caption(&pool, owned.id, "owned caption").await?;
		set_image_caption(&pool, other.id, "other caption").await?;

		assert!(get_images_for_user(&pool, &[], owner).await?.is_empty());
		assert!(image_captions(&pool, &[], owner).await?.is_empty());

		let ids = [owned.id, other.id, icon.id, missing];
		let images = get_images_for_user(&pool, &ids, owner).await?;
		assert!(images.contains_key(&owned.id));
		assert!(images.contains_key(&icon.id));
		assert!(!images.contains_key(&other.id));
		assert!(!images.contains_key(&missing));

		let captions = image_captions(&pool, &ids, owner).await?;
		assert_eq!(captions.get(&owned.id).map(String::as_str), Some("owned caption"));
		assert!(!captions.contains_key(&other.id));
		assert!(!captions.contains_key(&missing));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn file_backed_images_are_returned_without_missing_or_foreign_ones(pool: PgPool) -> crate::tests::gateway::support::TestResult {
		use crate::tests::support::insert_user;
		use crate::types::get_images_for_user;
		use crate::utils::images::storage_path;

		let owner = insert_user(&pool, "file-image-owner").await?;
		let stranger = insert_user(&pool, "file-image-stranger").await?;
		let base = storage_path();
		tokio::fs::create_dir_all(&base).await?;
		let bytes = base64::engine::general_purpose::STANDARD.decode(PNG_1X1)?;
		let stored_id = Uuid::new_v4();
		let stored_name = format!("test-{}.png", stored_id.simple());
		tokio::fs::write(base.join(&stored_name), &bytes).await?;
		sqlx::query(
			"INSERT INTO files (id, user_id, kind, source, filename, mime_type, size_bytes, file_path) VALUES ($1, $2, 'image', 'upload', 'stored.png', 'image/png', $3, $4)",
		)
		.bind(stored_id)
		.bind(owner)
		.bind(i64::try_from(bytes.len())?)
		.bind(&stored_name)
		.execute(&pool)
		.await?;
		let missing_id = Uuid::new_v4();
		let missing_name = format!("missing-{}.png", missing_id.simple());
		sqlx::query(
			"INSERT INTO files (id, user_id, kind, source, filename, mime_type, size_bytes, file_path) VALUES ($1, $2, 'image', 'upload', 'missing.png', 'image/png', 4, $3)",
		)
		.bind(missing_id)
		.bind(owner)
		.bind(&missing_name)
		.execute(&pool)
		.await?;
		let foreign = store_from_data_uri(&pool, &format!("data:image/png;base64,{PNG_1X1}"), Some(stranger), None).await?;

		let images = get_images_for_user(&pool, &[stored_id, missing_id, foreign.id], owner).await?;
		tokio::fs::remove_file(base.join(&stored_name)).await?;
		assert_eq!(
			images.get(&stored_id).map(|(data, mime)| (data.as_slice(), mime.as_str())),
			Some((bytes.as_slice(), "image/png"))
		);
		assert!(!images.contains_key(&missing_id));
		assert!(!images.contains_key(&foreign.id));
		Ok(())
	}
}
