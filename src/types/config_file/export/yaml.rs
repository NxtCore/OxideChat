use crate::types::config_file::document::plain_scalar;
use rust_decimal::Decimal;
use serde_json::Value;
use std::fmt::Write;

/// Longest list that is written on one line, in characters.
const MAX_LINE: usize = 80;
/// Words that other YAML readers take for something else than text.
const AMBIGUOUS: [&str; 6] = ["yes", "no", "on", "off", "y", "n"];

/// A value of an exported file.
#[derive(Debug, Clone, PartialEq)]
pub enum Node {
	/// A number, `true`, `false` or `null`.
	Plain(String),
	Text(String),
	/// An environment variable that holds the value.
	Variable(String),
	List(Vec<Self>),
	Fields(Fields),
}

/// A mapping whose fields are written in the order they were added.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Fields(Vec<(String, Node)>);

impl Fields {
	#[must_use]
	pub fn set(mut self, key: impl Into<String>, value: impl Into<Node>) -> Self {
		self.0.push((key.into(), value.into()));
		self
	}

	/// Leaves the field out when there is no value.
	#[must_use]
	pub fn maybe(self, key: &str, value: Option<impl Into<Node>>) -> Self {
		match value {
			Some(value) => self.set(key, value),
			None => self,
		}
	}

	/// Leaves the field out when it has the value the file assumes anyway.
	#[must_use]
	pub fn unless<T: PartialEq + Into<Node>>(self, key: &str, value: T, default: &T) -> Self {
		if value == *default { self } else { self.set(key, value) }
	}

	/// Leaves the field out when it has no entries.
	#[must_use]
	pub fn filled(self, key: &str, value: impl Into<Node>) -> Self {
		match value.into() {
			Node::List(items) if items.is_empty() => self,
			Node::Fields(fields) if fields.is_empty() => self,
			value => self.set(key, value),
		}
	}

	#[must_use]
	pub const fn is_empty(&self) -> bool {
		self.0.is_empty()
	}

	/// In the order of their keys, so that the same entries always give the same file.
	#[must_use]
	pub fn sorted(mut self) -> Self {
		self.0.sort_by(|(one, _), (other, _)| one.cmp(other));
		self
	}

	/// The whole file, with an empty line between its sections.
	#[must_use]
	pub fn into_document(self) -> String {
		let sections = self.0.into_iter().map(|field| {
			let mut section = String::new();
			write_fields(&mut section, &Self(vec![field]), 0);
			section
		});
		sections.collect::<Vec<_>>().join("\n")
	}
}

impl Node {
	/// The same value without fields that are `null` or an empty mapping.
	#[must_use]
	pub fn compact(self) -> Self {
		match self {
			Self::List(items) => Self::List(items.into_iter().map(Self::compact).collect()),
			Self::Fields(Fields(fields)) => {
				let is_set = |value: &Self| *value != Self::Plain("null".to_owned()) && *value != Self::Fields(Fields::default());
				let fields = fields.into_iter().map(|(key, value)| (key, value.compact()));
				Self::Fields(Fields(fields.filter(|(_, value)| is_set(value)).collect()))
			}
			value => value,
		}
	}
}

impl From<bool> for Node {
	fn from(value: bool) -> Self {
		Self::Plain(value.to_string())
	}
}

macro_rules! numbers {
	($($number:ty),*) => {
		$(impl From<$number> for Node {
			fn from(value: $number) -> Self {
				Self::Plain(value.to_string())
			}
		})*
	};
}

numbers!(i32, i64, u8, u32, u64, Decimal);

impl From<&str> for Node {
	fn from(text: &str) -> Self {
		Self::Text(text.to_owned())
	}
}

impl From<String> for Node {
	fn from(text: String) -> Self {
		Self::Text(text)
	}
}

impl From<Fields> for Node {
	fn from(fields: Fields) -> Self {
		Self::Fields(fields)
	}
}

impl<T: Into<Self>> From<Vec<T>> for Node {
	fn from(items: Vec<T>) -> Self {
		Self::List(items.into_iter().map(Into::into).collect())
	}
}

