use crate::types::config_file::entries::{ConfigFileEntries, EntityKind};
use crate::types::config_file::presets::BUILTIN_TOOLS;
use crate::types::config_file::tools::HTTP_PREFIX;
use sqlx::PgConnection;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use uuid::Uuid;

const MAX_KEY_LEN: usize = 64;

/// What the entries of an exported file are called, in their own section and where others name them.
#[derive(Debug, Default)]
pub struct Names {
	keys: BTreeMap<(EntityKind, Uuid), String>,
	/// By their ID, as `<provider>/<model>`.
	models: HashMap<Uuid, String>,
	/// Tools as presets name them.
	tools: HashMap<Uuid, String>,
	/// Knowledge bases of teams, which are not part of the file.
	team_bases: HashMap<Uuid, String>,
}

impl Names {
	/// Names everything that can be in the file. What the file in use manages keeps its key.
	///
	/// # Errors
	/// Returns a database error when a query fails.
	pub async fn load(connection: &mut PgConnection) -> Result<Self, sqlx::Error> {
		let mut names = Self::default();
		let kinds = [
			(EntityKind::Provider, "SELECT id, name FROM providers WHERE owner_id IS NULL ORDER BY created_at, id"),
			(EntityKind::Role, "SELECT id, name FROM roles ORDER BY created_at, id"),
			(EntityKind::Team, "SELECT id, name FROM teams ORDER BY created_at, id"),
			(EntityKind::Budget, "SELECT id, name FROM budgets ORDER BY created_at, id"),
			(EntityKind::GatewayModel, "SELECT id, name FROM gateway_models ORDER BY created_at, id"),
			(EntityKind::McpServer, "SELECT id, name FROM mcp_servers WHERE owner_id IS NULL ORDER BY created_at, id"),
			(EntityKind::Guardrail, "SELECT id, name FROM guard_rules ORDER BY created_at, id"),
			(EntityKind::Notice, "SELECT id, title FROM notices WHERE source = 'manual' ORDER BY created_at, id"),
			(EntityKind::KnowledgeConnection, "SELECT id, name FROM rag_connections ORDER BY created_at, id"),
			(
				EntityKind::KnowledgeBase,
				"SELECT id, name FROM knowledge_bases WHERE scope = 'installation' AND deleted_at IS NULL ORDER BY created_at, id",
			),
		];
		for (kind, query) in kinds {
			let rows: Vec<(Uuid, String)> = sqlx::query_as(query).fetch_all(&mut *connection).await?;
			names.add(connection, kind, rows, &mut BTreeSet::new()).await?;
		}
		names.add_presets(connection).await?;
		names.add_http_tools(connection).await?;
		names.add_models(connection).await?;
		names.add_server_tools(connection).await?;
		names.add_team_bases(connection).await?;
		Ok(names)
	}

	/// The key of an entry; `None` for what cannot be in the file.
	#[must_use]
	pub fn key(&self, kind: EntityKind, id: &Uuid) -> Option<&str> {
		self.keys.get(&(kind, *id)).map(String::as_str)
	}

	#[must_use]
	pub fn model(&self, id: &Uuid) -> Option<&str> {
		self.models.get(id).map(String::as_str)
	}

	#[must_use]
	pub fn tool(&self, id: &Uuid) -> Option<&str> {
		self.tools.get(id).map(String::as_str)
	}

	#[must_use]
	pub fn knowledge_base(&self, id: &Uuid) -> Option<&str> {
		self.key(EntityKind::KnowledgeBase, id).or_else(|| self.team_bases.get(id).map(String::as_str))
	}

	/// A preset or arena, as notices name them.
	#[must_use]
	pub fn preset(&self, id: &Uuid) -> Option<&str> {
		self.key(EntityKind::Preset, id).or_else(|| self.key(EntityKind::Arena, id))
	}

	/// Makes others name an entry that is not in the file by `name`, as it has no key then.
	pub fn leave_out(&mut self, kind: EntityKind, id: &Uuid, name: &str) {
		let Some(key) = self.keys.insert((kind, *id), name.to_owned()) else {
			return;
		};
		if kind == EntityKind::Tool {
			self.tools.insert(*id, name.to_owned());
		}
		if kind == EntityKind::McpServer {
			let prefix = format!("{key}/");
			for tool in self.tools.values_mut() {
				if let Some(rest) = tool.strip_prefix(&prefix) {
					*tool = format!("{name}/{rest}");
				}
			}
		}
	}

	/// Gives each row its key in the file in use, or else one made from its name that no other entry has.
	async fn add(&mut self, connection: &mut PgConnection, kind: EntityKind, rows: Vec<(Uuid, String)>, taken: &mut BTreeSet<String>) -> Result<(), sqlx::Error> {
		let managed: HashMap<Uuid, String> = ConfigFileEntries::entities(connection, kind).await?.into_iter().map(|(key, id)| (id, key)).collect();
		taken.extend(managed.values().cloned());
		for (id, name) in rows {
			let key = managed.get(&id).cloned().unwrap_or_else(|| free_key(&name, kind, taken));
			self.keys.insert((kind, id), key);
		}
		Ok(())
	}

