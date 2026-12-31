use super::{Applied, ApplyError, Changes};
use crate::types::McpServer;
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{EntityKind, ManagedEntity};
use crate::types::config_file::matcher::Matcher;
use sqlx::{Postgres, Transaction};

impl ResolvedConfig {
	/// Creates and updates the MCP servers of the file and disables those that left it. Their tools are added by the first
	/// health check after the start.
	pub(super) async fn apply_mcp_servers(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let stored = McpServer::lock_system(tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::McpServer, &stored, &self.mcp_servers).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.mcp_servers.len());
		for (key, wanted) in &self.mcp_servers {
			let known = matcher.find(key, &wanted.name);
			changes.adopt(&wanted.name, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(server, _)| server);
			let id = match known {
				Some(server) if server.matches(wanted) => server.id,
				_ => {
					let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(wanted.name.clone());
					let stored = McpServer::store_managed(tx, known.map(|server| &server.id), wanted).await;
					stored.map_err(|error| ApplyError::entry(EntityKind::McpServer, key, error))?
				}
			};
			if known.is_none() && wanted.connection_config.get("oauth").is_some() {
				applied.notes.push(format!(
					"The tools of `mcp_servers.{key}` are not known yet, because users sign in to it. Connect your account to it and then discover its tools in the settings pages."
				));
			}
			entities.push(ManagedEntity::new(EntityKind::McpServer, key, id));
		}
		for server in matcher.removed() {
			McpServer::disable(tx, &server.id).await?;
			changes.removed.push(server.name.clone());
		}
		applied.add(EntityKind::McpServer, changes);
		Ok(entities)
	}
}
