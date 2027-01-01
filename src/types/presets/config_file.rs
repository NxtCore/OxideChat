//! Presets and arenas that the configuration file sets.

use super::repository::{bind_fields, map_write_error};
use super::rows::preset_columns;
use super::{Preset, PresetError, PresetLevel, PresetScope, SavePresetRequest};
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::types::rag::KnowledgeBase;
use sqlx::types::Json;
use sqlx::{PgConnection, Postgres, Transaction};
use std::collections::{BTreeMap, HashSet};
use uuid::Uuid;

/// The models and tools of a preset that the configuration file names, as far as these exist.
#[derive(Debug, Default)]
pub struct PresetReferences {
	pub model_id: Option<Uuid>,
	/// By the key of their level.
	pub levels: BTreeMap<String, Uuid>,
	/// Sorted.
	pub tool_ids: Vec<Uuid>,
	/// Sorted.
	pub knowledge_base_ids: Vec<Uuid>,
}

/// A preset with everyone it is shared with on top of its own scope.
#[derive(Debug)]
pub struct StoredPreset {
	pub preset: Preset,
	/// Teams that can use it, sorted.
	pub viewers: Vec<Uuid>,
	/// Whether it is also shared in a way the configuration file cannot.
	pub has_other_shares: bool,
}

impl SavePresetRequest {
	/// The preset with the models and tools that `stored` has, until those of the file are looked up.
	#[must_use]
	pub fn with_references_of(mut self, stored: &Preset) -> Self {
		self.base_model_id = stored.base_model_id.unwrap_or_default();
		self.tool_ids.clone_from(&stored.tool_ids);
		for level in &mut self.levels {
			if let Some(known) = stored.levels.iter().find(|known| known.key == level.key) {
				level.model_id = known.model_id;
			}
		}
		self
	}

	const fn managed_scope(&self) -> PresetScope {
		if self.team_id.is_some() { PresetScope::Team } else { PresetScope::Installation }
	}
}

impl StoredPreset {
	/// Whether the preset already is what the file describes.
	#[must_use]
	pub fn matches(&self, wanted: &SavePresetRequest, viewers: &[Uuid]) -> bool {
		self.is_shared_like(wanted, viewers) && self.has_fields_of(wanted)
	}

	fn is_shared_like(&self, wanted: &SavePresetRequest, viewers: &[Uuid]) -> bool {
		let preset = &self.preset;
		!self.has_other_shares && self.viewers == viewers && preset.scope() == wanted.managed_scope() && preset.team_id == wanted.team_id
	}

	fn has_fields_of(&self, wanted: &SavePresetRequest) -> bool {
		let preset = &self.preset;
		let texts = (&preset.slug, &preset.name, &preset.description, &preset.icon, &preset.system_prompt);
		let switches = (preset.tools_locked, preset.prompt_visible, preset.is_enabled, preset.subagent);
		texts == (&wanted.slug, &wanted.name, &wanted.description, &wanted.icon, &wanted.system_prompt)
			&& switches == (wanted.tools_locked, wanted.prompt_visible, wanted.is_enabled, wanted.subagent)
			&& !(preset.disabled_by_admin && wanted.is_enabled)
			&& preset.sampling.0 == wanted.sampling
			&& preset.reasoning.0 == wanted.reasoning
			&& preset.levels.0 == wanted.levels
			&& preset.default_level == wanted.default_level
			&& preset.starters == wanted.starters
			&& preset.arena.0 == wanted.arena.clone().unwrap_or_default()
	}
}

impl Preset {
	/// The presets and arenas of teams and the installation, locked against changes.
	///
	/// # Errors
	/// Returns a database error when a query fails.
	pub async fn lock_shared(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<StoredPreset>, sqlx::Error> {
		sqlx::query("SELECT 1 FROM model_presets WHERE deleted_at IS NULL AND scope <> 'personal' FOR UPDATE")
			.execute(&mut **tx)
			.await?;
		Self::list_shared(tx).await
	}

	/// The presets and arenas of teams and the installation.
	///
	/// # Errors
	/// Returns a database error when a query fails.
	pub async fn list_shared(connection: &mut PgConnection) -> Result<Vec<StoredPreset>, sqlx::Error> {
		let presets: Vec<Self> = sqlx::query_as(concat!(
			"SELECT ",
			preset_columns!(),
			" FROM model_presets WHERE deleted_at IS NULL AND scope <> 'personal' ORDER BY created_at, id"
		))
		.fetch_all(&mut *connection)
		.await?;
		let ids: Vec<Uuid> = presets.iter().map(|preset| preset.id).collect();
		let viewers: Vec<(Uuid, Uuid)> =
			sqlx::query_as("SELECT preset_id, team_id FROM model_preset_shares WHERE preset_id = ANY($1) AND team_id IS NOT NULL AND role = 'viewer' ORDER BY team_id")
				.bind(&ids)
				.fetch_all(&mut *connection)
				.await?;
		let others: Vec<Uuid> = sqlx::query_scalar(
			"SELECT id FROM model_presets p WHERE id = ANY($1) \
			 AND (shared_with_everyone OR EXISTS (SELECT 1 FROM model_preset_shares s WHERE s.preset_id = p.id AND (s.user_id IS NOT NULL OR s.role <> 'viewer')))",
		)
		.bind(&ids)
		.fetch_all(&mut *connection)
		.await?;
		let others: HashSet<Uuid> = others.into_iter().collect();
		let stored = presets.into_iter().map(|preset| StoredPreset {
			viewers: viewers.iter().filter(|(id, _)| *id == preset.id).map(|(_, team)| *team).collect(),
			has_other_shares: others.contains(&preset.id),
			preset,
		});
		Ok(stored.collect())
	}

	/// Gives presets that get another ID a temporary one, so that they can swap theirs.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn free_slugs(tx: &mut Transaction<'_, Postgres>, ids: &[Uuid]) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE model_presets SET slug = id::text WHERE id = ANY($1)").bind(ids).execute(&mut **tx).await?;
		Ok(())
	}

