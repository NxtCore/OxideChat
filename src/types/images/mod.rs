mod abilities;
mod access;
mod code;
mod plan;
mod repository;
mod requests;
mod responses;
mod rows;
mod runner;
mod runs;
mod service;
mod svg;

pub use abilities::ImageModel;
pub use access::*;
#[cfg(test)]
pub use code::{SvgSource, finished_svg, readable_picture, unfinished_svg};
#[cfg(test)]
pub use plan::ImagePlan;
#[cfg(test)]
pub use runner::shapes_differ;
pub use repository::*;
pub use requests::*;
pub use responses::*;
pub use service::*;
pub use svg::sanitize_svg;

use crate::types::files::FileError;
use std::collections::BTreeMap;
use uuid::Uuid;

/// Metadata key naming the Images page run a request belongs to; its usage keeps it, so a run's cost is the sum of those rows.
pub const IMAGE_RUN_METADATA_KEY: &str = "oxide_image_run_id";

/// The metadata every image request of a user carries, so that its usage is recorded for them and the model.
#[must_use]
pub fn image_usage_metadata(user_id: &Uuid, model_id: &Uuid) -> BTreeMap<String, String> {
	BTreeMap::from([
		("oxide_user_id".to_string(), user_id.to_string()),
		("oxide_model_id".to_string(), model_id.to_string()),
		("oxide_request_type".to_string(), "image".to_string()),
	])
}

/// Most characters of a prompt on the Images page.
pub const MAX_IMAGE_PROMPT_CHARS: usize = 10_000;

/// Most results one run may ask for.
pub const MAX_IMAGE_COUNT: u8 = 4;

/// The Images page's runs, results and versions.
pub struct ImageRun;

impl crate::types::BaseType for ImageRun {
	const DEFAULT_PAGE_SIZE: i64 = 20;
}

/// Why a run could not be started or an SVG not be saved; `reason()` is translated as `images.error.<reason>`.
#[derive(Debug, thiserror::Error)]
pub enum ImageRunError {
	#[error("the image does not exist")]
	NotFound,
	#[error("invalid image request")]
	Invalid,
	#[error("the model is not available or cannot do this")]
	ModelUnavailable,
	#[error("invalid SVG")]
	InvalidSvg,
	#[error(transparent)]
	File(#[from] FileError),
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

impl ImageRunError {
	/// The translation suffix shown to the user.
	#[must_use]
	pub const fn reason(&self) -> &'static str {
		match self {
			Self::ModelUnavailable => "model_unavailable",
			Self::InvalidSvg => "invalid_svg",
			_ => "invalid",
		}
	}
}