	/// Presets and arenas get different keys, since a notice may name both.
	async fn add_presets(&mut self, connection: &mut PgConnection) -> Result<(), sqlx::Error> {
		let rows: Vec<(Uuid, String, bool)> =
			sqlx::query_as("SELECT id, slug, mode = 'arena' FROM model_presets WHERE deleted_at IS NULL AND scope <> 'personal' ORDER BY created_at, id")
				.fetch_all(&mut *connection)
				.await?;
		let (arenas, presets): (Vec<_>, Vec<_>) = rows.into_iter().partition(|(_, _, is_arena)| *is_arena);
		let mut taken: BTreeSet<String> = ConfigFileEntries::keys(&mut *connection, EntityKind::Arena).await?.into_iter().collect();
		for (kind, rows) in [(EntityKind::Preset, presets), (EntityKind::Arena, arenas)] {
			let rows = rows.into_iter().map(|(id, slug, _)| (id, slug)).collect();
			self.add(connection, kind, rows, &mut taken).await?;
		}
		Ok(())
	}

	/// An HTTP tool may not have the key of a built-in one, which presets would then mean.
	async fn add_http_tools(&mut self, connection: &mut PgConnection) -> Result<(), sqlx::Error> {
		let rows: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM tools WHERE owner_id IS NULL AND source_kind = 'HTTP' ORDER BY created_at, id")
			.fetch_all(&mut *connection)
			.await?;
		let entries = ConfigFileEntries::entities(connection, EntityKind::Tool).await?;
		let managed: HashMap<Uuid, String> = entries.into_iter().filter_map(|(key, id)| Some((id, key.strip_prefix(HTTP_PREFIX)?.to_owned()))).collect();
		let mut taken: BTreeSet<String> = managed.values().cloned().chain(BUILTIN_TOOLS.iter().map(|(key, _)| (*key).to_owned())).collect();
		for (id, name) in rows {
			let key = managed.get(&id).cloned().unwrap_or_else(|| free_key(&name, EntityKind::Tool, &mut taken));
			self.tools.insert(id, key.clone());
			self.keys.insert((EntityKind::Tool, id), key);
		}
		Ok(())
	}

	async fn add_models(&mut self, connection: &mut PgConnection) -> Result<(), sqlx::Error> {
		let rows: Vec<(Uuid, Uuid, String)> = sqlx::query_as(
			"SELECT m.id, p.id, CASE WHEN starts_with(m.model_id, lower(p.name) || '/') THEN substr(m.model_id, length(p.name) + 2) ELSE m.model_id END \
			 FROM models m JOIN providers p ON p.id = m.provider_id WHERE p.owner_id IS NULL",
		)
		.fetch_all(connection)
		.await?;
		self.models = rows
			.into_iter()
			.filter_map(|(id, provider_id, model)| Some((id, format!("{}/{model}", self.key(EntityKind::Provider, &provider_id)?))))
			.collect();
		Ok(())
	}

	/// The built-in tools, those of MCP servers by the key of their server, and WASM tools by their name, as the file has
	/// none.
	async fn add_server_tools(&mut self, connection: &mut PgConnection) -> Result<(), sqlx::Error> {
		let rows: Vec<ServerToolRow> = sqlx::query_as(
			"SELECT t.id, t.source_config->>'builtin_id' AS builtin, server.id AS server_id, t.source_config->>'tool_name' AS server_tool, \
			 CASE WHEN t.source_kind = 'WASM' THEN t.name END AS name FROM tools t \
			 LEFT JOIN mcp_servers server ON t.source_kind = 'MCP' AND server.id::text = t.source_config->>'mcp_server_id' \
			 WHERE t.owner_id IS NULL AND t.source_kind <> 'HTTP'",
		)
		.fetch_all(connection)
		.await?;
		for row in rows {
			let builtin = BUILTIN_TOOLS.iter().find(|(_, known)| row.builtin.as_deref() == Some(known.id())).map(|(key, _)| (*key).to_owned());
			let server = row.server_id.and_then(|server| self.key(EntityKind::McpServer, &server));
			let name = builtin.or(row.name).or_else(|| Some(format!("{}/{}", server?, row.server_tool?)));
			self.tools.extend(name.map(|name| (row.id, name)));
		}
		Ok(())
	}

	async fn add_team_bases(&mut self, connection: &mut PgConnection) -> Result<(), sqlx::Error> {
		let rows: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM knowledge_bases WHERE scope = 'team' AND deleted_at IS NULL")
			.fetch_all(connection)
			.await?;
		self.team_bases = rows.into_iter().collect();
		Ok(())
	}
}

#[derive(sqlx::FromRow)]
struct ServerToolRow {
	id: Uuid,
	builtin: Option<String>,
	server_id: Option<Uuid>,
	server_tool: Option<String>,
	name: Option<String>,
}

/// A key made from a name that is not in `taken`, and adds it there.
fn free_key(name: &str, kind: EntityKind, taken: &mut BTreeSet<String>) -> String {
	let plain = key_of(name);
	let plain = if plain.is_empty() { kind.as_str().to_owned() } else { plain };
	let numbered = (2..).map(|number| {
		let suffix = format!("-{number}");
		format!("{}{suffix}", &plain[..plain.len().min(MAX_KEY_LEN - suffix.len())])
	});
	let key = std::iter::once(plain.clone()).chain(numbered).find(|key| !taken.contains(key)).unwrap_or_default();
	taken.insert(key.clone());
	key
}

/// Lowercase letters, digits and single hyphens, as keys of the file have them.
fn key_of(name: &str) -> String {
	let mut key = String::with_capacity(name.len());
	for c in name.to_lowercase().chars() {
		match c {
			'ä' => key.push_str("ae"),
			'ö' => key.push_str("oe"),
			'ü' => key.push_str("ue"),
			'ß' => key.push_str("ss"),
			'_' | 'a'..='z' | '0'..='9' => key.push(c),
			_ if key.ends_with('-') || key.is_empty() => {}
			_ => key.push('-'),
		}
	}
	key.truncate(MAX_KEY_LEN);
	key.trim_matches(['-', '_']).to_owned()
}
