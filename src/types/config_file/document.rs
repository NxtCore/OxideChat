use super::problem::{FieldPath, Finding, Position, Problem, Segment};
use saphyr_parser::{Event, Parser, ScalarStyle, ScanError, Span, StrInput, Tag};
use serde_json::{Map, Number, Value};
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};

/// Largest file that is read, in bytes.
pub const MAX_CONFIG_BYTES: usize = 1024 * 1024;
const MAX_VALUES: usize = 50_000;
const MAX_DEPTH: usize = 32;
/// Text an alias repeats counts as one more value per this many bytes, so aliases cannot multiply large texts.
const TEXT_BYTES_PER_VALUE: usize = 256;

const START: Position = Position { line: 1, column: 1 };

/// A parsed file: its values and where each of them is.
#[derive(Debug)]
pub struct Document {
	pub value: Value,
	positions: HashMap<FieldPath, Position>,
	removed: BTreeMap<FieldPath, Vec<usize>>,
}

impl Document {
	/// Reads YAML, and JSON as the subset of YAML it is. Repeated keys are reported together; the first syntax error
	/// ends the reading, because nothing after it can be trusted.
	///
	/// # Errors
	///
	/// Returns the problems when the text is not one readable document.
	pub fn parse(text: &str) -> Result<Self, Vec<Problem>> {
		if text.len() > MAX_CONFIG_BYTES {
			let finding = Finding::error(
				"too_large",
				format!("The file is larger than {MAX_CONFIG_BYTES} bytes."),
				"Remove what is not configuration.",
			);
			return Err(vec![finding.at(FieldPath::default(), START)]);
		}
		let mut reader = Reader {
			parser: Parser::new_from_str(text.strip_prefix('\u{feff}').unwrap_or(text)),
			positions: HashMap::new(),
			anchors: HashMap::new(),
			problems: Vec::new(),
			values: 0,
		};
		match reader.document() {
			Ok(value) if reader.problems.is_empty() => Ok(Self {
				value,
				positions: reader.positions,
				removed: BTreeMap::new(),
			}),
			Ok(_) => Err(reader.problems),
			Err(problem) => {
				reader.problems.push(problem);
				Err(reader.problems)
			}
		}
	}

	/// The place of a value; for one that is not in the file, the place of the closest mapping or list around it.
	#[must_use]
	pub fn position(&self, path: &FieldPath) -> Position {
		let mut path = path.clone();
		loop {
			if let Some(position) = self.positions.get(&path) {
				return *position;
			}
			match path.parent() {
				Some(parent) => path = parent,
				None => return START,
			}
		}
	}

	/// Takes the values at `paths` out, so what is left can be read into types and checked further.
	pub fn remove(&mut self, mut paths: Vec<FieldPath>) {
		paths.sort_unstable();
		paths.dedup();
		for path in paths.into_iter().rev() {
			let original = self.original_path(&path);
			let Some((last, parents)) = path.0.split_last() else {
				self.value = Value::Object(Map::new());
				continue;
			};
			let parent = parents.iter().try_fold(&mut self.value, |value, segment| match segment {
				Segment::Key(key) => value.get_mut(key),
				Segment::Index(index) => value.get_mut(index),
			});
			match (parent, last) {
				(Some(Value::Object(entries)), Segment::Key(key)) => {
					entries.remove(key);
				}
				(Some(Value::Array(items)), Segment::Index(index)) if *index < items.len() => {
					items.remove(*index);
					if let Some((Segment::Index(index), parents)) = original.0.split_last() {
						let removed = self.removed.entry(FieldPath(parents.to_vec())).or_default();
						removed.push(*index);
						removed.sort_unstable();
					}
				}
				_ => {}
			}
		}
	}

	/// The path a value has in the file, given its path after [`Self::remove`] took list items before it out.
	#[must_use]
	pub fn original_path(&self, path: &FieldPath) -> FieldPath {
		let mut original = FieldPath::default();
		for segment in &path.0 {
			let segment = match segment {
				Segment::Key(_) => segment.clone(),
				Segment::Index(index) => {
					let removed = self.removed.get(&original).map_or(&[][..], Vec::as_slice);
					Segment::Index(removed.iter().fold(*index, |index, removed| if *removed <= index { index + 1 } else { index }))
				}
			};
			original.0.push(segment);
		}
		original
	}
}

