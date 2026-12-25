use super::{ImageAction, ImageOutput};
use serde::Deserialize;
use uuid::Uuid;

/// Query of the image model list.
#[derive(Debug, Default, Deserialize)]
pub struct ImageModelParams {
	/// Only models that can do this and return `output`.
	pub action: Option<ImageAction>,
	pub output: Option<ImageOutput>,
	pub query: Option<String>,
	pub is_favorite: Option<bool>,
	pub provider_id: Option<Uuid>,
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
	#[cfg_attr(test, ts(optional))]
	pub aspect_ratio: Option<String>,
	#[cfg_attr(test, ts(optional))]
	pub resolution: Option<String>,
	#[cfg_attr(test, ts(optional))]
	pub count: Option<u8>,
	/// Uploaded images or earlier results. Image models read no SVG, so a change to an SVG sends a picture of it here.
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
