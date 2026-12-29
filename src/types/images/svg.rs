//! Makes an SVG from a model or a user safe to store and open: what runs code or loads something from elsewhere goes,
//! artwork, embedded pictures and embedded fonts stay.

use crate::utils::extract::MAX_UPLOAD_BYTES;
use quick_xml::events::{BytesEnd, BytesStart, BytesText, Event};
use quick_xml::{Reader, Writer, XmlVersion};

const SVG_NAMESPACE: &str = "http://www.w3.org/2000/svg";
const XLINK_NAMESPACE: &str = "http://www.w3.org/1999/xlink";
/// The size of an SVG that names none, as browsers assume.
const DEFAULT_SIZE: (f64, f64) = (300.0, 150.0);
const MAX_SIDE: f64 = 100_000.0;

/// Elements that are kept; any other element is dropped with its content.
const ELEMENTS: [&str; 67] = [
	"a", "animate", "animateColor", "animateMotion", "animateTransform", "circle", "clipPath", "defs", "desc", "ellipse", "feBlend", "feColorMatrix",
	"feComponentTransfer", "feComposite", "feConvolveMatrix", "feDiffuseLighting", "feDisplacementMap", "feDistantLight", "feDropShadow", "feFlood", "feFuncA",
	"feFuncB", "feFuncG", "feFuncR", "feGaussianBlur", "feImage", "feMerge", "feMergeNode", "feMorphology", "feOffset", "fePointLight", "feSpecularLighting",
	"feSpotLight", "feTile", "feTurbulence", "filter", "font", "font-face", "g", "glyph", "hkern", "image", "line", "linearGradient", "marker", "mask",
	"missing-glyph", "mpath", "path", "pattern", "polygon", "polyline", "radialGradient", "rect", "set", "solidcolor", "stop", "style", "svg", "switch", "symbol",
	"text", "textPath", "title", "tspan", "use", "vkern",
];

/// What an address inside an SVG may start with besides `#`: embedded pictures and fonts.
const EMBEDDED: [&str; 11] = [
	"data:image/png",
	"data:image/jpeg",
	"data:image/jpg",
	"data:image/gif",
	"data:image/webp",
	"data:font/",
	"data:application/font",
	"data:application/x-font",
	"data:application/vnd.ms-fontobject",
	"data:application/octet-stream",
	"data:;base64,",
];

/// A cleaned SVG and the size it is drawn at.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CleanSvg {
	pub markup: String,
	pub width: i32,
	pub height: i32,
}

/// Cleans an SVG file; `None` when it is not one, is broken or is too large.
#[must_use]
pub fn sanitize_svg(markup: &str) -> Option<CleanSvg> {
	if markup.len() > MAX_UPLOAD_BYTES {
		return None;
	}
	let mut reader = Reader::from_str(markup.trim_start_matches('\u{feff}').trim());
	let mut cleaner = Cleaner {
		writer: Writer::new(Vec::with_capacity(markup.len())),
		uses_xlink: markup.contains("xlink:"),
		..Cleaner::default()
	};
	loop {
		match reader.read_event().ok()? {
			Event::Start(element) => cleaner.start(&element, false)?,
			Event::Empty(element) => cleaner.start(&element, true)?,
			Event::End(_) => cleaner.end()?,
			Event::Text(text) => cleaner.text(&text)?,
			Event::CData(data) => cleaner.text(&BytesText::new(&data.into_inner()))?,
			Event::GeneralRef(entity) => cleaner.entity(&entity.into_inner())?,
			Event::Eof => break,
			Event::Comment(_) | Event::Decl(_) | Event::PI(_) | Event::DocType(_) => {}
		}
	}
	let (width, height) = cleaner.size.filter(|_| cleaner.open.is_empty())?;
	Some(CleanSvg {
		markup: String::from_utf8(cleaner.writer.into_inner()).ok()?,
		width,
		height,
	})
}

struct Cleaner {
	writer: Writer<Vec<u8>>,
	/// Names of the kept elements that are still open.
	open: Vec<String>,
	/// How deep the reader is inside a dropped element.
	dropped: usize,
	/// The rules of the `<style>` being read, which holds only text: an element inside would end them for the cleaner,
	/// while a browser reads on.
	style: Option<String>,
	/// Set once the root was read.
	size: Option<(i32, i32)>,
	uses_xlink: bool,
}

impl Default for Cleaner {
	fn default() -> Self {
		Self {
			writer: Writer::new(Vec::new()),
			open: Vec::new(),
			dropped: 0,
			style: None,
			size: None,
			uses_xlink: false,
		}
	}
}