fn position(span: Span) -> Position {
	Position {
		line: span.start.line().max(1),
		column: span.start.col() + 1,
	}
}

fn syntax_problem(error: &ScanError) -> Problem {
	let place = Position {
		line: error.marker().line().max(1),
		column: error.marker().col() + 1,
	};
	Finding::error(
		"syntax",
		format!("The file is not valid YAML or JSON: {}.", error.info()),
		"Check the indentation, quotes and brackets on this line and the one before it.",
	)
	.at(FieldPath::default(), place)
}

struct Reader<'a> {
	parser: Parser<'a, StrInput<'a>>,
	positions: HashMap<FieldPath, Position>,
	anchors: HashMap<usize, Value>,
	problems: Vec<Problem>,
	values: usize,
}

impl<'a> Reader<'a> {
	fn next(&mut self) -> Result<(Event<'a>, Span), Problem> {
		match self.parser.next_event() {
			Some(Ok(event)) => Ok(event),
			Some(Err(error)) => Err(syntax_problem(&error)),
			None => Ok((Event::StreamEnd, Span::default())),
		}
	}

	fn document(&mut self) -> Result<Value, Problem> {
		let mut document = None;
		loop {
			let (event, span) = self.next()?;
			match event {
				Event::StreamEnd => break,
				Event::DocumentStart(_) if document.is_some() => {
					let finding = Finding::error(
						"multiple_documents",
						"The file contains more than one document.",
						"Remove the `---` line and everything that does not belong to this configuration.",
					);
					return Err(finding.at(FieldPath::default(), position(span)));
				}
				Event::DocumentStart(_) => {
					let (event, span) = self.next()?;
					document = Some(self.value(event, span, &FieldPath::default())?);
				}
				_ => {}
			}
		}
		match document {
			Some(value) if !value.is_null() => Ok(value),
			_ => Err(Finding::error("empty", "The file is empty.", "Add `version: 1` and the settings you want to manage.").at(FieldPath::default(), START)),
		}
	}

	fn count(&mut self, added: usize, path: &FieldPath, span: Span) -> Result<(), Problem> {
		self.values += added;
		if self.values > MAX_VALUES || path.0.len() > MAX_DEPTH {
			let finding = Finding::error(
				"too_complex",
				"The file contains too many or too deeply nested values.",
				"Remove what is not configuration, such as aliases that repeat large parts.",
			);
			return Err(finding.at(path.clone(), position(span)));
		}
		Ok(())
	}

	fn value(&mut self, event: Event<'a>, span: Span, path: &FieldPath) -> Result<Value, Problem> {
		self.count(1, path, span)?;
		self.positions.entry(path.clone()).or_insert_with(|| position(span));
		let (anchor, value) = match event {
			Event::Alias(anchor) => return self.alias(anchor, span, path),
			Event::Scalar(text, style, anchor, tag) => {
				let text_tag = self.is_text(tag.as_ref(), span, path);
				let value = if style == ScalarStyle::Plain && !text_tag {
					plain_scalar(&text)
				} else {
					Value::String(text.into_owned())
				};
				(anchor, value)
			}
			Event::SequenceStart(anchor, tag) => {
				self.is_text(tag.as_ref(), span, path);
				(anchor, self.sequence(path)?)
			}
			Event::MappingStart(anchor, tag) => {
				self.is_text(tag.as_ref(), span, path);
				(anchor, self.mapping(path)?)
			}
			_ => (0, Value::Null),
		};
		if anchor > 0 {
			self.anchors.insert(anchor, value.clone());
		}
		Ok(value)
	}

