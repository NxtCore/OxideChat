use super::abilities::UPSCALE_RESOLUTION;
use super::{ImageAction, ImageArea, ImageModel, ImageOutput, ImageRunError, MAX_IMAGE_COUNT, MAX_IMAGE_PROMPT_CHARS, StartImageRunRequest};
use image::imageops::FilterType;
use image::{GrayImage, ImageFormat, Luma};
use omniference::types::{ImageInput, ImageMask, ImageOperation, ImageOptions};
use std::io::Cursor;

const VECTORIZE_PROMPT: &str = "Turn this picture into a clean vector graphic. Keep its composition, shapes, texts and colours.";
const LAYERS_PROMPT: &str = "Split this picture into layers: the background with everything behind the objects filled in, and every main object on a transparent layer of its own. \
	Every layer has the size of the whole picture, and stacking them gives the picture back.";
const TRANSPARENT_PROMPT: &str = "Remove the background. Keep the main subject exactly as it is, on a transparent background.";

/// How far a pasted area fades into the picture around it, as a part of the picture's shorter side.
const SOFT_EDGE: f64 = 0.01;

/// A checked run: what to send to the model.
#[derive(Debug, Clone)]
pub struct ImagePlan {
	pub operation: ImageOperation,
	pub prompt: String,
	pub options: ImageOptions,
	/// How many images each upstream request asks for; one entry per request.
	pub requests: Vec<u32>,
	/// The selected area: only this part of the answer is kept.
	pub area: Option<ImageArea>,
	/// Whether the model gets a mask of the area; the prompt names the area otherwise. `OpenAI`'s models do not see what a
	/// mask covers and lose it, so they get the whole picture and a description.
	pub mask: bool,
}