impl Cleaner {
	fn start(&mut self, element: &BytesStart<'_>, is_empty: bool) -> Option<()> {
		let name = element.name();
		let name = name.as_ref();
		let is_root = self.open.is_empty() && self.dropped == 0;
		if is_root && (self.size.is_some() || local(name) != "svg") {
			return None;
		}
		let attributes = attributes(element);
		if self.dropped > 0 || self.style.is_some() || !is_kept(name, &attributes) {
			self.dropped += usize::from(!is_empty);
			return Some(());
		}
		let mut kept = BytesStart::new(name.to_owned());
		if is_root {
			self.root(&mut kept, &attributes)?;
		} else {
			kept.extend_attributes(attributes.iter().map(|(name, value)| (name.as_str(), value.as_str())));
		}
		if is_empty {
			return self.write(Event::Empty(kept));
		}
		self.style = (local(name) == "style").then(String::new);
		self.open.push(name.to_owned());
		self.write(Event::Start(kept))
	}

	/// Writes the root's attributes with its namespaces and size filled in: without them browsers show nothing, and
	/// Firefox cannot draw the file into a PNG.
	fn root(&mut self, root: &mut BytesStart<'_>, attributes: &[(String, String)]) -> Option<()> {
		let find = |wanted: &str| attributes.iter().find(|(name, _)| name == wanted).map(|(_, value)| value.as_str());
		let length = |wanted: &str| find(wanted).and_then(|value| value.trim().trim_end_matches("px").trim().parse::<f64>().ok()).filter(|value| *value > 0.0);
		let view_box: Vec<f64> = find("viewBox").map(|value| value.split([' ', ',']).filter_map(|part| part.parse().ok()).collect()).unwrap_or_default();
		let (box_width, box_height) = match view_box[..] {
			[_, _, width, height] if width > 0.0 && height > 0.0 => (width, height),
			_ => DEFAULT_SIZE,
		};
		let (width, height) = match (length("width"), length("height")) {
			(Some(width), Some(height)) => (width, height),
			(Some(width), None) => (width, width * box_height / box_width),
			(None, Some(height)) => (height * box_width / box_height, height),
			(None, None) => (box_width, box_height),
		};
		let side = |value: f64| value.round().clamp(1.0, MAX_SIDE) as i32;
		let (width, height) = (side(width), side(height));
		self.size = Some((width, height));
		if find("xmlns").is_some_and(|namespace| namespace != SVG_NAMESPACE) {
			return None;
		}
		if find("xmlns").is_none() && find("xmlns:svg").is_none() {
			root.push_attribute(("xmlns", SVG_NAMESPACE));
		}
		if self.uses_xlink && find("xmlns:xlink").is_none() {
			root.push_attribute(("xmlns:xlink", XLINK_NAMESPACE));
		}
		root.extend_attributes(attributes.iter().filter(|(name, _)| name != "width" && name != "height").map(|(name, value)| (name.as_str(), value.as_str())));
		root.push_attribute(("width", width.to_string().as_str()));
		root.push_attribute(("height", height.to_string().as_str()));
		Some(())
	}

	fn end(&mut self) -> Option<()> {
		if self.dropped > 0 {
			self.dropped -= 1;
			return Some(());
		}
		let name = self.open.pop()?;
		if let Some(rules) = self.style.take() {
			self.write(Event::Text(BytesText::new(&clean_css(&rules))))?;
		}
		self.write(Event::End(BytesEnd::new(name)))
	}

	fn text(&mut self, text: &BytesText<'_>) -> Option<()> {
		if self.dropped > 0 || self.open.is_empty() {
			return Some(());
		}
		if let Some(rules) = &mut self.style {
			rules.push_str(&quick_xml::escape::unescape(&text.xml10_content()).ok()?);
			return Some(());
		}
		self.write(Event::Text(text.borrow()))
	}

	/// Keeps XML's own entities and character references; others were defined in the dropped DOCTYPE.
	fn entity(&mut self, name: &str) -> Option<()> {
		let entity = format!("&{name};");
		if !name.starts_with('#') && !["lt", "gt", "amp", "quot", "apos"].contains(&name) {
			return Some(());
		}
		self.text(&BytesText::from_escaped(entity))
	}

	fn write(&mut self, event: Event<'_>) -> Option<()> {
		self.writer.write_event(event).ok()
	}
}

/// A name without its namespace prefix.
fn local(name: &str) -> &str {
	name.rsplit_once(':').map_or(name, |(_, local)| local)
}

