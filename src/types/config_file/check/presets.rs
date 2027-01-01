use super::Checker;
use super::tools::given;
use crate::types::config_file::ConfigFile;
use crate::types::config_file::costs::ModelParameters;
use crate::types::config_file::presets::{ALL_TOOLS, ArenaSection, BUILTIN_TOOLS, PresetLevelSection, PresetSection, WantedPreset};
use crate::types::config_file::problem::{FieldPath, Finding, closest};
use crate::types::{PresetArena, PresetLevel, PresetMode, PresetReasoning, PresetSampling, SavePresetRequest, is_valid_level_key, is_valid_preset_slug};
use std::collections::{BTreeMap, HashMap, HashSet};
use uuid::Uuid;

const SLUG_FIX: &str = "Set `slug` to lowercase letters, digits and `-`, with `/` between parts, such as `support/triage`.";

/// A preset or arena of the file. Its models, tools and teams are apart, since they may not exist yet.
#[derive(Debug)]
pub struct ResolvedPreset {
	pub preset: SavePresetRequest,
	/// Everyone can use it when this is `None`.
	pub teams: Option<Vec<String>>,
	pub wanted: WantedPreset,
}

/// What presets and arenas have in common.
struct Common<'a> {
	key: &'a str,
	slug: Option<&'a str>,
	name: Option<&'a str>,
	description: Option<&'a String>,
	icon: Option<&'a String>,
	is_enabled: bool,
	teams: Option<&'a Vec<String>>,
	system_prompt: Option<&'a String>,
	prompt_visible: bool,
	parameters: &'a ModelParameters,
}

/// The [`Common`] fields of a section.
macro_rules! common {
	($key:expr, $section:expr) => {
		Common {
			key: $key,
			slug: $section.slug.as_deref(),
			name: $section.name.as_deref(),
			description: $section.description.as_ref(),
			icon: $section.icon.as_ref(),
			is_enabled: $section.enabled,
			teams: $section.teams.as_ref(),
			system_prompt: $section.system_prompt.as_ref(),
			prompt_visible: $section.prompt_visible,
			parameters: &$section.parameters,
		}
	};
}

