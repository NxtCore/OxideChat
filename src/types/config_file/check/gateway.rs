use super::Checker;
use crate::types::config_file::gateway::{GatewayModelSection, GatewaySection, TeamGatewaySection, WantedTarget};
use crate::types::config_file::problem::FieldPath;
use crate::types::config_file::provider::ProviderSection;
use crate::types::gateway::{GatewayKeyRuleRequest, GatewayRouteClass, GatewayRuleMetric, ManagedTeamGateway};
use crate::types::{ManagedGatewayModel, valid_gateway_model_name};
use std::collections::{BTreeMap, HashMap, HashSet};

const NAME_FIX: &str = "Use up to 200 characters without spaces, not starting with `presets/`.";

/// A gateway model of the file and the models that serve it.
#[derive(Debug)]
pub struct ResolvedGatewayModel {
	pub model: ManagedGatewayModel,
	pub targets: Vec<WantedTarget>,
}

/// The gateway section of the file.
#[derive(Debug, Default)]
pub struct ResolvedGateway {
	pub models: BTreeMap<String, ResolvedGatewayModel>,
	/// The model each alias stands for.
	pub aliases: BTreeMap<String, String>,
}

impl Checker<'_> {
	pub(super) fn gateway(&mut self, path: &FieldPath, gateway: &GatewaySection, providers: &BTreeMap<String, ProviderSection>) -> ResolvedGateway {
		let models_path = path.join("models");
		let aliases_path = path.join("aliases");
		let mut names = HashMap::new();
		let mut models = BTreeMap::new();
		for (key, model) in &gateway.models {
			let path = models_path.join(key.as_str());
			self.key(&path, key);
			let name_path = if model.name.is_some() { path.join("name") } else { path.clone() };
			self.gateway_name(&name_path, model.name.as_deref().unwrap_or(key), &mut names);
			for (index, alias) in model.aliases.iter().enumerate() {
				self.gateway_name(&path.join("aliases").join(index), alias, &mut names);
			}
			let targets = self.gateway_targets(&path.join("targets"), model, providers);
			models.insert(key.clone(), resolved_gateway_model(key, model, targets));
		}
		for (alias, model) in &gateway.aliases {
			let path = aliases_path.join(alias.as_str());
			self.gateway_name(&path, alias, &mut names);
			self.model_reference(&path, model, providers);
		}
		ResolvedGateway {
			models,
			aliases: gateway.aliases.clone(),
		}
	}

	/// Checks a name clients can use; each may only be used once, in upper or lower case.
	fn gateway_name(&mut self, path: &FieldPath, name: &str, names: &mut HashMap<String, String>) {
		if !valid_gateway_model_name(name) {
			self.error(path, "The name is not allowed.", NAME_FIX);
			return;
		}
		if let Some(other) = names.insert(name.to_lowercase(), path.to_string()) {
			self.error(path, format!("`{other}` already uses the name `{name}`."), "Use each name and alias of the gateway only once.");
		}
	}

	fn gateway_targets(&mut self, path: &FieldPath, model: &GatewayModelSection, providers: &BTreeMap<String, ProviderSection>) -> Vec<WantedTarget> {
		let mut models = HashSet::with_capacity(model.targets.len());
		let mut targets: Vec<WantedTarget> = Vec::with_capacity(model.targets.len());
		for (index, target) in model.targets.iter().enumerate() {
			let path = path.join(index);
			self.model_reference(&path.join("model"), &target.model, providers);
			if !models.insert(target.model.as_str()) {
				self.error(&path.join("model"), "The model is listed twice.", "Remove one of them.");
			}
			let above = targets.last().map(|above| above.priority);
			let priority = target.priority.unwrap_or_else(|| above.map_or(0, |above| above + 1));
			if above.is_some_and(|above| priority < above) {
				self.error(
					&path.join("priority"),
					"The priority is lower than the one of the target above.",
					"List the targets in the order they are asked, with the lowest priority first.",
				);
			}
			targets.push(WantedTarget {
				model: target.model.clone(),
				priority,
				weight: target.weight,
			});
		}
		targets
	}

	pub(super) fn team_gateway(&mut self, path: &FieldPath, gateway: &TeamGatewaySection) {
		let mut periods = HashSet::with_capacity(gateway.limits.len());
		for (index, limit) in gateway.limits.iter().enumerate() {
			let path = path.join("limits").join(index);
			if limit.route_class == GatewayRouteClass::Utility && limit.metric == GatewayRuleMetric::Tokens {
				self.error(&path.join("metric"), "Utility requests use no tokens.", "Use `metric: requests`, or `route_class: inference`.");
			}
			if !periods.insert((limit.route_class, limit.metric, limit.refill_period_seconds)) {
				self.error(
					&path,
					"Another limit has the same `route_class`, `metric` and `refill_period_seconds`.",
					"Remove one of them or give it another period.",
				);
			}
		}
	}
}

fn resolved_gateway_model(key: &str, model: &GatewayModelSection, targets: Vec<WantedTarget>) -> ResolvedGatewayModel {
	ResolvedGatewayModel {
		model: ManagedGatewayModel {
			name: model.name.as_deref().unwrap_or(key).to_owned(),
			aliases: model.aliases.clone(),
			enabled: model.enabled,
			retries: model.retries,
			first_chunk_timeout_ms: model.first_chunk_timeout_ms,
		},
		targets,
	}
}

pub(super) fn resolved_team_gateway(gateway: &TeamGatewaySection) -> ManagedTeamGateway {
	ManagedTeamGateway {
		enabled: gateway.enabled,
		max_concurrent_requests: gateway.max_concurrent_requests,
		rules: gateway
			.limits
			.iter()
			.map(|limit| GatewayKeyRuleRequest {
				route_class: limit.route_class,
				metric: limit.metric,
				capacity: limit.capacity,
				refill_period_seconds: limit.refill_period_seconds,
			})
			.collect(),
	}
}