/// Whether an element stays: a known one that is not an animation of a link or an event handler.
fn is_kept(name: &str, attributes: &[(String, String)]) -> bool {
	let is_svg = name.split_once(':').is_none_or(|(prefix, _)| prefix == "svg");
	let animates_code = attributes
		.iter()
		.any(|(name, value)| name == "attributeName" && (local(value.trim()).eq_ignore_ascii_case("href") || starts_with(local(value.trim()), "on")));
	is_svg && ELEMENTS.contains(&local(name)) && !animates_code
}

/// The attributes that stay, with their values cleaned.
fn attributes(element: &BytesStart<'_>) -> Vec<(String, String)> {
	element
		.attributes()
		.flatten()
		.filter_map(|attribute| {
			let name = attribute.key.as_ref().to_owned();
			let value = attribute.normalized_value(XmlVersion::Implicit1_0).ok()?.into_owned();
			let prefix = name.split_once(':').map(|(prefix, _)| prefix);
			let is_link = ["href", "src"].contains(&local(&name).to_ascii_lowercase().as_str());
			if name == "xmlns" || prefix == Some("xmlns") {
				return Some((name, value));
			}
			if prefix.is_some_and(|prefix| prefix != "xlink" && prefix != "xml") || name == "xml:base" || starts_with(local(&name), "on") {
				return None;
			}
			if is_link {
				return is_local(&value).then_some((name, value));
			}
			let value = if value.contains('(') || name == "style" { clean_css(&value) } else { value };
			Some((name, value))
		})
		.collect()
}

fn starts_with(text: &str, prefix: &str) -> bool {
	text.get(..prefix.len()).is_some_and(|start| start.eq_ignore_ascii_case(prefix))
}

/// Whether an address stays inside the file.
fn is_local(address: &str) -> bool {
	let address = address.trim();
	address.starts_with('#') || EMBEDDED.iter().any(|prefix| starts_with(address, prefix))
}

/// Whether an address in CSS stays inside the file. One with a quote, bracket or line break is refused: a browser would
/// end it earlier than the search in [`clean_css`] does.
fn is_local_in_css(address: &str) -> bool {
	is_local(address) && !address.contains(['"', '\'', '(', ')', '{', '}', '\n', '\r', '\u{c}'])
}

/// CSS with a space for every comment, which can hide where an address really ends.
fn without_comments(css: &str) -> String {
	let mut clean = String::with_capacity(css.len());
	let mut rest = css;
	while let Some((before, comment)) = rest.split_once("/*") {
		clean.push_str(before);
		clean.push(' ');
		rest = comment.split_once("*/").map_or("", |(_, after)| after);
	}
	clean.push_str(rest);
	clean
}

/// `css` with `replacement` for every part that starts with `start`, in upper or lower case. `length` measures such a part
/// in the text that begins with it. Reads the text once, since a file may repeat a part a million times.
fn replace_parts(css: &str, start: &str, replacement: &str, length: impl Fn(&str) -> usize) -> String {
	let lower = css.to_ascii_lowercase();
	let mut clean = String::with_capacity(css.len());
	let mut from = 0;
	while let Some(at) = lower[from..].find(start).map(|at| from + at) {
		clean.push_str(&css[from..at]);
		clean.push_str(replacement);
		from = at + length(&css[at..]);
	}
	clean.push_str(&css[from..]);
	clean
}

/// CSS without comments, imports and addresses outside the file. Backslashes go first, because they can spell `url` in
/// ways the search below does not see. What is cut out leaves a space, so that nothing new forms around it.
fn clean_css(css: &str) -> String {
	let mut rest = without_comments(&css.replace('\\', ""));
	for function in ["image-set(", "src("] {
		rest = replace_parts(&rest, function, "none(", |_| function.len());
	}
	let rest = replace_parts(&rest, "@import", " ", |rule| rule.find(';').map_or(rule.len(), |end| end + 1));
	let lower = rest.to_ascii_lowercase();
	let mut clean = String::with_capacity(rest.len());
	let mut from = 0;
	while let Some(at) = lower[from..].find("url(").map(|at| from + at) {
		let start = at + "url(".len();
		let quote = rest[start..].trim_start().chars().next().filter(|first| *first == '"' || *first == '\'');
		let closing = match quote {
			Some(quote) => rest[start..].match_indices(quote).nth(1).and_then(|(end, _)| rest[start + end..].find(')').map(|close| end + close)),
			None => rest[start..].find(')'),
		};
		let end = closing.map_or(rest.len(), |length| start + length);
		let address = rest[start..end].trim().trim_matches(['"', '\'']);
		clean.push_str(&rest[from..at]);
		from = (end + 1).min(rest.len());
		if closing.is_some() && is_local_in_css(address) {
			clean.push_str(&rest[at..from]);
		} else {
			clean.push_str("none");
		}
	}
	clean.push_str(&rest[from..]);
	clean
}
