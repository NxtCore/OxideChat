use super::PictureFormat;
use crate::types::models::ModelListPublic;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use uuid::Uuid;

/// What a result is: a picture made of pixels, or an SVG.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ImageOutput {
	Image,
	Svg,
}

/// What a run does. The Images page names actions, never provider features.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ImageAction {
	Generate,
	Change,
	/// Change only the selected area.
	Area,
	/// Turn a picture into an SVG.
	Vectorize,
	/// Split a picture into layers.
	Layers,
	/// Remove the background.
	Transparent,
	Upscale,
	/// An SVG edited by hand; no model is involved.
	Edit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, sqlx::Type)]
#[serde(rename_all = "snake_case")]
#[sqlx(type_name = "text", rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ImageRunStatus {
	Running,
	Done,
	Failed,
}

/// What an image model can do; controls it does not list stay hidden.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ImageSupport"))]
pub struct ImageAbilities {
	pub outputs: Vec<ImageOutput>,
	pub actions: Vec<ImageAction>,
	pub aspect_ratios: Vec<String>,
	pub resolutions: Vec<String>,
	pub qualities: Vec<String>,
	pub max_references: u32,
	/// A chat model that writes SVGs as code; it changes an SVG without a picture of it.
	pub writes_code: bool,
	/// Average cost in USD of one result of this model here in the last 30 days, per action it ran.
	pub usual_costs: BTreeMap<ImageAction, f64>,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ImageModel"))]
pub struct ImageModelResponse {
	#[serde(flatten)]
	pub model: ModelListPublic,
	pub image: ImageAbilities,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImageLayer {
	pub id: Uuid,
	pub url: String,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ImageResult"))]
pub struct ImageResultResponse {
	pub id: Uuid,
	pub url: String,
	pub kind: ImageOutput,
	pub width: i32,
	pub height: i32,
	/// Full-size pictures from back to front, for a result that was split into layers.
	pub layers: Vec<ImageLayer>,
	/// The result itself and every finished change made to it.
	pub version_count: i64,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ImageRunModel {
	pub id: Uuid,
	pub model_id: String,
	pub display_name: String,
	pub provider: String,
}

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ImageRun"))]
pub struct ImageRunResponse {
	pub id: Uuid,
	pub action: ImageAction,
	pub prompt: String,
	pub output: ImageOutput,
	/// `None` for an SVG edited by hand and once the model was deleted.
	pub model: Option<ImageRunModel>,
	#[serde(flatten)]
	#[cfg_attr(test, ts(flatten))]
	pub format: PictureFormat,
	pub count: i16,
	pub status: ImageRunStatus,
	/// What can already be drawn of an SVG that a chat model is still writing.
	pub preview: Option<String>,
	/// Why the run failed, or what is wrong with the results of a finished one.
	pub error: Option<String>,
	pub cost: Option<f64>,
	pub created_at: DateTime<Utc>,
	pub results: Vec<ImageResultResponse>,
}

/// One step of an image's history; `result` is missing while it is made and when it failed.
#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ImageVersion"))]
pub struct ImageVersionResponse {
	pub run: ImageRunResponse,
	pub result: Option<ImageResultResponse>,
}
