use axum::body::{Body, Bytes};
use axum::extract::{FromRequest, Multipart, Request, multipart::MultipartRejection};
use axum::http::{Extensions, HeaderValue, StatusCode, header::CONTENT_TYPE};
use omniference::types::ImageInput;
use serde_json::{Map, Value};
use uuid::Uuid;

// Internal Types

#[derive(Clone)]
struct FormPart {
	name: String,
	file_name: Option<String>,
	content_type: Option<String>,
	bytes: Bytes,
}

impl FormPart {
	/// The image type the client declared, else the one its bytes show; some clients name neither type nor file.
	fn image_type(&self) -> Option<&str> {
		let declared = self.content_type.as_deref().filter(|media_type| media_type.starts_with("image/"));
		declared.or_else(|| infer::get(&self.bytes).map(|kind| kind.mime_type()).filter(|media_type| media_type.starts_with("image/")))
	}
}

/// A multipart gateway request read into memory, so its `model` can be resolved and rewritten
/// before Omniference's skin parses the form.
#[derive(Clone)]
pub struct GatewayForm {
	parts: Vec<FormPart>,
	extensions: Extensions,
}

/// A form that could not be read, with the status and message to answer it with.
#[derive(Debug, thiserror::Error)]
#[error("{message}")]
pub struct GatewayFormError {
	pub status: StatusCode,
	pub message: String,
}

impl GatewayForm {
	/// Reads every part of a multipart request within the route's body limit.
	///
	/// # Errors
	/// Returns the multipart rejection or read failure.
	pub async fn read(request: Request) -> Result<Self, GatewayFormError> {
		let extensions = request.extensions().clone();
		let mut multipart = Multipart::from_request(request, &()).await.map_err(|rejection| GatewayFormError {
			status: rejection.status(),
			message: rejection.body_text(),
		})?;
		let mut parts = Vec::new();
		loop {
			let field = multipart.next_field().await.map_err(|error| GatewayFormError {
				status: error.status(),
				message: error.body_text(),
			})?;
			let Some(field) = field else { break };
			let name = field.name().unwrap_or_default().to_owned();
			let file_name = field.file_name().map(str::to_owned);
			let content_type = field.content_type().map(str::to_owned);
			let bytes = field.bytes().await.map_err(|error| GatewayFormError {
				status: error.status(),
				message: error.body_text(),
			})?;
			parts.push(FormPart {
				name,
				file_name,
				content_type,
				bytes,
			});
		}
		Ok(Self { parts, extensions })
	}

	#[must_use]
	/// The first value of a text field.
	pub fn text(&self, name: &str) -> Option<String> {
		self.parts.iter().find(|part| part.name == name).map(|part| String::from_utf8_lossy(&part.bytes).into_owned())
	}

	/// Replaces every value of a text field with one value.
	#[cfg(test)]
	pub fn set_text(&mut self, name: &str, value: &str) {
		self.parts.retain(|part| part.name != name);
		self.parts.push(FormPart {
			name: name.to_owned(),
			file_name: None,
			content_type: None,
			bytes: Bytes::copy_from_slice(value.as_bytes()),
		});
	}

	#[must_use]
	/// Every part not named in `files`, as text, with a repeated name as an array.
	pub fn fields(&self, files: &[&str]) -> Map<String, Value> {
		text_fields(self.parts.iter().filter(|part| !files.contains(&part.name.as_str())))
	}

	/// The text fields of a video form and its `input_reference` when that is an upload; `None` when the form holds any
	/// other file, or one that is no image.
	#[must_use]
	pub fn video_inputs(&self) -> Option<(Map<String, Value>, Option<ImageInput>)> {
		let (files, texts): (Vec<_>, Vec<_>) = self.parts.iter().partition(|part| part.file_name.is_some() || (part.name == "input_reference" && part.image_type().is_some()));
		let image = match files.as_slice() {
			[] => None,
			[file] if file.name == "input_reference" => Some(ImageInput {
				bytes: file.bytes.to_vec(),
				media_type: file.image_type()?.to_owned(),
			}),
			_ => return None,
		};
		Some((text_fields(texts.into_iter()), image))
	}

