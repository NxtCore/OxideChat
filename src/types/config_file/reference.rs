use super::problem::Finding;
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
	required: bool,
}

impl<'a> References<'a> {
	/// For a check away from the server that will use the file: something missing here may exist there.
	#[must_use]
	pub fn optional(variable: &'a dyn Fn(&str) -> Option<String>) -> Self {
		Self { variable, required: false }
	}

	/// The text itself, read from where it refers to. A variable or file without content counts as missing.
	///
	/// # Errors
	///
	/// Returns what is missing.
	pub fn resolve(&self, text: &ConfigText) -> Result<String, Finding> {
		match text {
			ConfigText::Plain(text) => Ok(text.clone()),
			ConfigText::Env(EnvReference { env }) => (self.variable)(env).filter(|value| !value.is_empty()).ok_or_else(|| {
				self.missing(
					"env_not_set",
					format!("The environment variable `{env}` is not set."),
					format!("Add `{env}` to the environment of the server, for example in `.env`."),
				)
			}),
			ConfigText::File(FileReference { file }) => read_file(file).ok_or_else(|| {
				self.missing(
					"file_not_readable",
					format!("The file `{file}` is missing, empty, too large or not text."),
					"Check the path and that the file is mounted into the container and readable by the server.".to_owned(),
				)
			}),
		}
	}

	fn missing(&self, code: &'static str, message: String, fix: String) -> Finding {
		if self.required {
			Finding::error(code, message, fix)
		} else {
			Finding::warning(code, message, fix)
		}
	}
}

fn read_file(path: &str) -> Option<String> {
	let metadata = std::fs::metadata(path).ok()?;
	if !metadata.is_file() || metadata.len() > MAX_SECRET_FILE_BYTES {
		return None;
	}
	let mut content = String::new();
	std::fs::File::open(path).ok()?.take(MAX_SECRET_FILE_BYTES).read_to_string(&mut content).ok()?;
	let trimmed = content.trim_end_matches(['\r', '\n']);
	(!trimmed.is_empty()).then(|| trimmed.to_owned())
}
