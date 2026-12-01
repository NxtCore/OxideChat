//! Recognising a conversation that a stateless client sends again: every message as text, a hash per message and
//! hashes of runs of messages. Guard checks store their results under these hashes; gateway pinning (HEN-141) looks
//! up conversations by them. Never stores or returns the text itself.

use omniference::types::{ContentPart, Message, Role};
use sha2::{Digest, Sha256};
use std::borrow::Cow;

/// A SHA-256 over one message, or over a run of messages.
pub type MessageHash = [u8; 32];

/// The text of a message: its text parts, and its tool calls as `name(arguments)`.
#[must_use]
pub fn message_text(message: &Message) -> String {
	message
		.parts
		.iter()
		.filter_map(|part| match part {
			ContentPart::Text(text) => Some(Cow::Borrowed(text.as_str())),
			ContentPart::ToolCall { name, arguments, .. } => Some(Cow::Owned(format!("{name}({arguments})"))),
			_ => None,
		})
		.collect::<Vec<_>>()
		.join("\n")
}

/// Every message with text as `Role: text`, oldest first: system prompts, user and assistant messages, tool calls
/// and tool results.
#[must_use]
pub fn message_texts(messages: &[Message]) -> Vec<String> {
	messages
		.iter()
		.filter_map(|message| {
			let role = match message.role {
				Role::System | Role::Developer => "System",
				Role::User => "User",
				Role::Assistant => "Assistant",
				Role::Tool => "Tool",
			};
			let text = message_text(message);
			(!text.trim().is_empty()).then(|| format!("{role}: {text}"))
		})
		.collect()
}

/// The hash of `texts[index]` together with the `context` messages before it.
#[must_use]
pub fn message_hash(texts: &[String], index: usize, context: usize) -> MessageHash {
	let mut hasher = Sha256::new();
	for text in &texts[index.saturating_sub(context)..=index] {
		hasher.update(u64::try_from(text.len()).unwrap_or(u64::MAX).to_le_bytes());
		hasher.update(text.as_bytes());
	}
	hasher.finalize().into()
}

/// The hash of a run of messages so far with one more message; a run of one message has that message's hash.
#[must_use]
pub fn chain_hash(previous: Option<MessageHash>, next: &MessageHash) -> MessageHash {
	previous.map_or(*next, |previous| {
		let mut hasher = Sha256::new();
		hasher.update(previous);
		hasher.update(next);
		hasher.finalize().into()
	})
}

/// The hash of every run that starts at the first of `hashes`: the first message, the first two, and so on.
#[must_use]
pub fn prefix_hashes<'a>(hashes: impl IntoIterator<Item = &'a MessageHash>) -> Vec<MessageHash> {
	hashes
		.into_iter()
		.scan(None, |previous, hash| {
			let next = chain_hash(*previous, hash);
			*previous = Some(next);
			Some(next)
		})
		.collect()
}
