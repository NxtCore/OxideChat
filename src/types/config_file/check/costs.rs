use super::Checker;
use crate::types::ManagedBudget;
use crate::types::config_file::access::TeamSection;
use crate::types::config_file::costs::{BudgetSection, ModelSection};
use crate::types::config_file::matcher::same_name;
use crate::types::config_file::problem::FieldPath;
use crate::types::config_file::provider::ProviderSection;
use crate::types::models::{PriceRates, PriceSheet, PriceSheetError};
use std::collections::{BTreeMap, HashMap};

const MAX_BUDGET_NAME_LEN: usize = 120;
/// Decimal places of a stored amount.
const AMOUNT_SCALE: u32 = 4;

/// A budget of the file and the teams it applies to.
#[derive(Debug)]
pub struct ResolvedBudget {
	pub budget: ManagedBudget,
	pub teams: Vec<String>,
}

impl Checker<'_> {
	pub(super) fn budgets(&mut self, path: &FieldPath, budgets: &BTreeMap<String, BudgetSection>, teams: &BTreeMap<String, TeamSection>) -> BTreeMap<String, ResolvedBudget> {
		self.names(path, "budget", MAX_BUDGET_NAME_LEN, budgets.iter().map(|(key, budget)| (key.as_str(), budget.name.as_deref())));
		let mut resolved = BTreeMap::new();
		let mut limited: HashMap<(&str, String), &str> = HashMap::new();
		for (key, budget) in budgets {
			let path = path.join(key.as_str());
			self.key(&path, key);
			for (index, team) in budget.teams.iter().enumerate() {
				let path = path.join("teams").join(index);
				self.team_reference(&path, team, teams);
				if let Some(other) = limited.insert((budget.kind.as_str(), team_key(team, teams)), key) {
					self.error(
						&path,
						format!("The budget `{other}` already applies to this team, and a team has at most one budget of the kind `{}`.", budget.kind),
						"Remove the team from one of them.",
					);
				}
			}
			if let Some(budget) = resolved_budget(key, budget) {
				resolved.insert(key.clone(), budget);
			}
		}
		resolved
	}

	pub(super) fn model_sections(
		&mut self,
		path: &FieldPath,
		models: &BTreeMap<String, ModelSection>,
		providers: &BTreeMap<String, ProviderSection>,
	) -> BTreeMap<String, ModelSection> {
		for (key, model) in models {
			let path = path.join(key.as_str());
			self.model_reference(&path, key, providers);
			if model.name.as_deref().is_some_and(|name| name.trim().is_empty()) {
				self.error(&path.join("name"), "The name is empty.", "Enter a name, or remove it to keep the current one.");
			}
			if let Some(Err(error)) = model.price.as_ref().map(check_price) {
				self.error(&path.join("price"), format!("The price is not valid: {error}."), "Compare it with the documentation of prices.");
			}
		}
		models.clone()
	}
}

/// Whether a price could be billed with. Only the server knows the usual price of a model, so its `input` and `output`
/// may be missing here.
fn check_price(price: &PriceSheet) -> Result<(), PriceSheetError> {
	let any = PriceSheet {
		rates: PriceRates {
			input: Some(0.0),
			output: Some(0.0),
			..PriceRates::default()
		},
		..PriceSheet::default()
	};
	price.clone().normalized().validate(Some(&any))
}

/// The key of the team, or its name in lowercase when the file does not have it.
fn team_key(team: &str, teams: &BTreeMap<String, TeamSection>) -> String {
	if teams.contains_key(team) {
		return team.to_owned();
	}
	let named = teams.iter().find(|(key, section)| same_name(section.name.as_deref().unwrap_or(key), team));
	named.map_or_else(|| team.trim().to_lowercase(), |(key, _)| key.clone())
}

fn resolved_budget(key: &str, budget: &BudgetSection) -> Option<ResolvedBudget> {
	Some(ResolvedBudget {
		budget: ManagedBudget {
			name: budget.name.as_deref().unwrap_or(key).trim().to_owned(),
			description: budget.description.as_deref().map(str::trim).filter(|text| !text.is_empty()).map(str::to_owned),
			amount: budget.amount?.round_dp(AMOUNT_SCALE),
			kind: budget.kind.clone(),
			interval: budget.interval.clone(),
			reset_strategy: budget.reset_strategy.clone(),
			on_exceed: budget.on_exceed.clone(),
			is_enabled: budget.enabled,
		},
		teams: budget.teams.clone(),
	})
}