impl From<f64> for Node {
	fn from(value: f64) -> Self {
		Self::Plain(value.to_string())
	}
}

impl From<Value> for Node {
	fn from(value: Value) -> Self {
		match value {
			Value::String(text) => Self::Text(text),
			Value::Array(items) => items.into(),
			Value::Object(entries) => Self::Fields(Fields(entries.into_iter().map(|(key, value)| (key, value.into())).collect())),
			Value::Number(number) if number.is_f64() => number.as_f64().unwrap_or_default().into(),
			value => Self::Plain(value.to_string()),
		}
	}
}

fn write_fields(out: &mut String, fields: &Fields, indent: usize) {
	for (key, value) in &fields.0 {
		let _ = write!(out, "{:indent$}{}:", "", scalar(key));
		write_value(out, value, indent + 2);
	}
}

/// Writes what follows a key, where deeper lines start at `indent`.
fn write_value(out: &mut String, value: &Node, indent: usize) {
	match value {
		Node::Text(text) if is_block(text) => {
			out.push_str(if text.ends_with('\n') { " |\n" } else { " |-\n" });
			for line in text.lines() {
				let indent = if line.is_empty() { 0 } else { indent };
				let _ = writeln!(out, "{:indent$}{line}", "");
			}
		}
		Node::List(items) if !items.is_empty() => match one_line(items) {
			Some(line) => {
				let _ = writeln!(out, " {line}");
			}
			None => {
				out.push('\n');
				write_items(out, items, indent);
			}
		},
		Node::Fields(fields) if !fields.is_empty() => {
			out.push('\n');
			write_fields(out, fields, indent);
		}
		value => {
			let _ = writeln!(out, " {}", inline(value));
		}
	}
}

fn write_items(out: &mut String, items: &[Node], indent: usize) {
	for item in items {
		let _ = write!(out, "{:indent$}-", "");
		match item {
			Node::Fields(fields) if !fields.is_empty() => {
				let mut lines = String::new();
				write_fields(&mut lines, fields, indent + 2);
				out.push(' ');
				out.push_str(lines.trim_start_matches(' '));
			}
			item => write_value(out, item, indent + 2),
		}
	}
}

/// A short list without lists, mappings and long texts in it.
fn one_line(items: &[Node]) -> Option<String> {
	let is_short = |item: &Node| match item {
		Node::Plain(_) => true,
		Node::Text(text) => !is_block(text),
		_ => false,
	};
	if !items.iter().all(is_short) {
		return None;
	}
	let line = format!("[{}]", items.iter().map(inline).collect::<Vec<_>>().join(", "));
	(line.chars().count() <= MAX_LINE).then_some(line)
}

fn inline(value: &Node) -> String {
	match value {
		Node::Plain(text) => text.clone(),
		Node::Text(text) => scalar(text),
		Node::Variable(name) => format!("{{ env: {name} }}"),
		Node::List(_) => "[]".to_owned(),
		Node::Fields(_) => "{}".to_owned(),
	}
}

/// Whether the text has several lines that can be written as they are.
fn is_block(text: &str) -> bool {
	let starts_plainly = !text.starts_with([' ', '\n']);
	let is_printable = text.chars().all(|c| c == '\n' || !(c.is_control() || matches!(c, '\u{2028}' | '\u{2029}' | '\u{feff}')));
	text.trim_end_matches('\n').contains('\n') && !text.ends_with("\n\n") && starts_plainly && is_printable
}

/// A text on one line, in quotes unless it can only be read as this text.
fn scalar(text: &str) -> String {
	let is_plain = text.starts_with(|c: char| c.is_ascii_alphabetic() || c == '/')
		&& text.chars().all(|c| c.is_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.' | '/' | ':' | '@' | '+' | '*' | '(' | ')' | '!' | '?'))
		&& !text.contains(": ")
		&& !text.ends_with([' ', ':'])
		&& !AMBIGUOUS.contains(&text.to_ascii_lowercase().as_str())
		&& plain_scalar(text) == Value::String(text.to_owned());
	if is_plain { text.to_owned() } else { Value::String(text.to_owned()).to_string() }
}
