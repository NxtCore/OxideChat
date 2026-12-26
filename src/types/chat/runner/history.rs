use super::subagents::agent_result_message;
use crate::types::{ChatAttachment, Message, MessagePart, ToolExecutionResponse};
use serde::Deserialize;
use omniference::types::{ContentPart, Message as OmniMessage, Role};
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const MAX_HYDRATED_IMAGES: usize = 4;

/// Whose history is being built, which of its images the model gets to see, and the text of its attached files.
struct ImageAccess<'a> {
	vision: bool,
	hydrated_image_ids: &'a HashSet<String>,
	images: HashMap<Uuid, (String, String)>,
	image_uses: HashMap<Uuid, usize>,
	captions: &'a HashMap<Uuid, String>,
	attachments: &'a HashMap<Uuid, ChatAttachment>,
	prefetched_attachments: Option<&'a HashMap<Uuid, ChatAttachment>>,
	encoded_pdfs: HashMap<Uuid, String>,
	pdf_uses: HashMap<Uuid, usize>,
}

/// Moves a file's content out of `map` when `uses` says this is its last occurrence in the history, else copies it.
fn take_on_last_use<T: Clone>(map: &mut HashMap<Uuid, T>, uses: &mut HashMap<Uuid, usize>, id: Uuid) -> Option<T> {
	let remaining = uses.entry(id).or_insert(1);
	*remaining = remaining.saturating_sub(1);
	if *remaining == 0 {
		map.remove(&id)
	} else {
		map.get(&id).cloned()
	}
}

/// Hydrate a stored image into content parts. `generated` distinguishes an assistant-
/// generated image (gets an editable `image_id` handle) from a user-uploaded one.
/// Images of other users are never loaded.
fn hydrate_image(access: &mut ImageAccess<'_>, image_id: &str, generated: bool) -> Vec<ContentPart> {
	let Ok(uuid) = Uuid::parse_str(image_id) else {
		return Vec::new();
	};
	let vision = access.vision && access.hydrated_image_ids.contains(image_id);
	let mut parts = Vec::new();
	if vision {
		if let Some((data_uri, mime)) = take_on_last_use(&mut access.images, &mut access.image_uses, uuid) {
			parts.push(ContentPart::ImageUrl {
				url: data_uri,
				mime: Some(mime),
			});
		}
		if generated {
			parts.push(ContentPart::Text(format!(
				"[The image above was generated earlier (image_id: {image_id}) and is already displayed to the user. To modify it, call imagegen_edit with image_id \"{image_id}\".]"
			)));
		}
	} else if generated {
		let caption = access.captions.get(&uuid);
		let text = match caption {
			Some(c) if !c.trim().is_empty() => format!(
				"[An image was generated earlier (image_id: {image_id}) from the prompt: \"{}\". It is already displayed to the user. To modify it, call imagegen_edit with image_id \"{image_id}\".]",
				c.trim()
			),
			_ => format!(
				"[An image was generated earlier (image_id: {image_id}) and is already displayed to the user. To modify it, call imagegen_edit with image_id \"{image_id}\".]"
			),
		};
		parts.push(ContentPart::Text(text));
	} else {
		parts.push(ContentPart::Text(format!("[User-provided image {image_id} is not visible to this model.]")));
	}
	parts
}

/// Build the `tool` role message for a given tool call, pulling its result from the
/// stored executions (or a placeholder if it was never recorded). Its name is the whole call id, which Omniference reads as
/// the call id Anthropic pairs results by.
fn tool_message(execs: Option<&Vec<ToolExecutionResponse>>, call_id: &str) -> OmniMessage {
	let exec = execs.and_then(|list| list.iter().find(|e| e.tool_call_id == call_id));
	let content = match exec {
		Some(e) if e.error.is_some() => format!("Error: {}", e.error.as_deref().unwrap_or_default()),
		Some(e) => match &e.output {
			Some(output) => serde_json::to_string(output).unwrap_or_else(|_| output.to_string()),
			None => "{}".to_string(),
		},
		None => "{\"error\":\"tool result was not recorded\"}".to_string(),
	};
	OmniMessage {
		role: Role::Tool,
		parts: vec![ContentPart::Text(content)],
		name: Some(call_id.to_string()),
		is_error: None,
	}
}

fn recent_image_ids(messages: &[Message]) -> HashSet<String> {
	let mut hydrated_image_ids = HashSet::with_capacity(MAX_HYDRATED_IMAGES);
	for message in messages.iter().rev() {
		let Some(parts) = message
			.content_parts
			.as_ref()
			.and_then(|value| serde_json::from_value::<Vec<MessagePart>>(value.clone()).ok())
		else {
			continue;
		};
		for part in parts.into_iter().rev() {
			if let MessagePart::Image { image_id } = part {
				hydrated_image_ids.insert(image_id);
				if hydrated_image_ids.len() == MAX_HYDRATED_IMAGES {
					break;
				}
			}
		}
		if hydrated_image_ids.len() == MAX_HYDRATED_IMAGES {
			break;
		}
	}
	hydrated_image_ids
}