impl ImagePlan {
	/// Checks `request`, which changes a result of kind `source`, against what `model` can do and plans its upstream
	/// requests. Only a chat model reads an SVG source; for others its picture must be among the references.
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
			&& (source.is_none() || inputs > 0 || model.writes_code)
			&& (1..=MAX_IMAGE_COUNT).contains(&count)
			&& lists(&abilities.aspect_ratios, request.format.aspect_ratio.as_ref())
			&& lists(&abilities.resolutions, request.format.resolution.as_ref())
			&& lists(&abilities.qualities, request.format.quality.as_ref());
		if !valid {
			return Err(ImageRunError::Invalid);
		}
		let per_request = model.support.max_images.unwrap_or(1).max(1);
		let mask = request.area.is_some() && model.support.mask == Some(ImageMask::White);
		Ok(Self {
			operation: match request.action {
				ImageAction::Upscale => ImageOperation::Upscale,
				_ if inputs > 0 => ImageOperation::Edit,
				_ => ImageOperation::Generate,
			},
			prompt: match request.action {
				ImageAction::Vectorize => VECTORIZE_PROMPT.to_owned(),
				ImageAction::Layers => LAYERS_PROMPT.to_owned(),
				ImageAction::Transparent if model.support.tool.is_none() => TRANSPARENT_PROMPT.to_owned(),
				ImageAction::Transparent | ImageAction::Upscale => String::new(),
				ImageAction::Area if !mask => request.area.map(|area| area.describe(request.prompt.trim())).unwrap_or_default(),
				_ => request.prompt.trim().to_owned(),
			},
			options: options(request, model),
			requests: split(u32::from(count), per_request),
			area: request.area,
			mask,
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

/// The options to send. A transparent picture asks for PNG, because JPEG, the default of several models, has no
/// transparency.
fn options(request: &StartImageRunRequest, model: &ImageModel) -> ImageOptions {
	let transparent = request.action == ImageAction::Transparent;
	let support = &model.support;
	ImageOptions {
		resolution: if request.action == ImageAction::Upscale { Some(UPSCALE_RESOLUTION.to_owned()) } else { request.format.resolution.clone() },
		aspect_ratio: request.format.aspect_ratio.clone(),
		output_format: match request.output {
			ImageOutput::Svg => Some("svg".to_owned()),
			ImageOutput::Image if transparent && support.output_formats.iter().any(|format| format == "png") => Some("png".to_owned()),
			ImageOutput::Image => None,
		},
		quality: request.format.quality.clone(),
		background: (transparent && support.tool.is_none()).then(|| "transparent".to_owned()),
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

	/// Asks to change only this area, for a model that takes no mask.
	fn describe(&self, change: &str) -> String {
		let percent = |value: f64| (value * 100.0).round();
		format!(
			"Change only the area from {}% to {}% of the picture's width and from {}% to {}% of its height, measured from the top left corner: {change}\n\n\
			What changes has to fit completely inside that area. Keep everything else, the framing and the proportions of the picture exactly as they are.",
			percent(self.x),
			percent(self.x + self.width),
			percent(self.y),
			percent(self.y + self.height),
		)
	}

	/// `original` with this area taken from `changed`, as a PNG. Everything outside keeps its exact pixels, whatever
	/// the model did there; inside, the change fades in from the edge. A see-through answer never makes a hole in an
	/// opaque picture.
	///
	/// # Errors
	///
	/// Returns the decoder's or encoder's error.
	pub fn paste(&self, original: &[u8], changed: &[u8]) -> Result<Vec<u8>, image::ImageError> {
		let mut picture = image::load_from_memory(original)?.to_rgba8();
		let (width, height) = picture.dimensions();
		let changed = image::load_from_memory(changed)?;
		let changed = if (changed.width(), changed.height()) == (width, height) {
			changed.to_rgba8()
		} else {
			changed.resize_to_fill(width, height, FilterType::Lanczos3).to_rgba8()
		};
		let soft = (f64::from(width.min(height)) * SOFT_EDGE).max(1.0);
		for (x, y, pixel) in picture.enumerate_pixels_mut() {
			let share = self.depth((f64::from(x) + 0.5, f64::from(y) + 0.5), (f64::from(width), f64::from(height))) / soft;
			if share > 0.0 {
				let mut new = *changed.get_pixel(x, y);
				let mut share = share.min(1.0);
				if pixel.0[3] == u8::MAX {
					share *= f64::from(new.0[3]) / f64::from(u8::MAX);
					new.0[3] = u8::MAX;
				}
				for (old, new) in pixel.0.iter_mut().zip(new.0) {
					*old = (f64::from(*old) + (f64::from(new) - f64::from(*old)) * share).round() as u8;
				}
			}
		}
		let mut bytes = Cursor::new(Vec::new());
		picture.write_to(&mut bytes, ImageFormat::Png)?;
		Ok(bytes.into_inner())
	}

	/// How many pixels a point lies inside this area, negative outside. The picture's own border is no edge of the area.
	fn depth(&self, (x, y): (f64, f64), (width, height): (f64, f64)) -> f64 {
		let side = |start: f64, size: f64, at: f64, length: f64| {
			let before = if start <= 0.0 { f64::INFINITY } else { at - start * length };
			let after = if start + size >= 1.0 { f64::INFINITY } else { (start + size) * length - at };
			before.min(after)
		};
		side(self.x, self.width, x, width).min(side(self.y, self.height, y, height))
	}

	/// The mask of this area for a picture of `width` by `height` pixels, as a PNG: white may change, black stays.
	///
	/// # Errors
	///
	/// Returns the encoder's error.
	pub fn mask(&self, (width, height): (u32, u32)) -> Result<ImageInput, image::ImageError> {
		let inside = |x: u32, y: u32| {
			let (x, y) = ((f64::from(x) + 0.5) / f64::from(width), (f64::from(y) + 0.5) / f64::from(height));
			x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
		};
		let mut bytes = Cursor::new(Vec::new());
		GrayImage::from_fn(width, height, |x, y| Luma([if inside(x, y) { 255 } else { 0 }])).write_to(&mut bytes, ImageFormat::Png)?;
		Ok(ImageInput {
			bytes: bytes.into_inner(),
			media_type: "image/png".to_owned(),
		})
	}
}