	/// Whether a `!!str` tag makes the value text; tags outside YAML's own are reported.
	fn is_text(&mut self, tag: Option<&Cow<'a, Tag>>, span: Span, path: &FieldPath) -> bool {
		let Some(tag) = tag else {
			return false;
		};
		if !tag.is_yaml_core_schema() {
			let finding = Finding::error(
				"unknown_tag",
				format!("The tag `{}{}` is not supported.", tag.handle, tag.suffix),
				"Remove the tag. To read an environment variable, write `{ env: NAME }`.",
			);
			self.problems.push(finding.at(path.clone(), position(span)));
		}
		tag.suffix == "str"
	}

	fn sequence(&mut self, path: &FieldPath) -> Result<Value, Problem> {
		let mut items = Vec::new();
		loop {
			let (event, span) = self.next()?;
			if event == Event::SequenceEnd {
				return Ok(Value::Array(items));
			}
			items.push(self.value(event, span, &path.join(items.len()))?);
		}
	}

	fn mapping(&mut self, path: &FieldPath) -> Result<Value, Problem> {
		let mut entries = Map::new();
		loop {
			let (event, span) = self.next()?;
			let key = match event {
				Event::MappingEnd => return Ok(Value::Object(entries)),
				Event::Scalar(key, ..) => key.into_owned(),
				_ => {
					let finding = Finding::error(
						"complex_key",
						"A key must be plain text.",
						"Write the key as text. If this is a template placeholder, put it in quotes.",
					);
					return Err(finding.at(path.clone(), position(span)));
				}
			};
			let field = path.join(key.as_str());
			if entries.contains_key(&key) {
				let first = self.positions.get(&field).map_or(START, |first| *first);
				let finding = Finding::error("duplicate_key", format!("`{key}` is already set on line {}.", first.line), "Keep one of them.");
				self.problems.push(finding.at(field.clone(), position(span)));
			}
			self.positions.entry(field.clone()).or_insert_with(|| position(span));
			let (event, span) = self.next()?;
			let value = self.value(event, span, &field)?;
			entries.insert(key, value);
		}
	}

	fn alias(&mut self, anchor: usize, span: Span, path: &FieldPath) -> Result<Value, Problem> {
		let Some(value) = self.anchors.get(&anchor).cloned() else {
			let finding = Finding::error(
				"recursive_alias",
				"The alias refers to the value it is part of.",
				"Write the value out instead of using an alias.",
			);
			return Err(finding.at(path.clone(), position(span)));
		};
		self.count(count_values(&value), path, span)?;
		Ok(value)
	}
}

fn count_values(value: &Value) -> usize {
	1 + match value {
		Value::Array(items) => items.iter().map(count_values).sum(),
		Value::Object(entries) => entries.values().map(count_values).sum(),
		Value::String(text) => text.len() / TEXT_BYTES_PER_VALUE,
		_ => 0,
	}
}

/// An unquoted scalar by the rules of the YAML 1.2 core schema: `yes` and `on` are text.
pub(super) fn plain_scalar(text: &str) -> Value {
	match text {
		"" | "~" | "null" | "Null" | "NULL" => Value::Null,
		"true" | "True" | "TRUE" => Value::Bool(true),
		"false" | "False" | "FALSE" => Value::Bool(false),
		_ => number(text).map_or_else(|| Value::String(text.to_owned()), Value::Number),
	}
}

fn number(text: &str) -> Option<Number> {
	let radix = |prefix: &str, radix: u32| {
		text.strip_prefix(prefix)
			.filter(|digits| !digits.starts_with(['+', '-']))
			.and_then(|digits| u64::from_str_radix(digits, radix).ok())
	};
	if let Some(number) = radix("0x", 16).or_else(|| radix("0o", 8)) {
		return Some(number.into());
	}
	let digits = text.strip_prefix(['+', '-']).unwrap_or(text);
	let starts_like_number = digits.strip_prefix('.').unwrap_or(digits).starts_with(|c: char| c.is_ascii_digit());
	if !starts_like_number || !digits.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-')) {
		return None;
	}
	let integer = text.parse::<i64>().map(Number::from).or_else(|_| text.parse::<u64>().map(Number::from));
	integer.ok().or_else(|| text.parse::<f64>().ok().and_then(Number::from_f64))
}