fn attachment_ids(messages: &[Message]) -> Vec<Uuid> {
	messages
		.iter()
		.filter(|message| message.role == "user")
		.filter_map(|message| message.content_parts.as_ref())
		.filter_map(|value| Vec::<MessagePart>::deserialize(value).ok())
		.flatten()
		.filter_map(|part| match part {
			MessagePart::File { attachment_id, .. } => Some(attachment_id),
			_ => None,
		})
		.collect()
}

fn collect_image_ids(messages: &[Message], vision: bool, hydrated_image_ids: &HashSet<String>) -> (Vec<Uuid>, Vec<Uuid>, HashMap<Uuid, usize>) {
	let mut vision_set = HashSet::new();
	let mut vision_uses = HashMap::new();
	let mut caption_set = HashSet::new();
	for message in messages {
		let is_assistant = message.role == "assistant";
		let is_user = message.role == "user";
		if !is_assistant && !is_user {
			continue;
		}
		let Some(parts) = message
			.content_parts
			.as_ref()
			.and_then(|value| Vec::<MessagePart>::deserialize(value).ok())
		else {
			continue;
		};
		for part in parts {
			if let MessagePart::Image { image_id } = part
				&& let Ok(uuid) = Uuid::parse_str(&image_id)
			{
				if vision && hydrated_image_ids.contains(&image_id) {
					vision_set.insert(uuid);
					*vision_uses.entry(uuid).or_insert(0) += 1;
				} else if is_assistant {
					caption_set.insert(uuid);
				}
			}
		}
	}
	(vision_set.into_iter().collect(), caption_set.into_iter().collect(), vision_uses)
}

async fn encode_pdfs_blocking(originals: HashMap<Uuid, Vec<u8>>) -> Result<HashMap<Uuid, String>, sqlx::Error> {
	if originals.is_empty() {
		return Ok(HashMap::new());
	}
	tokio::task::spawn_blocking(move || {
		originals
			.into_iter()
			.map(|(id, bytes)| (id, ChatAttachment::encode_pdf_data_uri(&bytes)))
			.collect()
	})
	.await
	.map_err(|error| {
		tracing::error!(%error, "blocking PDF base64 encoding task failed");
		sqlx::Error::Io(std::io::Error::other(error))
	})
}

async fn encode_images_blocking(raw_images: HashMap<Uuid, (Vec<u8>, String)>) -> HashMap<Uuid, (String, String)> {
	if raw_images.is_empty() {
		return HashMap::new();
	}
	match tokio::task::spawn_blocking(move || {
		use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
		raw_images
			.into_iter()
			.map(|(id, (data, mime))| {
				let data_uri = format!("data:{mime};base64,{}", BASE64.encode(&data));
				(id, (data_uri, mime))
			})
			.collect()
	})
	.await
	{
		Ok(encoded) => encoded,
		Err(error) => {
			tracing::warn!(%error, "blocking image base64 encoding task failed");
			HashMap::new()
		}
	}
}

fn user_parts(access: &mut ImageAccess<'_>, stored_parts: Vec<MessagePart>, content: String) -> Vec<ContentPart> {
	let mut parts = Vec::new();
	for part in stored_parts {
		match part {
			MessagePart::Text { text } => parts.push(ContentPart::Text(text)),
			MessagePart::Image { image_id } => parts.extend(hydrate_image(access, &image_id, false)),
			MessagePart::File { attachment_id, filename } => {
				let encoded = take_on_last_use(&mut access.encoded_pdfs, &mut access.pdf_uses, attachment_id);
				let attachment = access.attachments.get(&attachment_id).or_else(|| access.prefetched_attachments.and_then(|cached| cached.get(&attachment_id)));
				parts.push(match (attachment, encoded) {
					(Some(attachment), Some(encoded)) => attachment.file_part_from_data_uri(encoded),
					(Some(attachment), None) => ContentPart::Text(attachment.prompt_text()),
					(None, _) => ContentPart::Text(format!("[The attached file \"{}\" is no longer available.]", filename.replace('"', "'"))),
				});
			}
			_ => {}
		}
	}
	if parts.is_empty() {
		parts.push(ContentPart::Text(content));
	}
	parts
}

