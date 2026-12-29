//! Image Storage Module
//!
//! Provides configurable storage backends for images (database or filesystem).
//! Set `IMAGE_STORAGE_TYPE` env var to "database" or "file" (default: "database").
//! For file storage, set `IMAGE_STORAGE_PATH` (default: "./uploads/images").

use std::path::PathBuf;
use uuid::Uuid;

/// Get the base path for file storage
pub fn storage_path() -> PathBuf {
	std::env::var("IMAGE_STORAGE_PATH")
		.map(PathBuf::from)
		.unwrap_or_else(|_| PathBuf::from("./uploads/images"))
}

/// Generate a URL path for an image (relative, works behind any reverse proxy)
pub fn image_url(id: Uuid) -> String {
	format!("/api/v1/files/{}", id)
}

/// The image type the bytes show, when it is one users may upload (PNG, JPEG, GIF or WebP).
#[must_use]
pub fn detect_image_mime(data: &[u8]) -> Option<&'static str> {
	normalize_image_mime(infer::get(data)?.mime_type())
}

#[must_use]
pub fn safe_image_mime(data: &[u8], declared_mime: &str) -> Option<&'static str> {
	let detected = infer::get(data)?.mime_type();
	let declared = normalize_image_mime(declared_mime)?;

	if detected == declared { Some(declared) } else { None }
}

/// The image type the bytes themselves show, for images whose declared type cannot be trusted, such as provider output.
#[must_use]
pub fn detected_image_mime(data: &[u8]) -> Option<&'static str> {
	normalize_image_mime(infer::get(data)?.mime_type())
}

pub(crate) fn normalize_image_mime(mime: &str) -> Option<&'static str> {
	match mime.trim().to_ascii_lowercase().as_str() {
		"image/png" => Some("image/png"),
		"image/jpeg" | "image/jpg" => Some("image/jpeg"),
		"image/gif" => Some("image/gif"),
		"image/webp" => Some("image/webp"),
		_ => None,
	}
}

/// Convert MIME type to file extension
pub(crate) fn mime_to_extension(mime: &str) -> &'static str {
	match mime {
		"image/png" => "png",
		"image/jpeg" | "image/jpg" => "jpg",
		"image/gif" => "gif",
		"image/webp" => "webp",
		"image/svg+xml" => "svg",
		_ => "bin",
	}
}

/// Check if an image URL is a base64 data URI that needs to be uploaded
pub fn is_data_uri(url: &str) -> bool {
	url.starts_with("data:")
}
