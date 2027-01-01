use super::problem::Finding;
use crate::utils::extract::MAX_UPLOAD_BYTES;
use crate::utils::images::detect_image_mime;
use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};
use serde::Deserialize;
use std::borrow::Cow;
use std::fmt;
use std::io::Read;

const MAX_SECRET_FILE_BYTES: u64 = 64 * 1024;

/// Text written in the file, or the place to read it from.
#[derive(Clone, Deserialize)]
#[serde(untagged)]
pub enum ConfigText {
	Plain(String),
	Env(EnvReference),
	File(FileReference),
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EnvReference {
	pub env: String,
}

#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FileReference {
	pub file: String,
}

impl fmt::Debug for ConfigText {
	fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
		match self {
			Self::Plain(_) => f.write_str("Plain(***)"),
			Self::Env(reference) => write!(f, "Env({})", reference.env),
			Self::File(reference) => write!(f, "File({})", reference.file),
		}
	}
}

impl JsonSchema for ConfigText {
	fn schema_name() -> Cow<'static, str> {
		"ConfigText".into()
	}

	fn json_schema(_: &mut SchemaGenerator) -> Schema {
		let reference = |key: &str, description: &str| {
			json_schema!({
				"type": "object",
				"properties": {key: {"type": "string", "minLength": 1, "description": description}},
				"required": [key],
				"additionalProperties": false
			})
		};
		json_schema!({
			"description": "Text, or a reference to an environment variable or a file that holds it.",
			"anyOf": [
				{"type": "string"},
				reference("env", "The environment variable to read."),
				reference("file", "The file to read, such as a Docker secret. A line break at its end is ignored.")
			]
		})
	}
}

/// Reads environment variables and files a configuration refers to.
pub struct References<'a> {
	variable: &'a dyn Fn(&str) -> Option<String>,
	reading: Reading,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Reading {
	/// What is missing makes the file unusable.
	Required,
	/// What is missing may exist elsewhere.
	Optional,
	/// Only whether variables are set.
	NamesOnly,
}

impl<'a> References<'a> {
	/// For a check away from the server that will use the file: something missing here may exist there.
	#[must_use]
	pub fn optional(variable: &'a dyn Fn(&str) -> Option<String>) -> Self {
		Self {
			variable,
			reading: Reading::Optional,
		}
	}

	/// For the server that uses the file: what is missing makes the file unusable.
	#[must_use]
	pub fn required(variable: &'a dyn Fn(&str) -> Option<String>) -> Self {
		Self {
			variable,
			reading: Reading::Required,
		}
	}

	/// For a file that someone sent to the server: no value and no file is looked at, since the answer could reveal what
	/// is in it.
	#[must_use]
	pub fn names_only(variable: &'a dyn Fn(&str) -> Option<String>) -> Self {
		Self {
			variable,
			reading: Reading::NamesOnly,
		}
	}

	/// Whether the environment turns something on.
	#[must_use]
	pub fn is_on(&self, variable: &str) -> bool {
		(self.variable)(variable).is_some_and(|value| value == "true")
	}

	/// The image in `file`; `None` when files are not looked at.
	///
	/// # Errors
	///
	/// Returns what is wrong when the file is missing or not an image browsers show.
	pub fn icon(&self, file: &str) -> Result<Option<IconImage>, Finding> {
		if self.reading == Reading::NamesOnly {
			return Ok(None);
		}
		let data = read_bytes(file, MAX_UPLOAD_BYTES as u64).ok_or_else(|| self.not_readable(file))?;
		let mime_type = detect_image_mime(&data)
			.ok_or_else(|| Finding::error("invalid_value", format!("The file `{file}` is not an image."), "Use a PNG, JPEG, GIF or WebP file."))?;
		Ok(Some(IconImage { data, mime_type }))
	}

	/// The text itself, read from where it refers to. A variable or file without content counts as missing.
	/// `None` when there is a value that is not looked at.
	///
	/// # Errors
	///
	/// Returns what is missing.
	pub fn resolve(&self, text: &ConfigText) -> Result<Option<String>, Finding> {
		let is_shown = self.reading != Reading::NamesOnly;
		let value = match text {
			ConfigText::Plain(text) => return Ok(Some(text.clone())),
			ConfigText::File(_) if !is_shown => return Ok(None),
			ConfigText::Env(EnvReference { env }) => (self.variable)(env).filter(|value| !value.is_empty()).ok_or_else(|| {
				self.missing(
					"env_not_set",
					format!("The environment variable `{env}` is not set."),
					format!("Add `{env}` to the environment of the server, for example in `.env`."),
				)
			}),
			ConfigText::File(FileReference { file }) => read_text(file).ok_or_else(|| self.not_readable(file)),
		};
		value.map(|value| is_shown.then_some(value))
	}

	fn not_readable(&self, file: &str) -> Finding {
		self.missing(
			"file_not_readable",
			format!("The file `{file}` is missing, empty, too large or not readable."),
			"Check the path and that the file is mounted into the container and readable by the server.".to_owned(),
		)
	}

	fn missing(&self, code: &'static str, message: String, fix: String) -> Finding {
		if self.reading == Reading::Required {
			Finding::error(code, message, fix)
		} else {
			Finding::warning(code, message, fix)
		}
	}
}

/// An image and the type its bytes show.
pub struct IconImage {
	pub data: Vec<u8>,
	pub mime_type: &'static str,
}

fn read_text(path: &str) -> Option<String> {
	let content = String::from_utf8(read_bytes(path, MAX_SECRET_FILE_BYTES)?).ok()?;
	let trimmed = content.trim_end_matches(['\r', '\n']);
	(!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// The content of a file that is not empty and has at most `limit` bytes.
fn read_bytes(path: &str, limit: u64) -> Option<Vec<u8>> {
	let metadata = std::fs::metadata(path).ok()?;
	if !metadata.is_file() || metadata.len() > limit {
		return None;
	}
	let mut content = Vec::new();
	std::fs::File::open(path).ok()?.take(limit).read_to_end(&mut content).ok()?;
	(!content.is_empty()).then_some(content)
}
