use super::entries::{ConfigFileEntries, EntityKind};
use crate::types::notices::StoredNotice;
use crate::types::oauth::OAuthProvider;
use crate::types::providers::Provider;
use crate::types::rag::{RagConnection, StoredKnowledgeBase};
use crate::types::tools::StoredTool;
use crate::types::{AdminGatewayModelResponse, Budget, GuardRule, McpServer, RoleResponse, StoredPreset, Team};
use sqlx::PgConnection;
use std::collections::{BTreeMap, HashSet};
use uuid::Uuid;

/// Something the file can manage.
pub trait Stored {
	fn id(&self) -> Uuid;
	/// What an entry that is new in the file takes it over by.
	fn known_as(&self) -> &str;
}

impl Stored for Provider {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for OAuthProvider {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.slug
	}
}

impl Stored for RoleResponse {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for Team {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for Budget {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for AdminGatewayModelResponse {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for StoredTool {
	fn id(&self) -> Uuid {
		self.tool.id
	}

	fn known_as(&self) -> &str {
		&self.tool.name
	}
}

impl Stored for McpServer {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for StoredPreset {
	fn id(&self) -> Uuid {
		self.preset.id
	}

	fn known_as(&self) -> &str {
		&self.preset.slug
	}
}

impl Stored for GuardRule {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for RagConnection {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for StoredKnowledgeBase {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.name
	}
}

impl Stored for StoredNotice {
	fn id(&self) -> Uuid {
		self.id
	}

	fn known_as(&self) -> &str {
		&self.title
	}
}

/// Finds what the entries of a section mean among what is stored: what an entry managed before, or else what has its
/// name.
pub struct Matcher<'a, T> {
	stored: &'a [T],
	managed: BTreeMap<String, Uuid>,
	taken: HashSet<Uuid>,
}

impl<'a, T: Stored> Matcher<'a, T> {
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn new<V>(connection: &mut PgConnection, kind: EntityKind, stored: &'a [T], entries: &BTreeMap<String, V>) -> Result<Self, sqlx::Error>
	where
		T: Sync,
		V: Sync,
	{
		let managed = ConfigFileEntries::entities(connection, kind).await?;
		let taken = managed.iter().filter(|(key, _)| entries.contains_key(*key)).map(|(_, id)| *id).collect();
		Ok(Self { stored, managed, taken })
	}

	/// What the entry means, and whether the settings pages managed it until now.
	pub fn find(&mut self, key: &str, name: &str) -> Option<(&'a T, bool)> {
		let known = self.managed.get(key).and_then(|id| self.stored.iter().find(|item| item.id() == *id));
		let found = known.or_else(|| self.stored.iter().find(|item| !self.taken.contains(&item.id()) && same_name(item.known_as(), name)))?;
		self.taken.insert(found.id());
		Some((found, !self.managed.values().any(|id| *id == found.id())))
	}

	/// What the file managed until now and no longer has.
	pub fn removed(&self) -> impl Iterator<Item = &'a T> {
		self.untouched().filter(|item| self.managed.values().any(|id| *id == item.id()))
	}

	/// What no entry of the file means.
	pub fn untouched(&self) -> impl Iterator<Item = &'a T> {
		self.stored.iter().filter(|item| !self.taken.contains(&item.id()))
	}
}

pub fn same_name(one: &str, other: &str) -> bool {
	one.trim().to_lowercase() == other.trim().to_lowercase()
}
