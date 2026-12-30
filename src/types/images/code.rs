//! SVGs a chat model writes as code: what it is asked, and what is read from its reply.

use super::{ImageAction, sanitize_svg};
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use image::imageops::FilterType;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader};
use omniference::types::{ContentPart, ImageInput, Message, Role};
use quick_xml::Reader;
use quick_xml::events::Event;
use std::io::Cursor;

const INSTRUCTIONS: &str = "You draw vector graphics. Reply with one complete SVG file and nothing else: no explanation and no Markdown.\n\
	- Start with <svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"...\"> and choose a view box that fits the subject.\n\
	- Put every main part in a <g> whose id says what it is, such as id=\"sun\", and write texts as <text>.\n\
	- Use shapes, paths, gradients, masks and filters. Scripts, event handlers and addresses outside the file are removed.\n\
	- When you change an SVG, return the whole file and leave everything alone that the change does not concern.";
const REDRAW_PROMPT: &str = "Redraw the attached picture as an SVG. Keep its composition, shapes, texts and colours.";
/// Most characters of an SVG that a model is asked to change, embedded pictures not counted.
const MAX_CODE_CHARS: usize = 200_000;
/// The longest side of a picture sent to a chat model, which reads no more detail than this.
const PICTURE_SIDE: u32 = 1536;
/// The largest picture that is decoded, above what phone cameras take.
const MAX_PIXELS: u64 = 64_000_000;
/// Embedded data shorter than this stays in the code.
const MIN_EMBEDDED_CHARS: usize = 200;

/// The code of an SVG with its embedded pictures and fonts taken out, which no model needs to read or repeat.
pub struct SvgSource {
	pub(crate) code: String,
	embedded: Vec<String>,
}

impl SvgSource {
	/// `None` when the code is too long to send.
	#[must_use]
	pub fn new(markup: &str) -> Option<Self> {
		let mut code = String::with_capacity(markup.len().min(MAX_CODE_CHARS));
		let mut embedded = Vec::new();
		let mut rest = markup;
		while let Some(start) = rest.find("data:") {
			let end = rest[start..].find(['"', '\'', ')', '<', ' ']).map_or(rest.len(), |length| start + length);
			code.push_str(&rest[..start]);
			let data = &rest[start..end];
			if data.len() < MIN_EMBEDDED_CHARS {
				code.push_str(data);
			} else {
				code.push_str(&placeholder(embedded.len()));
				embedded.push(data.to_owned());
			}
			rest = &rest[end..];
		}
		code.push_str(rest);
		(code.chars().count() <= MAX_CODE_CHARS).then_some(Self { code, embedded })
	}

	fn restore(&self, code: &str) -> String {
		self.embedded.iter().enumerate().fold(code.to_owned(), |code, (index, data)| code.replace(&placeholder(index), data))
	}
}

fn placeholder(index: usize) -> String {
	format!("data:,embedded-{index}.")
}

/// What to ask a chat model for: `prompt` is the user's, `source` the SVG to change.
pub(super) fn messages(action: ImageAction, prompt: &str, source: Option<&SvgSource>, pictures: &[ImageInput]) -> Vec<Message> {
	let task = match (action, source) {
		(ImageAction::Vectorize, _) => REDRAW_PROMPT.to_owned(),
		(_, Some(source)) => format!("{}\n\nChange this SVG as follows: {prompt}", source.code),
		_ => prompt.to_owned(),
	};
	let mut parts: Vec<ContentPart> = pictures
		.iter()
		.map(|picture| ContentPart::ImageUrl {
			url: format!("data:{};base64,{}", picture.media_type, BASE64.encode(&picture.bytes)),
			mime: Some(picture.media_type.clone()),
		})
		.collect();
	parts.push(ContentPart::Text(task));
	let message = |role, parts| Message {
		role,
		parts,
		name: None,
		is_error: None,
	};
	vec![message(Role::System, vec![ContentPart::Text(INSTRUCTIONS.to_owned())]), message(Role::User, parts)]
}

/// Whether a picture is small enough to hold in memory. A file of a few bytes can claim any size, and the decoder allocates
/// what the header says.
#[must_use]
pub(super) fn within_pixel_limit((width, height): (u32, u32)) -> bool {
	u64::from(width) * u64::from(height) <= MAX_PIXELS
}

/// A picture in a size chat models take and the right way up, since not every one of them reads the orientation a camera
/// stored; `None` when it cannot be read.
#[must_use]
pub fn readable_picture(picture: &ImageInput) -> Option<ImageInput> {
	let mut decoder = ImageReader::new(Cursor::new(&picture.bytes)).with_guessed_format().ok()?.into_decoder().ok()?;
	if !within_pixel_limit(decoder.dimensions()) {
		return None;
	}
	let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
	let mut decoded = DynamicImage::from_decoder(decoder).ok()?;
	let fits = decoded.width().max(decoded.height()) <= PICTURE_SIDE;
	if fits && orientation == Orientation::NoTransforms {
		return Some(picture.clone());
	}
	if !fits {
		decoded = decoded.resize(PICTURE_SIDE, PICTURE_SIDE, FilterType::Triangle);
	}
	decoded.apply_orientation(orientation);
	let mut bytes = Cursor::new(Vec::new());
	decoded.write_to(&mut bytes, ImageFormat::Png).ok()?;
	Some(ImageInput {
		bytes: bytes.into_inner(),
		media_type: "image/png".to_owned(),
	})
}

/// The SVG in a finished reply, which some models wrap in Markdown or a sentence.
#[must_use]
pub fn finished_svg(reply: &str, source: Option<&SvgSource>) -> Option<String> {
	let start = reply.find("<svg")?;
	let end = reply.rfind("</svg>")? + "</svg>".len();
	let code = reply.get(start..end).filter(|code| !code.is_empty())?;
	Some(source.map_or_else(|| code.to_owned(), |source| source.restore(code)))
}

/// What can already be drawn of a reply that is still being written: its complete elements, with the open ones closed.
#[must_use]
pub fn unfinished_svg(reply: &str, source: Option<&SvgSource>) -> Option<String> {
	let code = &reply[reply.find("<svg")?..];
	let code = &code[..=code.rfind('>')?];
	let mut reader = Reader::from_str(code);
	let mut open: Vec<String> = Vec::new();
	loop {
		match reader.read_event().ok()? {
			Event::Start(element) => open.push(element.name().as_ref().to_owned()),
			Event::End(_) => {
				open.pop();
				if open.is_empty() {
					break;
				}
			}
			Event::Eof => break,
			_ => {}
		}
	}
	let mut code = code.to_owned();
	for name in open.iter().rev() {
		code.push_str(&format!("</{name}>"));
	}
	sanitize_svg(&source.map_or_else(|| code.clone(), |source| source.restore(&code))).map(|svg| svg.markup)
}