	/// Creates the preset, or makes the one with `id` what `wanted` describes, and lets the teams `viewers` use it too.
	///
	/// # Errors
	/// Returns [`PresetError::SlugTaken`] when a preset outside the file has its ID, and a database error when a write
	/// fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: Option<&Uuid>, wanted: &SavePresetRequest, viewers: &[Uuid]) -> Result<Uuid, PresetError> {
		let query = sqlx::query_as::<_, Self>(concat!(
			"INSERT INTO model_presets (id, scope, team_id, slug, name, description, icon, base_model_id, system_prompt, sampling, reasoning, levels, \
			 default_level, tool_ids, tools_locked, starters, prompt_visible, is_enabled, arena, subagent, mode) \
			 VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, NULLIF($8, '00000000-0000-0000-0000-000000000000'::uuid), $9, $10, $11, $12, \
			 $13, $14, $15, $16, $17, $18, $19, $20, $21) \
			 ON CONFLICT (id) DO UPDATE SET scope = EXCLUDED.scope, team_id = EXCLUDED.team_id, slug = EXCLUDED.slug, name = EXCLUDED.name, \
			 description = EXCLUDED.description, icon = EXCLUDED.icon, base_model_id = EXCLUDED.base_model_id, system_prompt = EXCLUDED.system_prompt, \
			 sampling = EXCLUDED.sampling, reasoning = EXCLUDED.reasoning, levels = EXCLUDED.levels, default_level = EXCLUDED.default_level, \
			 tool_ids = EXCLUDED.tool_ids, tools_locked = EXCLUDED.tools_locked, starters = EXCLUDED.starters, prompt_visible = EXCLUDED.prompt_visible, \
			 is_enabled = EXCLUDED.is_enabled, disabled_by_admin = model_presets.disabled_by_admin AND NOT EXCLUDED.is_enabled, arena = EXCLUDED.arena, \
			 subagent = EXCLUDED.subagent, shared_with_everyone = false, updated_at = NOW() RETURNING ",
			preset_columns!()
		))
		.bind(id)
		.bind(wanted.managed_scope().as_str())
		.bind(wanted.team_id);
		let preset = bind_fields(query, wanted)
			.bind(wanted.mode.unwrap_or_default().as_str())
			.fetch_one(&mut **tx)
			.await
			.map_err(map_write_error)?;
		sqlx::query("DELETE FROM model_preset_shares WHERE preset_id = $1").bind(preset.id).execute(&mut **tx).await?;
		sqlx::query("INSERT INTO model_preset_shares (preset_id, team_id) SELECT $1, * FROM UNNEST($2::uuid[])")
			.bind(preset.id)
			.bind(viewers)
			.execute(&mut **tx)
			.await?;
		Ok(preset.id)
	}

	/// Gives the preset the models and tools that are known, and returns whether that changed something. A model that is not
	/// known yet leaves the stored one in place.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_references(tx: &mut Transaction<'_, Postgres>, id: &Uuid, known: &PresetReferences) -> Result<bool, sqlx::Error> {
		let preset: Self = sqlx::query_as(concat!("SELECT ", preset_columns!(), " FROM model_presets WHERE id = $1 FOR UPDATE"))
			.bind(id)
			.fetch_one(&mut **tx)
			.await?;
		let levels = preset.levels.iter().map(|level| PresetLevel {
			model_id: known.levels.get(&level.key).copied().unwrap_or(level.model_id),
			..level.clone()
		});
		let levels: Vec<PresetLevel> = levels.collect();
		let default_level = levels.iter().find(|level| preset.default_level.as_deref() == Some(level.key.as_str()));
		let base_model_id = match default_level {
			Some(level) => known.levels.get(&level.key).copied(),
			None => known.model_id,
		};
		let base_model_id = base_model_id.or(preset.base_model_id);
		let has_new_knowledge = KnowledgeBase::preset_ids(&mut **tx, id).await? != known.knowledge_base_ids;
		if has_new_knowledge {
			KnowledgeBase::attach_to_preset(tx, id, &known.knowledge_base_ids).await?;
		}
		if preset.levels.0 == levels && preset.base_model_id == base_model_id && preset.tool_ids == known.tool_ids && !has_new_knowledge {
			return Ok(false);
		}
		sqlx::query("UPDATE model_presets SET levels = $2, base_model_id = $3, tool_ids = $4, updated_at = NOW() WHERE id = $1")
			.bind(id)
			.bind(Json(&levels))
			.bind(base_model_id)
			.bind(&known.tool_ids)
			.execute(&mut **tx)
			.await?;
		Ok(true)
	}

	/// Turns the preset off.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn disable(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE model_presets SET is_enabled = false, updated_at = NOW() WHERE id = $1 AND is_enabled")
			.bind(id)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	/// The presets and arenas that the configuration file sets.
	pub(super) async fn ids_in_file(connection: &mut PgConnection) -> Result<HashSet<Uuid>, sqlx::Error> {
		let mut ids = ConfigFileEntries::ids(&mut *connection, EntityKind::Preset).await?;
		ids.extend(ConfigFileEntries::ids(connection, EntityKind::Arena).await?);
		Ok(ids)
	}

	/// Refuses a change while the configuration file sets the preset.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid) -> Result<(), PresetError> {
		if Self::ids_in_file(connection).await?.contains(id) {
			return Err(PresetError::ManagedByConfigFile);
		}
		Ok(())
	}
}
