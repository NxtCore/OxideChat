use super::{ImageAction, ImageOutput};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Default, Deserialize)]
pub struct ImageCursor {
	pub before: Option<chrono::DateTime<chrono::Utc>>,
	pub before_id: Option<Uuid>,
}

/// The part of a picture to change, as fractions of its width and height.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImageArea {
	pub x: f64,
	pub y: f64,
	pub width: f64,
	pub height: f64,
}

/// How a picture should come out; a model takes only the options it lists.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PictureFormat {
	#[serde(skip_serializing_if = "Option::is_none")]
	#[cfg_attr(test, ts(optional))]
	pub aspect_ratio: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	#[cfg_attr(test, ts(optional))]
	pub resolution: Option<String>,
	#[serde(skip_serializing_if = "Option::is_none")]
	#[cfg_attr(test, ts(optional))]
	pub quality: Option<String>,
}

/// Starts a run: new images, or a new version of `source_id`.
#[derive(Debug, Clone, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ImageRunRequest"))]
pub struct StartImageRunRequest {
	pub action: ImageAction,
	pub model_id: Uuid,
	/// Required for `generate`, `change` and `area`; the other actions need none.
	#[serde(default)]
	pub prompt: String,
	pub output: ImageOutput,
	#[serde(default)]
	pub format: PictureFormat,
	#[cfg_attr(test, ts(optional))]
	pub count: Option<u8>,
	/// Uploaded images or earlier results. Image models read no SVG, so a change to an SVG sends a picture of it here;
	/// a chat model reads its code instead.
	#[serde(default)]
	#[cfg_attr(test, ts(optional, as = "Option<Vec<Uuid>>"))]
	pub reference_ids: Vec<Uuid>,
	#[cfg_attr(test, ts(optional))]
	pub source_id: Option<Uuid>,
	#[cfg_attr(test, ts(optional))]
	pub area: Option<ImageArea>,
}

/// Saves an SVG edited in the browser as a new version.
#[derive(Debug, Deserialize)]
pub struct SaveSvgRequest {
	pub svg: String,
}