fn assistant_messages(access: &mut ImageAccess<'_>, stored_parts: Vec<MessagePart>, execs: Option<&Vec<ToolExecutionResponse>>) -> Vec<OmniMessage> {
	let mut result = Vec::new();
	let mut unresolved_calls: Vec<String> = Vec::new();
	let mut buffer: Vec<ContentPart> = Vec::new();

	for part in stored_parts {
		match part {
			MessagePart::Text { text } => buffer.push(ContentPart::Text(text)),
			MessagePart::Reasoning { .. } | MessagePart::File { .. } => {}
			MessagePart::Image { image_id } => buffer.extend(hydrate_image(access, &image_id, true)),
			MessagePart::ToolCall { id, name, arguments } => {
				unresolved_calls.push(id.clone());
				buffer.push(ContentPart::ToolCall { id, name, arguments });
			}
			MessagePart::AgentResult { agent_id, agent, status, result: text } => {
				if !buffer.is_empty() {
					result.push(OmniMessage {
						role: Role::Assistant,
						parts: std::mem::take(&mut buffer),
						name: None,
						is_error: None,
					});
				}
				result.push(agent_result_message(&agent_id, &agent, &status, &text));
			}
			MessagePart::ToolResult { tool_call_id } => {
				if !buffer.is_empty() {
					result.push(OmniMessage {
						role: Role::Assistant,
						parts: std::mem::take(&mut buffer),
						name: None,
						is_error: None,
					});
				}
				unresolved_calls.retain(|c| c != &tool_call_id);
				result.push(tool_message(execs, &tool_call_id));
			}
		}
	}

	if !buffer.is_empty() {
		result.push(OmniMessage {
			role: Role::Assistant,
			parts: buffer,
			name: None,
			is_error: None,
		});
	}
	for call_id in unresolved_calls {
		result.push(tool_message(execs, &call_id));
	}
	result
}

/// The chat history as model messages, reusing already-loaded turn attachments when provided; with `native_pdf` kept
/// original PDFs replace their text.
///
/// # Errors
/// Returns a database error when attachments, images or captions cannot be loaded.
pub(crate) async fn get_omni_messages(
	db: &PgPool,
	user_id: Uuid,
	mut messages: Vec<Message>,
	(vision, native_pdf): (bool, bool),
	prefetched: Option<&HashMap<Uuid, ChatAttachment>>,
) -> Result<Vec<OmniMessage>, sqlx::Error> {
	messages.retain(|m| !m.guard_blocked);
	let hydrated_image_ids = if vision { recent_image_ids(&messages) } else { HashSet::new() };
	let ids = attachment_ids(&messages);
	let missing_ids: Vec<Uuid> = match prefetched {
		Some(cached) => ids.iter().copied().filter(|id| !cached.contains_key(id)).collect(),
		None => ids.clone(),
	};
	let assistant_ids: Vec<Uuid> = messages.iter().filter(|m| m.role == "assistant").map(|m| m.id).collect();
	let (vision_image_ids, caption_image_ids, image_uses) = collect_image_ids(&messages, vision, &hydrated_image_ids);
	let mut pdf_uses: HashMap<Uuid, usize> = HashMap::new();
	for id in &ids {
		*pdf_uses.entry(*id).or_insert(0) += 1;
	}

	let (fetched_attachments, originals, executions, raw_images, captions) = tokio::join!(
		ChatAttachment::find_for_user(db, &user_id, &missing_ids),
		async {
			if native_pdf {
				ChatAttachment::originals(db, &user_id, &ids).await
			} else {
				Ok(HashMap::new())
			}
		},
		Message::tool_executions_for_messages(db, &assistant_ids),
		crate::types::get_images_for_user(db, &vision_image_ids, user_id),
		crate::types::image_captions(db, &caption_image_ids, user_id),
	);

	let attachments = fetched_attachments?;
	let originals = originals?;
	let executions = executions.unwrap_or_default();
	let raw_images = raw_images.unwrap_or_default();
	let captions = captions.unwrap_or_default();

	let (encoded_pdfs, images) = tokio::join!(encode_pdfs_blocking(originals), encode_images_blocking(raw_images));

	let mut access = ImageAccess {
		vision,
		hydrated_image_ids: &hydrated_image_ids,
		images,
		image_uses,
		captions: &captions,
		attachments: &attachments,
		prefetched_attachments: prefetched,
		encoded_pdfs: encoded_pdfs?,
		pdf_uses,
	};

	let mut result = Vec::with_capacity(messages.len());
	for m in messages.into_iter().filter(|m| m.role == "user" || m.role == "assistant") {
		let message_id = m.id;
		let is_assistant = m.role == "assistant";

		let Some(stored_parts) = m.content_parts.and_then(|json| serde_json::from_value::<Vec<MessagePart>>(json).ok()) else {
			result.push(OmniMessage {
				role: if is_assistant { Role::Assistant } else { Role::User },
				parts: vec![ContentPart::Text(m.content)],
				name: None,
				is_error: None,
			});
			continue;
		};

		if is_assistant {
			result.extend(assistant_messages(&mut access, stored_parts, executions.get(&message_id)));
		} else {
			let parts = user_parts(&mut access, stored_parts, m.content);
			result.push(OmniMessage {
				role: Role::User,
				parts,
				name: None,
				is_error: None,
			});
		}
	}
	Ok(result)
}
