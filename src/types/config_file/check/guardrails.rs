use super::tools::given;
use super::{Checker, MAX_NAME_LEN};
use crate::types::config_file::ConfigFile;
use crate::types::config_file::guardrails::{ErrorAction, GuardrailCheck, GuardrailSection, GuardrailTargets, MatchAction, WantedGuardrail, WantedTargets};
use crate::types::config_file::problem::{FieldPath, Finding, closest};
use crate::types::flow::{DecisionPolicy, NONE_CATEGORY};
use crate::types::guard::{GuardAction, GuardOnError, GuardRuleInput, ManagedCheck, managed_flow, ordered_sources};
use std::collections::BTreeMap;
use uuid::Uuid;

/// A guardrail of the file. Its models and what it applies to are apart, since they may not exist yet.
#[derive(Debug)]
pub struct ResolvedGuardrail {
	pub rule: GuardRuleInput,
	pub wanted: WantedGuardrail,
}

/// What a step after the check sets besides its action.
struct Step<'a> {
	action: &'a str,
	has_message: bool,
	model: Option<&'a String>,
}

impl Checker<'_> {
	pub(super) fn guardrails(&mut self, path: &FieldPath, file: &ConfigFile) -> BTreeMap<String, ResolvedGuardrail> {
		let sections = &file.guardrails;
		self.names(path, "guardrail", MAX_NAME_LEN, sections.iter().map(|(key, guardrail)| (key.as_str(), guardrail.name.as_deref())));
		sections
			.iter()
			.filter_map(|(key, section)| Some((key.clone(), self.guardrail(&path.join(key.as_str()), key, section, file)?)))
			.collect()
	}

	fn guardrail(&mut self, path: &FieldPath, key: &str, section: &GuardrailSection, file: &ConfigFile) -> Option<ResolvedGuardrail> {
		self.key(path, key);
		let on_match = Step {
			action: match section.on_match.action {
				MatchAction::Block => "block",
				MatchAction::Log => "log",
				MatchAction::Reroute => "reroute",
			},
			has_message: section.on_match.message.is_some(),
			model: section.on_match.model.as_ref(),
		};
		let on_error = Step {
			action: match section.on_error.action {
				ErrorAction::Block => "block",
				ErrorAction::Allow => "allow",
				ErrorAction::Reroute => "reroute",
			},
			has_message: section.on_error.message.is_some(),
			model: section.on_error.model.as_ref(),
		};
		self.guard_step(&path.join("on_match"), &on_match, file);
		self.guard_step(&path.join("on_error"), &on_error, file);
		if let Some(targets) = &section.applies_to {
			self.guard_targets(&path.join("applies_to"), targets, file);
		}
		let check = section.check.as_ref()?;
		self.guard_check(&path.join("check"), check, file);
		if self.is_broken(path) {
			return None;
		}
		let resolved = resolved_guardrail(key, section, check);
		if let Err(error) = resolved.rule.validate_shape() {
			self.error(path, format!("The guardrail cannot be used: {error}."), "Compare its fields with the documentation.");
		}
		Some(resolved)
	}

	fn guard_check(&mut self, path: &FieldPath, check: &GuardrailCheck, file: &ConfigFile) {
		self.model_reference(&path.join("model"), &check.model, &file.providers);
		if check.policy.trim().is_empty() {
			self.error(&path.join("policy"), "The policy is empty.", "Describe which prompts match, such as `Passwords and access keys`.");
		}
		for (index, category) in check.categories.iter().enumerate() {
			if category.trim().eq_ignore_ascii_case(NONE_CATEGORY) {
				self.error(
					&path.join("categories").join(index),
					format!("A category cannot be named `{NONE_CATEGORY}`."),
					"Remove it. The model already has an answer for prompts that match no category.",
				);
			}
		}
	}

	fn guard_step(&mut self, path: &FieldPath, step: &Step<'_>, file: &ConfigFile) {
		let model_path = path.join("model");
		match step.model {
			Some(model) if step.action == "reroute" => self.model_reference(&model_path, model, &file.providers),
			Some(_) => self.has_no_effect(&model_path, "model", step.action),
			None if step.action == "reroute" && !self.is_broken(&model_path) => {
				self.error(path, "The model that answers instead is missing.", "Add `model`, written as `<provider>/<model>`.");
			}
			None => {}
		}
		if step.has_message && step.action != "block" {
			self.has_no_effect(&path.join("message"), "message", step.action);
		}
	}

	fn has_no_effect(&mut self, path: &FieldPath, field: &str, action: &str) {
		let message = format!("The {field} has no effect with `action: {action}`.");
		self.add(path, Finding::warning("ignored", message, "Remove it or choose another action."));
	}

	fn guard_targets(&mut self, path: &FieldPath, targets: &GuardrailTargets, file: &ConfigFile) {
		let is_empty = targets.teams.is_empty() && targets.models.is_empty() && targets.presets.is_empty();
		if is_empty && !self.is_broken(path) {
			self.error(path, "The guardrail applies to nothing.", "Name teams, models or presets, or remove `applies_to` to check everyone.");
		}
		self.teams_and_models(path, &targets.teams, &targets.models, file);
		for (index, preset) in targets.presets.iter().enumerate() {
			self.preset_reference(&path.join("presets").join(index), preset, file, false);
		}
	}

	pub(super) fn teams_and_models(&mut self, path: &FieldPath, teams: &[String], models: &[String], file: &ConfigFile) {
		for (index, team) in teams.iter().enumerate() {
			self.team_reference(&path.join("teams").join(index), team, &file.teams);
		}
		for (index, model) in models.iter().enumerate() {
			self.model_reference(&path.join("models").join(index), model, &file.providers);
		}
	}

	pub(super) fn preset_reference(&mut self, path: &FieldPath, preset: &str, file: &ConfigFile, with_arenas: bool) {
		if file.presets.contains_key(preset) || (with_arenas && file.arenas.contains_key(preset)) {
			return;
		}
		if file.arenas.contains_key(preset) {
			self.error(path, format!("`{preset}` is an arena."), "Name its models under `models` instead.");
			return;
		}
		let arenas = file.arenas.keys().filter(|_| with_arenas);
		let fix = closest(preset, file.presets.keys().chain(arenas).map(String::as_str)).map_or_else(
			|| "Add it under `presets`, or make sure a shared preset with this ID exists in the settings pages.".to_owned(),
			|suggestion| format!("Did you mean `{suggestion}`?"),
		);
		self.add(path, Finding::warning("unknown_preset", format!("The preset `{preset}` is not in this file."), fix));
	}
}

