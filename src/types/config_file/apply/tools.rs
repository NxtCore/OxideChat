use super::{Applied, ApplyError, Changes, ReferenceChanges};
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity};
use crate::types::config_file::matcher::Matcher;
use crate::types::config_file::settings::StoredSetting;
use crate::types::config_file::tools::HTTP_PREFIX;
use crate::types::tools::{ManagedTool, StoredTool, Tool, ToolSourceKind};
use serde_json::json;
use sqlx::{Postgres, Transaction};
use std::collections::BTreeMap;

const LANGUAGE_KEY: &str = "language";

impl ResolvedConfig {
	/// Creates and updates the tools of the file and disables those that left it; the model of the image tool follows in
	/// [`store_models`], once its entry exists.
	pub(super) async fn apply_tools(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let (builtin, http) = Tool::lock_system(tx).await?.into_iter().partition::<Vec<_>, _>(|stored| stored.tool.source_kind == ToolSourceKind::Builtin);
		let http_tools = self.tools.http.iter().map(|(key, tool)| (format!("{HTTP_PREFIX}{key}"), tool.clone())).collect();
		let mut changes = Changes::default();
		let builtin_tools = self.builtin_tools(tx).await?;
		let mut entities = store(tx, &builtin, &builtin_tools, &mut changes).await?;
		entities.extend(store(tx, &http, &http_tools, &mut changes).await?);
		for entity in &mut entities {
			let model = self.tools.builtin.get(&entity.key).and_then(|tool| tool.model.clone());
			entity.refs = model.map(|model| vec![model]);
		}
		applied.add(EntityKind::Tool, changes);
		Ok(entities)
	}

	/// The built-in tools of the file, with their texts in the language of the installation.
	async fn builtin_tools(&self, tx: &mut Transaction<'_, Postgres>) -> Result<BTreeMap<String, ManagedTool>, sqlx::Error> {
		let language = match self.settings.get(LANGUAGE_KEY) {
			Some(StoredSetting::Text(language)) => language.clone(),
			_ => {
				let stored: Option<String> = sqlx::query_scalar("SELECT value FROM app_config WHERE key = $1").bind(LANGUAGE_KEY).fetch_optional(&mut **tx).await?;
				stored.unwrap_or_else(|| crate::i18n::Language::default().as_str().to_owned())
			}
		};
		let mut tools = BTreeMap::new();
		for (key, resolved) in &self.tools.builtin {
			let definition = resolved.tool.definition(tx, &language).await?;
			let tool = ManagedTool {
				name: definition.name,
				display_name: definition.display_name,
				description: Some(definition.description),
				source_kind: ToolSourceKind::Builtin,
				source_config: json!({"builtin_id": resolved.tool.id()}),
				functions: definition.functions,
				settings_schema: definition.settings_schema,
				settings: resolved.settings.clone(),
				system_prompt: resolved.system_prompt.clone(),
				is_enabled: resolved.is_enabled,
				can_test: definition.can_test,
			};
			tools.insert(key.clone(), tool);
		}
		Ok(tools)
	}
}

/// Makes the stored tools of one kind match those of the file.
async fn store(
	tx: &mut Transaction<'_, Postgres>,
	stored: &[StoredTool],
	tools: &BTreeMap<String, ManagedTool>,
	changes: &mut Changes,
) -> Result<Vec<ManagedEntity>, ApplyError> {
	let mut matcher = Matcher::new(tx, EntityKind::Tool, stored, tools).await?;
	let mut entities = Vec::with_capacity(tools.len());
	for (key, wanted) in tools {
		let known = matcher.find(key, &wanted.name);
		changes.adopt(&wanted.name, known.is_some_and(|(_, adopted)| adopted));
		let known = known.map(|(tool, _)| tool);
		let id = match known {
			Some(stored) if stored.matches(wanted) => stored.tool.id,
			_ => {
				let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
				list.push(wanted.name.clone());
				let stored = Tool::store_managed(tx, known.map(|stored| &stored.tool.id), wanted).await;
				stored.map_err(|error| ApplyError::entry(EntityKind::Tool, key, error))?
			}
		};
		entities.push(ManagedEntity::new(EntityKind::Tool, key, id));
	}
	for stored in matcher.removed() {
		Tool::disable(tx, &stored.tool.id).await?;
		changes.removed.push(stored.tool.name.clone());
	}
	Ok(entities)
}

/// Gives the image tool of the file the model it names, as soon as that exists and makes images. Until then it keeps the
/// one it has.
pub(super) async fn store_models(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for tool in ConfigFileEntries::resolve_tool_models(tx).await? {
		let place = format!("{}.{}", EntityKind::Tool.section(), tool.key);
		let Some(model_id) = tool.model_id else {
			result.unknown.push((place, tool.model));
			continue;
		};
		match Tool::store_image_model(tx, &tool.tool_id, &model_id).await? {
			Some(true) => result.changed.push(tool.tool_name),
			Some(false) => {}
			None => result.notes.push(format!(
				"`{}` ({place}) is not used, because it is turned off or cannot generate images. It is checked again after every model sync.",
				tool.model
			)),
		}
	}
	Ok(result)
}
