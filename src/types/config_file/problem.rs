use serde::Serialize;
use std::fmt;

/// One step on the way to a value: a key of a mapping or an index of a list.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Segment {
	Key(String),
	Index(usize),
}

impl From<&str> for Segment {
	fn from(key: &str) -> Self {
		Self::Key(key.to_owned())
	}
}

impl From<usize> for Segment {
	fn from(index: usize) -> Self {
		Self::Index(index)
	}
}

/// Where a value is in the file, written as `providers.openai.models[0].id`.
#[derive(Debug, Clone, Default, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct FieldPath(pub Vec<Segment>);

impl FieldPath {
	#[must_use]
	pub fn join(&self, segment: impl Into<Segment>) -> Self {
		let mut segments = Vec::with_capacity(self.0.len() + 1);
		segments.extend_from_slice(&self.0);
		segments.push(segment.into());
		Self(segments)
	}

	/// The path of the mapping or list the value is in; `None` for the whole file.
	#[must_use]
	pub fn parent(&self) -> Option<Self> {
		let (_, parent) = self.0.split_last()?;
		Some(Self(parent.to_vec()))
	}
}

impl fmt::Display for FieldPath {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		for (position, segment) in self.0.iter().enumerate() {
			match segment {
				Segment::Index(index) => write!(f, "[{index}]")?,
				Segment::Key(key) => {
					if position > 0 {
						f.write_str(".")?;
					}
					let plain = !key.is_empty() && key.chars().all(|c| c.is_alphanumeric() || matches!(c, '_' | '-'));
					if plain { f.write_str(key)? } else { write!(f, "{key:?}")? }
				}
			}
		}
		Ok(())
	}
}

/// A line and column of the file, both counted from 1.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Position {
	pub line: usize,
	pub column: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum Severity {
	/// The file cannot be used.
	Error,
	/// The file can be used, but something may not work as intended.
	Warning,
}

/// Something wrong with the file: where it is, what is wrong and how to fix it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
	pub severity: Severity,
	/// Names the kind of problem and never changes, unlike the texts.
	pub code: &'static str,
	pub path: FieldPath,
	pub position: Position,
	pub message: String,
	pub fix: String,
}

impl Problem {
	/// The problem as the command and the server log print it.
	#[must_use]
	pub fn describe(&self, file: &str) -> String {
		let severity = match self.severity {
			Severity::Error => "error",
			Severity::Warning => "warning",
		};
		let Position { line, column } = self.position;
		let path = if self.path.0.is_empty() { String::new() } else { format!("{}: ", self.path) };
		format!("{file}:{line}:{column}: {severity}[{}]: {path}{}\n  fix: {}", self.code, self.message, self.fix)
	}
}

/// What is wrong with a value, before the place is looked up.
#[derive(Debug, Clone)]
pub struct Finding {
	pub severity: Severity,
	pub code: &'static str,
	pub message: String,
	pub fix: String,
}

impl Finding {
	#[must_use]
	pub fn error(code: &'static str, message: impl Into<String>, fix: impl Into<String>) -> Self {
		Self {
			severity: Severity::Error,
			code,
			message: message.into(),
			fix: fix.into(),
		}
	}

	#[must_use]
	pub fn warning(code: &'static str, message: impl Into<String>, fix: impl Into<String>) -> Self {
		Self {
			severity: Severity::Warning,
			..Self::error(code, message, fix)
		}
	}

	#[must_use]
	pub fn at(self, path: FieldPath, position: Position) -> Problem {
		Problem {
			severity: self.severity,
			code: self.code,
			path,
			position,
			message: self.message,
			fix: self.fix,
		}
	}
}

/// The entry of `known` that `value` is most likely a misspelling of.
#[must_use]
pub fn closest<'a>(value: &str, known: impl IntoIterator<Item = &'a str>) -> Option<&'a str> {
	let value = value.to_lowercase();
	let allowed = (value.chars().count() / 3).max(1);
	known
		.into_iter()
		.map(|candidate| (strsim::damerau_levenshtein(&value, &candidate.to_lowercase()), candidate))
		.filter(|(distance, _)| *distance <= allowed)
		.min()
		.map(|(_, candidate)| candidate)
}