fn resolved_guardrail(key: &str, section: &GuardrailSection, check: &GuardrailCheck) -> ResolvedGuardrail {
	let on_match = match section.on_match.action {
		MatchAction::Block => GuardAction::Block {
			message: given(section.on_match.message.as_ref()),
		},
		MatchAction::Log => GuardAction::LogOnly,
		MatchAction::Reroute => GuardAction::Reroute { model_id: Uuid::nil() },
	};
	let on_error = match section.on_error.action {
		ErrorAction::Block => GuardOnError::Block(given(section.on_error.message.as_ref())),
		ErrorAction::Allow => GuardOnError::Allow,
		ErrorAction::Reroute => GuardOnError::Reroute(Uuid::nil()),
	};
	let flow = managed_flow(ManagedCheck {
		policy: DecisionPolicy {
			description: check.policy.trim().to_owned(),
			positive_examples: texts(&check.matches),
			negative_examples: texts(&check.ignores),
			categories: texts(&check.categories),
		},
		threshold: check.threshold,
		timeout_ms: check.timeout_ms,
		context_messages: check.context_messages,
		on_match,
		show_reason: section.on_match.show_reason,
		on_error,
	});
	let targets = section.applies_to.as_ref().map(|targets| WantedTargets {
		teams: targets.teams.clone(),
		models: targets.models.clone(),
		presets: targets.presets.clone(),
		..WantedTargets::default()
	});
	ResolvedGuardrail {
		rule: GuardRuleInput {
			name: section.name.as_deref().unwrap_or(key).trim().to_owned(),
			description: given(section.description.as_ref()),
			enabled: section.enabled,
			mode: section.mode,
			priority: section.priority,
			flow,
			applies_to: ordered_sources(&section.sources),
			version: None,
		},
		wanted: WantedGuardrail {
			check: check.model.clone(),
			on_match: section.on_match.model.clone().filter(|_| section.on_match.action == MatchAction::Reroute),
			on_error: section.on_error.model.clone().filter(|_| section.on_error.action == ErrorAction::Reroute),
			targets: targets.unwrap_or_default(),
		},
	}
}

fn texts(texts: &[String]) -> Vec<String> {
	texts.iter().filter_map(|text| given(Some(text))).collect()
}
