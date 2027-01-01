use super::entries::{ConfigFileEntries, EntityKind};
use super::presets::{ALL_TOOLS, BUILTIN_TOOLS, WantedPreset};
use super::tools::HTTP_PREFIX;
use crate::types::PresetReferences;
use sqlx::PgConnection;
use sqlx::types::Json;
use std::collections::BTreeMap;
use uuid::Uuid;

/// The models and tools of a preset or arena that are known now.
#[derive(Debug)]
pub struct ResolvedReferences {
	pub kind: EntityKind,
	pub key: String,
	pub id: Uuid,
	pub name: String,
	pub known: PresetReferences,
	/// The models and tools nothing is known for.
	pub unknown: Vec<String>,
	/// The same for tools of MCP servers, which are only known when their server answers.
	pub unknown_server_tools: Vec<String>,
}

/// A tool of the installation with everything the file can name it by.
#[derive(Debug, sqlx::FromRow)]
struct NamedTool {
	id: Uuid,
	name: String,
	builtin_id: Option<String>,
	key: Option<String>,
	/// Name of the tool at its MCP server.
	server_tool: Option<String>,
	server_name: Option<String>,
	server_key: Option<String>,
}

impl ConfigFileEntries {
	/// Looks up the models and tools of the presets and arenas of the file. One that was deleted meanwhile is left out.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn resolve_presets(connection: &mut PgConnection) -> Result<Vec<ResolvedReferences>, sqlx::Error> {
		let rows: Vec<(bool, String, Uuid, String, Json<WantedPreset>)> = sqlx::query_as(
			r"
			SELECT entry.kind = 'arena', entry.key, entry.entity_id, p.name, entry.wanted
			FROM config_file_entries entry
			JOIN model_presets p ON p.id = entry.entity_id AND p.deleted_at IS NULL
			WHERE entry.kind IN ('preset', 'arena')
			ORDER BY entry.kind DESC, entry.key
			",
		)
		.fetch_all(&mut *connection)
		.await?;
		if rows.is_empty() {
			return Ok(Vec::new());
		}
		let names: Vec<&String> = rows.iter().flat_map(|(_, _, _, _, wanted)| wanted.levels.values().chain(&wanted.model)).collect();
		let models = Self::find_models(&mut *connection, &names).await?;
		let names: Vec<&String> = rows.iter().flat_map(|(_, _, _, _, wanted)| &wanted.knowledge).collect();
		let bases = Self::find_knowledge_bases(&mut *connection, &names).await?;
		let tools = Self::named_tools(connection).await?;
		let presets = rows.into_iter().map(|(is_arena, key, id, name, Json(wanted))| {
			let mut unknown: Vec<String> = wanted.model.iter().chain(wanted.levels.values()).filter(|model| !models.contains_key(*model)).cloned().collect();
			let mut unknown_server_tools = Vec::new();
			let mut tool_ids = Vec::new();
			for tool in &wanted.tools {
				let found = tools_named(&tools, tool);
				if found.is_empty() {
					let list = if tool.contains('/') { &mut unknown_server_tools } else { &mut unknown };
					list.push(tool.clone());
				}
				tool_ids.extend(found);
			}
			tool_ids.sort_unstable();
			tool_ids.dedup();
			unknown.extend(wanted.knowledge.iter().filter(|name| !bases.contains_key(*name)).cloned());
			let mut knowledge_base_ids: Vec<Uuid> = wanted.knowledge.iter().filter_map(|name| bases.get(name)).copied().collect();
			knowledge_base_ids.sort_unstable();
			knowledge_base_ids.dedup();
			let levels: BTreeMap<String, Uuid> = wanted.levels.iter().filter_map(|(key, model)| Some((key.clone(), *models.get(model)?))).collect();
			ResolvedReferences {
				kind: if is_arena { EntityKind::Arena } else { EntityKind::Preset },
				key,
				id,
				name,
				known: PresetReferences {
					model_id: wanted.model.as_ref().and_then(|model| models.get(model)).copied(),
					levels,
					tool_ids,
					knowledge_base_ids,
				},
				unknown,
				unknown_server_tools,
			}
		});
		Ok(presets.collect())
	}

	async fn named_tools(connection: &mut PgConnection) -> Result<Vec<NamedTool>, sqlx::Error> {
		sqlx::query_as(
			r"
			SELECT t.id, t.name,
				CASE WHEN t.source_kind = 'BUILTIN' THEN t.source_config->>'builtin_id' END AS builtin_id,
				entry.key,
				CASE WHEN t.source_kind = 'MCP' THEN t.source_config->>'tool_name' END AS server_tool,
				server.name AS server_name,
				server_entry.key AS server_key
			FROM tools t
			LEFT JOIN config_file_entries entry ON entry.kind = 'tool' AND entry.entity_id = t.id
			LEFT JOIN mcp_servers server ON t.source_kind = 'MCP' AND server.id::text = t.source_config->>'mcp_server_id' AND server.owner_id IS NULL
			LEFT JOIN config_file_entries server_entry ON server_entry.kind = 'mcp_server' AND server_entry.entity_id = server.id
			WHERE t.owner_id IS NULL
			ORDER BY t.created_at, t.id
			",
		)
		.fetch_all(connection)
		.await
	}
}

/// The tools the file means with this name: one, or all of an MCP server. The key in the file counts before the name.
fn tools_named(tools: &[NamedTool], name: &str) -> Vec<Uuid> {
	if let Some((server, tool)) = name.split_once('/') {
		let by_key = tools.iter().any(|known| known.server_key.as_deref() == Some(server));
		let is_server = |known: &NamedTool| {
			if by_key {
				known.server_key.as_deref() == Some(server)
			} else {
				known.server_name.as_deref().is_some_and(|name| name.to_lowercase() == server.to_lowercase())
			}
		};
		let is_tool = |known: &NamedTool| tool == ALL_TOOLS || known.server_tool.as_deref() == Some(tool);
		return tools.iter().filter(|known| is_server(known) && is_tool(known)).map(|known| known.id).collect();
	}
	let builtin = BUILTIN_TOOLS.iter().find(|(key, _)| *key == name).map(|(_, tool)| tool.id());
	let http_key = format!("{HTTP_PREFIX}{name}");
	let own_tools = || tools.iter().filter(|known| known.server_tool.is_none());
	let found = own_tools()
		.find(|known| builtin.is_some() && known.builtin_id.as_deref() == builtin)
		.or_else(|| own_tools().find(|known| known.key.as_deref() == Some(http_key.as_str())))
		.or_else(|| own_tools().find(|known| known.name.to_lowercase() == name.to_lowercase()));
	found.map(|known| known.id).into_iter().collect()
}