	pub(crate) fn image_inputs(&self) -> (Vec<ImageInput>, Option<ImageInput>) {
		let mut images = Vec::new();
		let mut mask = None;
		for part in &self.parts {
			let input = || ImageInput {
				bytes: part.bytes.to_vec(),
				media_type: part.content_type.as_deref().unwrap_or("image/png").to_owned(),
			};
			match part.name.as_str() {
				"image" | "image[]" => images.push(input()),
				"mask" => mask = Some(input()),
				_ => {}
			}
		}
		(images, mask)
	}

	#[must_use]
	/// How many parts are named in `files` and their total size in bytes.
	pub fn files(&self, files: &[&str]) -> (u64, u64) {
		self.parts
			.iter()
			.filter(|part| files.contains(&part.name.as_str()))
			.fold((0, 0), |(count, bytes), part| (count + 1, bytes + part.bytes.len() as u64))
	}

	/// Encodes the form (again, for each fallback attempt) as the multipart request the skin reads, under the original request's
	/// extensions so the route's body limit still applies.
	///
	/// # Errors
	/// Returns the rejection the multipart extractor reports.
	#[cfg(test)]
	pub async fn multipart(&self) -> Result<Multipart, MultipartRejection> {
		self.encode_multipart(&[]).await
	}

	/// Like [`Self::multipart`], replacing the named text fields without cloning the uploaded file parts.
	///
	/// # Errors
	/// Returns the rejection the multipart extractor reports.
	pub async fn multipart_with(&self, fields: &[(&str, &str)]) -> Result<Multipart, MultipartRejection> {
		self.encode_multipart(fields).await
	}

	async fn encode_multipart(&self, overrides: &[(&str, &str)]) -> Result<Multipart, MultipartRejection> {
		let boundary = format!("oxide-{}", Uuid::new_v4().simple());
		let extra = overrides.iter().map(|(_, value)| value.len() + 128).sum::<usize>();
		let size = self.parts.iter().map(|part| part.bytes.len() + 256).sum::<usize>() + extra + 64;
		let mut body = Vec::with_capacity(size);
		for part in &self.parts {
			if overrides.iter().any(|(name, _)| part.name == *name) {
				continue;
			}
			body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{}\"", quoted(&part.name)).as_bytes());
			if let Some(file_name) = &part.file_name {
				body.extend_from_slice(format!("; filename=\"{}\"", quoted(file_name)).as_bytes());
			}
			body.extend_from_slice(b"\r\n");
			if let Some(content_type) = &part.content_type {
				body.extend_from_slice(format!("Content-Type: {}\r\n", content_type.replace(['\r', '\n'], " ")).as_bytes());
			}
			body.extend_from_slice(b"\r\n");
			body.extend_from_slice(&part.bytes);
			body.extend_from_slice(b"\r\n");
		}
		for (name, value) in overrides {
			body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
		}
		body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
		let mut request = Request::new(Body::from(body));
		*request.extensions_mut() = self.extensions.clone();
		if let Ok(value) = HeaderValue::from_str(&format!("multipart/form-data; boundary={boundary}")) {
			request.headers_mut().insert(CONTENT_TYPE, value);
		}
		Multipart::from_request(request, &()).await
	}
}

fn text_fields<'a>(parts: impl Iterator<Item = &'a FormPart>) -> Map<String, Value> {
	let mut fields = Map::new();
	for part in parts {
		let text = Value::String(String::from_utf8_lossy(&part.bytes).into_owned());
		match fields.get_mut(&part.name) {
			Some(Value::Array(items)) => items.push(text),
			Some(existing) => *existing = Value::Array(vec![existing.take(), text]),
			None => {
				fields.insert(part.name.clone(), text);
			}
		}
	}
	fields
}

fn quoted(value: &str) -> String {
	value.replace('"', "%22").replace(['\r', '\n'], " ")
}
