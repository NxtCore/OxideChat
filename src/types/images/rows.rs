use super::{ImageAction, ImageLayer, ImageOutput, ImageResultResponse, ImageRunModel, ImageRunResponse, ImageRunStatus, PictureFormat};
use crate::utils::images::image_url;
use chrono::{DateTime, Utc};
use omniference::types::ImageSupport;
use sqlx::types::Json;
use uuid::Uuid;

pub(super) struct IdImageRow {
	pub id: Uuid,
	pub data: Option<Vec<u8>>,
	pub file_path: Option<String>,
	pub mime_type: String,
}

/// A model's part of [`super::ImageModel`].
pub(super) struct ImageModelRow {
	pub id: Uuid,
	pub support: Option<Json<ImageSupport>>,
	pub writes_code: bool,
}

/// The result a change starts from.
pub(super) struct SourceResult {
	pub root_id: Uuid,
	pub file_id: Uuid,
	pub kind: ImageOutput,
}

pub(super) struct ImageRunRow {
	pub id: Uuid,
	pub action: ImageAction,
	pub prompt: String,
	pub output: ImageOutput,
	pub model_id: Option<Uuid>,
	pub model_key: Option<String>,
	pub model_name: Option<String>,
	pub provider_name: Option<String>,
	pub aspect_ratio: Option<String>,
	pub resolution: Option<String>,
	pub quality: Option<String>,
	pub count: i16,
	pub status: ImageRunStatus,
	pub preview: Option<String>,
	pub error: Option<String>,
	pub cost: Option<f64>,
	pub created_at: DateTime<Utc>,
}

pub(super) struct ImageResultRow {
	pub id: Uuid,
	pub run_id: Uuid,
	pub file_id: Uuid,
	pub kind: ImageOutput,
	pub width: i32,
	pub height: i32,
	pub layer_ids: Vec<Uuid>,
	pub version_count: i64,
}

impl From<ImageRunRow> for ImageRunResponse {
	fn from(row: ImageRunRow) -> Self {
		let model = match (row.model_id, row.model_key, row.model_name, row.provider_name) {
			(Some(id), Some(model_id), Some(display_name), Some(provider)) => Some(ImageRunModel { id, model_id, display_name, provider }),
			_ => None,
		};
		Self {
			id: row.id,
			action: row.action,
			prompt: row.prompt,
			output: row.output,
			model,
			format: PictureFormat {
				aspect_ratio: row.aspect_ratio,
				resolution: row.resolution,
				quality: row.quality,
			},
			count: row.count,
			status: row.status,
			preview: row.preview,
			error: row.error,
			cost: row.cost,
			created_at: row.created_at,
			results: Vec::new(),
		}
	}
}

impl From<ImageResultRow> for ImageResultResponse {
	fn from(row: ImageResultRow) -> Self {
		Self {
			id: row.id,
			url: image_url(row.file_id),
			kind: row.kind,
			width: row.width,
			height: row.height,
			layers: row.layer_ids.into_iter().map(|id| ImageLayer { id, url: image_url(id) }).collect(),
			version_count: row.version_count,
		}
	}
}
