use super::abilities::UPSCALE_RESOLUTION;
use super::{ImageAction, ImageArea, ImageModel, ImageOutput, ImageRunError, MAX_IMAGE_COUNT, MAX_IMAGE_PROMPT_CHARS, StartImageRunRequest};
use image::{GrayImage, ImageFormat, Luma, Rgba, RgbaImage};
use omniference::types::{ImageInput, ImageMask, ImageOperation, ImageOptions};
use std::io::Cursor;

const VECTORIZE_PROMPT: &str = "Turn this picture into a clean vector graphic. Keep its composition, shapes, texts and colours.";
const LAYERS_PROMPT: &str = "Split this picture into layers: the background with everything behind the objects filled in, and every main object on a transparent layer of its own. \
	Every layer has the size of the whole picture, and stacking them gives the picture back.";
const TRANSPARENT_PROMPT: &str = "Remove the background. Keep the main subject exactly as it is, on a transparent background.";

/// A checked run: what to send to the model.
#[derive(Debug, Clone)]
pub struct ImagePlan {
	pub operation: ImageOperation,
	pub prompt: String,
	pub options: ImageOptions,
	/// How many images each upstream request asks for; one entry per request.
	pub requests: Vec<u32>,
	/// The selected area and how the model reads a mask.
	pub mask: Option<(ImageArea, ImageMask)>,
}

impl ImagePlan {
	/// Checks `request`, which changes a result of kind `source`, against what `model` can do and plans its upstream
	/// requests. An SVG source is never sent, so its picture must be among the references.
	///
	/// # Errors
	///
	/// [`ImageRunError::ModelUnavailable`] when the model cannot do the action or takes fewer pictures, and
	/// [`ImageRunError::Invalid`] for a missing prompt, source or area or an option the model does not list.
	pub fn new(request: &StartImageRunRequest, model: &ImageModel, source: Option<ImageOutput>) -> Result<Self, ImageRunError> {
		let abilities = model.abilities();
		let inputs = request.reference_ids.len() + usize::from(source == Some(ImageOutput::Image));
		let able = abilities.actions.contains(&request.action) && abilities.outputs.contains(&request.output);
		if !able || u32::try_from(inputs).unwrap_or(u32::MAX) > abilities.max_references {
			return Err(ImageRunError::ModelUnavailable);
		}
		let lists = |values: &[String], value: Option<&String>| value.is_none_or(|value| values.contains(value));
		let count = request.count.unwrap_or(1);
		let valid = is_consistent(request)
			&& (source.is_none() || inputs > 0)
			&& (1..=MAX_IMAGE_COUNT).contains(&count)
			&& lists(&abilities.aspect_ratios, request.aspect_ratio.as_ref())
			&& lists(&abilities.resolutions, request.resolution.as_ref());
		if !valid {
			return Err(ImageRunError::Invalid);
		}
		let support = model.support.as_ref();
		let per_request = support.and_then(|support| support.max_images).unwrap_or(1).max(1);
		Ok(Self {
			operation: match request.action {
				ImageAction::Upscale => ImageOperation::Upscale,
				_ if inputs > 0 => ImageOperation::Edit,
				_ => ImageOperation::Generate,
			},
			prompt: match request.action {
				ImageAction::Vectorize => VECTORIZE_PROMPT.to_owned(),
				ImageAction::Layers => LAYERS_PROMPT.to_owned(),
				ImageAction::Transparent => TRANSPARENT_PROMPT.to_owned(),
				ImageAction::Upscale => String::new(),
				_ => request.prompt.trim().to_owned(),
			},
			options: options(request, model),
			requests: split(u32::from(count), per_request),
			mask: request.area.zip(support.and_then(|support| support.mask)),
		})
	}
}

/// Whether the request carries what its action needs, and nothing that only another action takes.
fn is_consistent(request: &StartImageRunRequest) -> bool {
	let prompt = request.prompt.trim();
	let needs_prompt = matches!(request.action, ImageAction::Generate | ImageAction::Change | ImageAction::Area);
	let generates = request.action == ImageAction::Generate;
	let output = match request.action {
		ImageAction::Generate | ImageAction::Change => request.output,
		ImageAction::Vectorize => ImageOutput::Svg,
		_ => ImageOutput::Image,
	};
	prompt.chars().count() <= MAX_IMAGE_PROMPT_CHARS
		&& prompt.is_empty() != needs_prompt
		&& generates != request.source_id.is_some()
		&& (generates || request.count.unwrap_or(1) == 1)
		&& (request.action == ImageAction::Area) == request.area.is_some()
		&& request.area.is_none_or(|area| area.is_valid())
		&& request.output == output
}

fn options(request: &StartImageRunRequest, model: &ImageModel) -> ImageOptions {
	let transparent = request.action == ImageAction::Transparent;
	let formats = model.support.as_ref().map(|support| support.output_formats.as_slice()).unwrap_or_default();
	ImageOptions {
		resolution: if request.action == ImageAction::Upscale { Some(UPSCALE_RESOLUTION.to_owned()) } else { request.resolution.clone() },
		aspect_ratio: request.aspect_ratio.clone(),
		output_format: match request.output {
			ImageOutput::Svg => Some("svg".to_owned()),
			// JPEG, the default of several models, has no transparency.
			ImageOutput::Image if transparent && formats.iter().any(|format| format == "png") => Some("png".to_owned()),
			ImageOutput::Image => None,
		},
		background: transparent.then(|| "transparent".to_owned()),
		..ImageOptions::default()
	}
}

/// `count` images in requests of at most `per_request`.
fn split(count: u32, per_request: u32) -> Vec<u32> {
	(0..count.div_ceil(per_request)).map(|index| (count - index * per_request).min(per_request)).collect()
}

impl ImageArea {
	fn is_valid(&self) -> bool {
		let within = |start: f64, size: f64| start >= 0.0 && size > 0.0 && start + size <= 1.0 + 1e-6;
		within(self.x, self.width) && within(self.y, self.height)
	}

	/// The mask of this area for a picture of `width` by `height` pixels, as a PNG.
	///
	/// # Errors
	///
	/// Returns the encoder's error.
	pub fn mask(&self, (width, height): (u32, u32), kind: ImageMask) -> Result<ImageInput, image::ImageError> {
		let inside = |x: u32, y: u32| {
			let (x, y) = ((f64::from(x) + 0.5) / f64::from(width), (f64::from(y) + 0.5) / f64::from(height));
			x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
		};
		let mut bytes = Cursor::new(Vec::new());
		match kind {
			ImageMask::White => GrayImage::from_fn(width, height, |x, y| Luma([if inside(x, y) { 255 } else { 0 }])).write_to(&mut bytes, ImageFormat::Png)?,
			ImageMask::Transparent => RgbaImage::from_fn(width, height, |x, y| Rgba([0, 0, 0, if inside(x, y) { 0 } else { 255 }])).write_to(&mut bytes, ImageFormat::Png)?,
		}
		Ok(ImageInput {
			bytes: bytes.into_inner(),
			media_type: "image/png".to_owned(),
		})
	}
}