impl Checker<'_> {
	pub(super) fn presets(&mut self, path: &FieldPath, file: &ConfigFile, slugs: &mut HashMap<String, String>) -> BTreeMap<String, ResolvedPreset> {
		let mut presets = BTreeMap::new();
		for (key, section) in &file.presets {
			let path = path.join(key.as_str());
			let base = self.common(&path, &common!(key, section), file, slugs);
			self.preset_models(&path, section, file);
			for (index, tool) in section.tools.iter().enumerate() {
				self.tool_reference(&path.join("tools").join(index), tool, file);
			}
			self.knowledge_references(&path.join("knowledge"), &section.knowledge, &section.tools, file);
			presets.insert(key.clone(), resolved_preset(section, base));
		}
		presets
	}

	pub(super) fn arenas(&mut self, path: &FieldPath, file: &ConfigFile, slugs: &mut HashMap<String, String>) -> BTreeMap<String, ResolvedPreset> {
		let mut arenas = BTreeMap::new();
		for (key, section) in &file.arenas {
			let path = path.join(key.as_str());
			let base = self.common(&path, &common!(key, section), file, slugs);
			let mut models = HashSet::with_capacity(section.models.len());
			for (index, model) in section.models.iter().enumerate() {
				let path = path.join("models").join(index);
				self.model_reference(&path, model, &file.providers);
				if !models.insert(model.as_str()) {
					self.error(&path, "The model is listed twice.", "Remove one of them; an arena compares different models.");
				}
			}
			arenas.insert(key.clone(), resolved_arena(section, base));
		}
		arenas
	}

	/// Checks what presets and arenas have in common and returns a preset with only that.
	fn common(&mut self, path: &FieldPath, common: &Common<'_>, file: &ConfigFile, slugs: &mut HashMap<String, String>) -> SavePresetRequest {
		self.key(path, common.key);
		let slug = common.slug.unwrap_or(common.key);
		let slug_path = if common.slug.is_some() { path.join("slug") } else { path.clone() };
		if !is_valid_preset_slug(slug) {
			self.error(&slug_path, format!("`{slug}` cannot be the ID of a preset."), SLUG_FIX);
		} else if let Some(other) = slugs.insert(slug.to_owned(), path.to_string()) {
			self.error(&slug_path, format!("`{other}` has the same ID."), "Give each preset and arena its own `slug`.");
		}
		let name = common.name.unwrap_or(common.key).trim();
		if name.is_empty() {
			self.error(&path.join("name"), "The name is empty.", "Enter a name, or remove it to use the key.");
		}
		for (index, team) in common.teams.into_iter().flatten().enumerate() {
			self.team_reference(&path.join("teams").join(index), team, &file.teams);
		}
		let sampling = sampling(common.parameters);
		let reasoning = PresetReasoning {
			effort: common.parameters.reasoning_effort.clone(),
			budget_tokens: common.parameters.reasoning_budget_tokens,
		};
		if !sampling.is_valid() || !reasoning.is_valid() {
			self.error(
				&path.join("parameters"),
				"A parameter is not allowed here.",
				"Use at most 4 texts in `stop`, and 1 or more for `reasoning_budget_tokens`.",
			);
		}
		SavePresetRequest {
			slug: slug.to_owned(),
			name: name.to_owned(),
			description: given(common.description),
			icon: given(common.icon),
			system_prompt: given(common.system_prompt),
			sampling,
			reasoning,
			prompt_visible: common.prompt_visible,
			is_enabled: common.is_enabled,
			..SavePresetRequest::default()
		}
	}

	fn preset_models(&mut self, path: &FieldPath, section: &PresetSection, file: &ConfigFile) {
		let model_path = path.join("model");
		let levels_path = path.join("levels");
		if let Some(model) = &section.model {
			self.model_reference(&model_path, model, &file.providers);
		}
		match (&section.model, &section.levels) {
			(None, None) if self.is_broken(&model_path) || self.is_broken(&levels_path) => {}
			(None, None) => self.error(path, "The preset has no model.", "Add `model`, or `levels` with one model each."),
			(Some(_), Some(_)) => self.error(&model_path, "The preset already takes its models from `levels`.", "Remove `model` or `levels`."),
			_ => {}
		}
		let levels = section.levels.as_deref().unwrap_or_default();
		self.levels(&levels_path, levels, file);
		if let Some(key) = &section.default_level
			&& !levels.iter().any(|level| level.key == *key)
		{
			let fix = closest(key, levels.iter().map(|level| level.key.as_str()))
				.map_or_else(|| "Use the `key` of a level, or remove it.".to_owned(), |suggestion| format!("Did you mean `{suggestion}`?"));
			self.error(&path.join("default_level"), format!("No level has the key `{key}`."), fix);
		}
	}

	fn levels(&mut self, path: &FieldPath, levels: &[PresetLevelSection], file: &ConfigFile) {
		let mut keys = HashSet::with_capacity(levels.len());
		for (index, level) in levels.iter().enumerate() {
			let path = path.join(index);
			if !is_valid_level_key(&level.key) {
				self.error(
					&path.join("key"),
					"This cannot be the key of a level.",
					"Use lowercase letters, digits and `-`, starting and ending with a letter or digit.",
				);
			} else if !keys.insert(level.key.as_str()) {
				self.error(&path.join("key"), "Another level has the same key.", "Give each level its own `key`.");
			}
			self.model_reference(&path.join("model"), &level.model, &file.providers);
		}
	}

	/// Checks the name of a tool. Which tools an MCP server has is only known when it answers.
	fn tool_reference(&mut self, path: &FieldPath, tool: &str, file: &ConfigFile) {
		if let Some((server, tool)) = tool.split_once('/') {
			if server.is_empty() || tool.is_empty() {
				self.error(path, "This is not a tool.", format!("Write it as `<server>/<tool>`, or `<server>/{ALL_TOOLS}` for all tools of the server."));
			} else if !file.mcp_servers.contains_key(server) {
				let fix = closest(server, file.mcp_servers.keys().map(String::as_str)).map_or_else(
					|| "Add it under `mcp_servers`, or make sure a server with this name exists in the settings pages.".to_owned(),
					|suggestion| format!("Did you mean `{suggestion}/{tool}`?"),
				);
				self.add(path, Finding::warning("unknown_mcp_server", format!("The MCP server `{server}` is not in this file."), fix));
			}
			return;
		}
		if file.tools.has(tool) {
			return;
		}
		let known = BUILTIN_TOOLS.iter().map(|(key, _)| *key).chain(file.tools.http.keys().map(String::as_str)).chain(file.mcp_servers.keys().map(String::as_str));
		let fix = match closest(tool, known) {
			Some(server) if file.mcp_servers.contains_key(server) => format!("Write `{server}/{ALL_TOOLS}` for all tools of the MCP server `{server}`."),
			Some(suggestion) if suggestion != tool => format!("Did you mean `{suggestion}`?"),
			_ => "Add it under `tools`, or make sure a tool with this name exists in the settings pages.".to_owned(),
		};
		self.add(path, Finding::warning("unknown_tool", format!("The tool `{tool}` is not in this file."), fix));
	}
}

