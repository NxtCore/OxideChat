//! Objects a provider keeps for a gateway key: stored responses, conversations and video jobs. Every key shares the provider's own
//! API key, so the provider cannot tell them apart: this table knows which provider keeps an object and whose it is.
//! A video, or a response that runs in the background, is also a [`ProviderJob`] until it finished and its usage is recorded.

mod jobs;
mod middleware;
mod repository;
mod video;

pub use jobs::*;
pub use middleware::StoredResponsesMiddleware;
#[cfg(test)]
pub(crate) use video::{BilledVideo, billed_video};

use chrono::{DateTime, Utc};
use omniference::types::{Protocol, StoredCall};
use serde_json::Value;
use sqlx::types::Json;
use uuid::Uuid;

// Internal Types

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum ObjectKind {
	Response,
	Conversation,
	Video,
}

impl ObjectKind {
	/// The Omniference protocol its calls go through.
	#[must_use]
	pub fn protocol(self) -> Protocol {
		match self {
			Self::Response => Protocol::StoredResponses,
			Self::Conversation => Protocol::Conversations,
			Self::Video => Protocol::Videos,
		}
	}

	/// The kind of object a call is about.
	#[must_use]
	pub fn of(call: &StoredCall) -> Self {
		match call.protocol {
			Protocol::Conversations => Self::Conversation,
			Protocol::Videos => Self::Video,
			_ => Self::Response,
		}
	}
}

/// An object as stored, with the provider that keeps it.
#[derive(Clone, Debug, sqlx::FromRow)]
pub struct ProviderObject {
	pub kind: ObjectKind,
	pub object_id: String,
	pub provider_id: Uuid,
	pub provider_name: String,
	/// Set while the object is a job whose usage is not recorded yet.
	pub job: Option<Json<ProviderJob>>,
	pub created_at: DateTime<Utc>,
}

/// Who may use an object, from the view of one key.
#[derive(Debug, PartialEq, Eq)]
pub enum ObjectKeeper {
	/// Nobody recorded it.
	Unknown,
	/// The key may use it, at this provider; `None` when that was deleted.
	Own(Option<Uuid>),
	SomeoneElses,
}

/// The IDs of the response and the conversation a Responses request continues.
#[must_use]
pub fn continued_objects(previous_response_id: Option<&str>, conversation: Option<&Value>) -> Vec<(ObjectKind, String)> {
	let conversation = conversation.and_then(|conversation| conversation.as_str().or_else(|| conversation["id"].as_str()));
	let previous = previous_response_id.map(|id| (ObjectKind::Response, id.to_owned()));
	previous.into_iter().chain(conversation.map(|id| (ObjectKind::Conversation, id.to_owned()))).collect()
}
