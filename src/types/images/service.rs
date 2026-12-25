use super::{ImageContent, ImageInsert};
use crate::utils::images::{mime_to_extension, normalize_image_mime, safe_image_mime, storage_path};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use futures_util::{StreamExt, stream};
use sqlx::{PgConnection, PgPool};
use std::collections::HashMap;
use tokio::fs;
use uuid::Uuid;

const IMAGE_READ_CONCURRENCY: usize = 4;

/// Storage type for images
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum StorageType {
	Database,
	File,
}

impl StorageType {
	pub fn from_env() -> Self {
		match std::env::var("IMAGE_STORAGE_TYPE").as_deref() {
			Ok("file" | "filesystem") => StorageType::File,
			_ => StorageType::Database,
		}
	}
}

/// Why an image could not be stored or read.
#[derive(Debug, thiserror::Error)]
pub enum ImageError {
	#[error("Failed to store image in database: {0}")]
	StoreData(sqlx::Error),
	#[error("Failed to store image metadata: {0}")]
	StoreMetadata(sqlx::Error),
	#[error("Failed to fetch image: {0}")]
	Fetch(sqlx::Error),
	#[error("Failed to set image caption: {0}")]
	SetCaption(sqlx::Error),
	#[error("Failed to fetch image caption: {0}")]
	FetchCaption(sqlx::Error),
	#[error("Failed to create storage directory: {0}")]
	CreateDir(std::io::Error),
	#[error("Failed to write image file: {0}")]
	WriteFile(std::io::Error),
	#[error("Failed to read image file: {0}")]
	ReadFile(std::io::Error),
	#[error("Image size too large to represent in 64-bit")]
	TooLarge,
	#[error("Image data not found in database or file")]
	MissingData,
	#[error("{0}")]
	InvalidDataUri(&'static str),
	#[error("Failed to decode base64: {0}")]
	Decode(base64::DecodeError),
}

/// Stored image metadata
#[derive(Debug, Clone)]
pub struct StoredImage {
	pub id: Uuid,
	pub mime_type: String,
	pub size_bytes: i64,
}

/// Store an image from base64 data
///
/// Returns the stored image metadata including the generated UUID.
pub async fn store_image(db: &PgPool, data: &[u8], mime_type: &str, user_id: Option<Uuid>, source: Option<&str>) -> Result<StoredImage, ImageError> {
	let mut connection = db.acquire().await.map_err(ImageError::StoreData)?;
	store_image_in(&mut connection, data, mime_type, user_id, source).await
}

/// Stores an image like [`store_image`] on the given connection, such as an open transaction.
///
/// # Errors
///
/// Returns a message when the bytes or the row cannot be written.
pub async fn store_image_in(db: &mut PgConnection, data: &[u8], mime_type: &str, user_id: Option<Uuid>, source: Option<&str>) -> Result<StoredImage, ImageError> {
	let storage_type = StorageType::from_env();
	let id = Uuid::new_v4();
	let size_bytes = i64::try_from(data.len()).map_err(|_| ImageError::TooLarge)?;

	let insert = ImageInsert { id, mime_type, size_bytes, user_id, source };

	match storage_type {
		StorageType::Database => {
			insert.insert_data(&mut *db, data).await.map_err(ImageError::StoreData)?;
		}
		StorageType::File => {
			let base_path = storage_path();
			fs::create_dir_all(&base_path).await.map_err(ImageError::CreateDir)?;

			let extension = mime_to_extension(mime_type);
			let filename = format!("{id}.{extension}");
			let file_path = base_path.join(&filename);

			fs::write(&file_path, data).await.map_err(ImageError::WriteFile)?;

			if let Err(e) = insert.insert_file(&mut *db, &filename).await {
				let _ = fs::remove_file(&file_path).await;
				return Err(ImageError::StoreMetadata(e));
			}
		}
	}

	Ok(StoredImage {
		id,
		mime_type: mime_type.to_string(),
		size_bytes,
	})
}

/// Deletes uploaded and generated images no message shows any more, with their files on disk; see
/// [`ImageContent::delete_unreferenced`].
///
/// # Errors
///
/// Returns a database error when the delete fails; a file that cannot be removed is only logged.
pub async fn delete_unreferenced_images(db: &PgPool) -> Result<(), sqlx::Error> {
	remove_stored_files(ImageContent::delete_unreferenced(db).await?).await;
	Ok(())
}

/// Removes the files of deleted images from disk; one that cannot be removed is only logged.
pub(super) async fn remove_stored_files(paths: impl IntoIterator<Item = String, IntoIter: Send> + Send) {
	for path in paths {
		if let Err(error) = fs::remove_file(storage_path().join(&path)).await {
			tracing::warn!(%error, path, "failed to remove the file of a deleted image");
		}
	}
}

/// Store an image from a base64 data URI (e.g., "data:image/png;base64,...")
pub async fn store_from_data_uri(db: &PgPool, data_uri: &str, user_id: Option<Uuid>, source: Option<&str>) -> Result<StoredImage, ImageError> {
	let (mime_type, data) = parse_data_uri(data_uri)?;
	store_image(db, &data, &mime_type, user_id, source).await
}

/// Whether a stored icon image exists (`source` `icon` or `model_icon`) and its bytes match an allowed image type.
///
/// # Errors
///
/// Returns an error if the image cannot be read.
pub async fn is_safe_stored_image(db: &PgPool, id: Uuid) -> Result<bool, ImageError> {
	Ok(get_icon_image(db, id).await?.is_some_and(|(data, mime_type)| safe_image_mime(&data, &mime_type).is_some()))
}

/// Retrieve an icon-sourced image (`source` `icon` or `model_icon`) by ID for public/unauthenticated branding reads.
///
/// Returns (data, `mime_type`) or None if not found or not an icon.
///
/// # Errors
///
/// Returns an error if the image cannot be read.
pub async fn get_icon_image(db: &PgPool, id: Uuid) -> Result<Option<(Vec<u8>, String)>, ImageError> {
	let row = ImageContent::find_icon(db, id).await.map_err(ImageError::Fetch)?;
	read_content(row).await
}

/// Retrieve an image by ID without checking who owns it (tests only).
#[cfg(test)]
pub async fn get_image(db: &PgPool, id: Uuid) -> Result<Option<(Vec<u8>, String)>, ImageError> {
	let row = ImageContent::find(db, id).await.map_err(ImageError::Fetch)?;
	read_content(row).await
}

/// Retrieve an image the user may read: one of their own, or an icon.
///
/// Returns (data, `mime_type`), or None if the image does not exist or belongs to someone else.
///
/// # Errors
///
/// Returns an error if the image cannot be read.
pub async fn get_image_for_user(db: &PgPool, id: Uuid, user_id: Uuid) -> Result<Option<(Vec<u8>, String)>, ImageError> {
	let row = ImageContent::find_for_user(db, id, user_id).await.map_err(ImageError::Fetch)?;
	read_content(row).await
}

/// Retrieve a batch of images the user may read, reading file-backed entries with bounded concurrency.
///
/// Individual rows whose disk read fails or whose data is missing are omitted from the returned map.
///
/// # Errors
///
/// Returns an error if the database query fails.
pub async fn get_images_for_user(db: &PgPool, ids: &[Uuid], user_id: Uuid) -> Result<HashMap<Uuid, (Vec<u8>, String)>, ImageError> {
	if ids.is_empty() {
		return Ok(HashMap::new());
	}
	let rows = ImageContent::find_many_for_user(db, ids, user_id).await.map_err(ImageError::Fetch)?;
	let mut result = HashMap::with_capacity(rows.len());
	let mut file_backed = Vec::new();
	for (id, img) in rows {
		if let Some(data) = img.data {
			result.insert(id, (data, img.mime_type));
		} else if let Some(file_path) = img.file_path {
			file_backed.push((id, file_path, img.mime_type));
		}
	}
	if !file_backed.is_empty() {
		let base = storage_path();
		let mut reads = stream::iter(file_backed.into_iter().map(move |(id, file_path, mime_type)| {
			let full_path = base.join(&file_path);
			async move { fs::read(&full_path).await.ok().map(|data| (id, (data, mime_type))) }
		}))
		.buffer_unordered(IMAGE_READ_CONCURRENCY);
		while let Some(entry) = reads.next().await {
			if let Some((id, value)) = entry {
				result.insert(id, value);
			}
		}
	}
	Ok(result)
}

async fn read_content(row: Option<ImageContent>) -> Result<Option<(Vec<u8>, String)>, ImageError> {
	match row {
		Some(img) => {
			let data = if let Some(data) = img.data {
				data
			} else if let Some(file_path) = img.file_path {
				let full_path = storage_path().join(&file_path);
				fs::read(&full_path).await.map_err(ImageError::ReadFile)?
			} else {
				return Err(ImageError::MissingData);
			};
			Ok(Some((data, img.mime_type)))
		}
		None => Ok(None),
	}
}

/// Store a caption (typically the generation prompt) for an image.
///
/// Used as a text stand-in when rehydrating history for non-vision models.
///
/// # Errors
///
/// Returns an error when the database update fails.
pub async fn set_image_caption(db: &PgPool, id: Uuid, caption: &str) -> Result<(), ImageError> {
	ImageContent::set_caption(db, id, caption).await.map_err(ImageError::SetCaption)
}

/// Retrieve stored captions for a batch of the user's images.
///
/// # Errors
///
/// Returns an error when the database query fails.
pub async fn image_captions(db: &PgPool, ids: &[Uuid], user_id: Uuid) -> Result<HashMap<Uuid, String>, ImageError> {
	ImageContent::captions_for_user(db, ids, user_id).await.map_err(ImageError::FetchCaption)
}

/// Parse a base64 data URI into (`mime_type`, `decoded_bytes`)
pub(crate) fn parse_data_uri(data_uri: &str) -> Result<(String, Vec<u8>), ImageError> {
	if !data_uri.starts_with("data:") {
		return Err(ImageError::InvalidDataUri("Invalid data URI: must start with 'data:'"));
	}

	let without_prefix = &data_uri[5..];
	let Some((header, data)) = without_prefix.split_once(',') else {
		return Err(ImageError::InvalidDataUri("Invalid data URI format"));
	};

	if !header.split(';').skip(1).any(|part| part.eq_ignore_ascii_case("base64")) {
		return Err(ImageError::InvalidDataUri("Invalid data URI: image data must be base64 encoded"));
	}

	let declared_mime = if header.contains(';') {
		header.split(';').next().unwrap_or_default()
	} else {
		header
	};
	let Some(mime_type) = normalize_image_mime(declared_mime) else {
		return Err(ImageError::InvalidDataUri("Unsupported image type"));
	};

	let decoded = BASE64.decode(data).map_err(ImageError::Decode)?;
	if safe_image_mime(&decoded, mime_type).is_none() {
		return Err(ImageError::InvalidDataUri("Image content does not match a supported raster image type"));
	}

	Ok((mime_type.to_string(), decoded))
}
