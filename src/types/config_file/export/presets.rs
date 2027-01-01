use super::yaml::Fields;
use super::{Exporter, LeftOutReason, own_name};
use crate::types::config_file::entries::EntityKind;
use crate::types::rag::KnowledgeBase;
use crate::types::{Preset, PresetReasoning, PresetSampling, PresetScope, StoredPreset};
use serde_json::{Value, json};
use uuid::Uuid;

impl Exporter<'_> {
	pub(super) async fn presets(&mut self) -> Result<Fields, sqlx::Error> {
		let mut section = Fields::default();
		for stored in Preset::list_shared(&mut self.tx).await?.iter().filter(|stored| stored.preset.mode != "arena") {
			let Some((key, common)) = self.common(EntityKind::Preset, stored) else {
				continue;
			};
			let preset = &stored.preset;
			let knowledge = KnowledgeBase::preset_ids(&mut *self.tx, &preset.id).await?;
			let first_level = preset.levels.first().map(|level| level.key.as_str());
			let levels = preset.levels.iter().map(|level| {
				Fields::default()
					.set("key", level.key.as_str())
					.maybe("label", level.label.as_deref())
					.maybe("hint", level.hint.as_deref())
					.maybe("model", self.model(Some(level.model_id)))
					.maybe("reasoning_effort", level.reasoning.effort.as_deref())
					.maybe("reasoning_budget_tokens", level.reasoning.budget_tokens)
			});
			let fields = common
				.maybe("model", self.model(preset.base_model_id).filter(|_| preset.levels.is_empty()))
				.filled("levels", levels.collect::<Vec<_>>())
				.maybe("default_level", preset.default_level.as_deref().filter(|level| Some(*level) != first_level))
				.filled("tools", self.named(&preset.tool_ids, super::names::Names::tool))
				.filled("knowledge", self.named(&knowledge, super::names::Names::knowledge_base))
				.unless("tools_locked", preset.tools_locked, &false)
				.filled("starters", preset.starters.clone())
				.unless("subagent", preset.subagent, &false);
			section = section.set(key, fields);
		}
		Ok(section)
	}

	pub(super) async fn arenas(&mut self) -> Result<Fields, sqlx::Error> {
		let mut section = Fields::default();
		for stored in Preset::list_shared(&mut self.tx).await?.iter().filter(|stored| stored.preset.mode == "arena") {
			if let Some((key, common)) = self.common(EntityKind::Arena, stored) {
				let models: Vec<&str> = stored.preset.levels.iter().filter_map(|level| self.model(Some(level.model_id))).collect();
				let fields = common
					.set("models", models)
					.unless("stream_responses", stored.preset.arena.stream_responses, &true)
					.unless("show_reasoning", stored.preset.arena.show_reasoning, &false);
				section = section.set(key, fields);
			}
		}
		Ok(section)
	}

	/// The key of a preset or arena and what both have in common; `None` when it is left out.
	fn common(&mut self, kind: EntityKind, stored: &StoredPreset) -> Option<(String, Fields)> {
		let preset = &stored.preset;
		let key = self.key(kind, &preset.id)?;
		if stored.has_other_shares {
			self.leave_out_entry(LeftOutReason::PresetShares, kind, &preset.id, &preset.slug);
			return None;
		}
		let owner = preset.team_id.filter(|_| preset.scope() == PresetScope::Team);
		let teams = owner.map(|owner| {
			let ids = [owner].into_iter().chain(stored.viewers.iter().copied());
			let name = |id: Uuid| self.names.key(EntityKind::Team, &id).map(str::to_owned);
			ids.filter_map(name).collect::<Vec<_>>()
		});
		let fields = Fields::default()
			.maybe("slug", own_name(&preset.slug, &key))
			.maybe("name", own_name(&preset.name, &key))
			.maybe("description", preset.description.as_deref())
			.maybe("icon", preset.icon.as_deref())
			.unless("enabled", preset.is_enabled && !preset.disabled_by_admin, &true)
			.maybe("teams", teams)
			.maybe("system_prompt", preset.system_prompt.as_deref())
			.unless("prompt_visible", preset.prompt_visible, &true)
			.filled("parameters", parameters(&preset.sampling.0, &preset.reasoning.0));
		Some((key, fields))
	}
}

fn parameters(sampling: &PresetSampling, reasoning: &PresetReasoning) -> Value {
	let mut parameters = serde_json::to_value(sampling).unwrap_or_else(|_| json!({}));
	let singles = [
		("temperature", sampling.temperature),
		("top_p", sampling.top_p),
		("frequency_penalty", sampling.frequency_penalty),
		("presence_penalty", sampling.presence_penalty),
	];
	for (name, value) in singles {
		if let Some(value) = value {
			parameters[name] = value.to_string().parse::<f64>().map_or(Value::Null, Value::from);
		}
	}
	if let Some(effort) = &reasoning.effort {
		parameters["reasoning_effort"] = json!(effort);
	}
	if let Some(tokens) = reasoning.budget_tokens {
		parameters["reasoning_budget_tokens"] = json!(tokens);
	}
	parameters
}