fn resolved_preset(section: &PresetSection, base: SavePresetRequest) -> ResolvedPreset {
	let levels = section.levels.as_deref().unwrap_or_default();
	let preset = SavePresetRequest {
		levels: levels
			.iter()
			.map(|level| PresetLevel {
				key: level.key.clone(),
				label: given(level.label.as_ref()),
				hint: given(level.hint.as_ref()),
				model_id: Uuid::nil(),
				reasoning: PresetReasoning {
					effort: level.reasoning_effort.clone(),
					budget_tokens: level.reasoning_budget_tokens,
				},
			})
			.collect(),
		default_level: section.default_level.clone().or_else(|| levels.first().map(|level| level.key.clone())),
		tools_locked: section.tools_locked,
		starters: section.starters.iter().filter_map(|starter| given(Some(starter))).collect(),
		subagent: section.subagent,
		mode: Some(PresetMode::Standard),
		..base
	};
	ResolvedPreset {
		preset,
		teams: section.teams.clone(),
		wanted: WantedPreset {
			model: section.model.clone(),
			levels: levels.iter().map(|level| (level.key.clone(), level.model.clone())).collect(),
			tools: section.tools.clone(),
			knowledge: section.knowledge.clone(),
		},
	}
}

fn resolved_arena(section: &ArenaSection, base: SavePresetRequest) -> ResolvedPreset {
	let keys = (1..=section.models.len()).map(|number| format!("m{number}"));
	let levels: Vec<PresetLevel> = keys
		.clone()
		.map(|key| PresetLevel {
			key,
			label: None,
			hint: None,
			model_id: Uuid::nil(),
			reasoning: PresetReasoning::default(),
		})
		.collect();
	let preset = SavePresetRequest {
		default_level: levels.first().map(|level| level.key.clone()),
		levels,
		mode: Some(PresetMode::Arena),
		arena: Some(PresetArena {
			stream_responses: section.stream_responses,
			show_reasoning: section.show_reasoning,
		}),
		..base
	};
	ResolvedPreset {
		preset,
		teams: section.teams.clone(),
		wanted: WantedPreset {
			levels: keys.zip(section.models.iter().cloned()).collect(),
			..WantedPreset::default()
		},
	}
}

fn sampling(parameters: &ModelParameters) -> PresetSampling {
	let single = |value: Option<f64>| value.map(|value| value as f32);
	PresetSampling {
		temperature: single(parameters.temperature),
		top_p: single(parameters.top_p),
		top_k: parameters.top_k,
		max_tokens: parameters.max_tokens,
		frequency_penalty: single(parameters.frequency_penalty),
		presence_penalty: single(parameters.presence_penalty),
		seed: parameters.seed,
		stop: parameters.stop.clone().filter(|stop| !stop.is_empty()),
		logprobs: parameters.logprobs,
		top_logprobs: parameters.top_logprobs,
		parallel_tool_calls: parameters.parallel_tool_calls,
	}
}
