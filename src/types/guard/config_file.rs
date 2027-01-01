//! Guard rules that the configuration file sets.

use super::rows::GuardRuleRow;
use super::{GuardAction, GuardCheck, GuardError, GuardOnError, GuardRule, GuardRuleInput, GuardSource};
use crate::types::ManagedTargets;
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::types::flow::{DecisionPolicy, FLOW_VERSION, FlowEdge, FlowGraph, FlowNode, FlowOutcome};
use sqlx::types::Json;
use sqlx::{PgConnection, PgExecutor, Postgres, Transaction};
use uuid::Uuid;

const CHECK: &str = "check";
const MATCH: &str = "match";
const NO_MATCH: &str = "no_match";
const ERROR: &str = "error";

/// The models of a rule, as far as they exist: the one that checks and those that requests are rerouted to.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct GuardModels {
	pub check: Option<Uuid>,
	pub on_match: Option<Uuid>,
	pub on_error: Option<Uuid>,
}

impl GuardModels {
	fn of(flow: &FlowGraph) -> Self {
		let Ok(check) = GuardCheck::of(flow) else {
			return Self::default();
		};
		Self {
			check: Some(check.model_id),
			on_match: match check.action {
				GuardAction::Reroute { model_id } => Some(model_id),
				_ => None,
			},
			on_error: match check.on_error {
				GuardOnError::Reroute(model_id) => Some(model_id),
				_ => None,
			},
		}
	}

	/// Puts the models that are known into a flow of [`managed_flow`] and leaves its other ones as they are.
	fn place_in(&self, flow: &mut FlowGraph) {
		for node in &mut flow.nodes {
			let (known, model_id) = match node {
				FlowNode::Decision { model_id, .. } => (self.check, model_id),
				FlowNode::Route { id, model_id } if id == MATCH => (self.on_match, model_id),
				FlowNode::Route { model_id, .. } => (self.on_error, model_id),
				_ => continue,
			};
			*model_id = known.unwrap_or(*model_id);
		}
	}
}

/// What a rule of the file checks, and the steps after a match and a failed check.
#[derive(Debug)]
pub struct ManagedCheck {
	pub policy: DecisionPolicy,
	pub threshold: f64,
	pub timeout_ms: i32,
	pub context_messages: u8,
	pub on_match: GuardAction,
	pub show_reason: bool,
	pub on_error: GuardOnError,
}

/// The flow of a rule of the file. No model is known for its check yet.
#[must_use]
pub fn managed_flow(check: ManagedCheck) -> FlowGraph {
	let id = |id: &str| id.to_owned();
	let on_match = match check.on_match {
		GuardAction::Block { message } => FlowNode::Block {
			id: id(MATCH),
			message,
			show_reason: check.show_reason,
		},
		GuardAction::LogOnly => FlowNode::Log { id: id(MATCH) },
		GuardAction::Reroute { model_id } => FlowNode::Route { id: id(MATCH), model_id },
	};
	let on_error = match check.on_error {
		GuardOnError::Block(message) => FlowNode::Block {
			id: id(ERROR),
			message,
			show_reason: true,
		},
		GuardOnError::Allow => FlowNode::Pass { id: id(ERROR) },
		GuardOnError::Reroute(model_id) => FlowNode::Route { id: id(ERROR), model_id },
	};
	let decision = FlowNode::Decision {
		id: id(CHECK),
		model_id: Uuid::nil(),
		policy: check.policy,
		threshold: check.threshold,
		timeout_ms: check.timeout_ms,
		context_messages: check.context_messages,
	};
	let edge = |to: &str, on: FlowOutcome| FlowEdge { from: id(CHECK), to: id(to), on };
	FlowGraph {
		v: FLOW_VERSION,
		nodes: vec![decision, on_match, FlowNode::Pass { id: id(NO_MATCH) }, on_error],
		edges: vec![edge(MATCH, FlowOutcome::Match), edge(NO_MATCH, FlowOutcome::NoMatch), edge(ERROR, FlowOutcome::Error)],
	}
}

impl GuardRuleInput {
	/// The rule with the models that `stored` has, until those of the file are looked up.
	#[must_use]
	pub fn with_models_of(mut self, stored: &GuardRule) -> Self {
		GuardModels::of(&stored.flow).place_in(&mut self.flow);
		self
	}
}

impl GuardRule {
	/// Whether the rule already is what the file describes.
	#[must_use]
	pub fn matches(&self, wanted: &GuardRuleInput) -> bool {
		self.name == wanted.name
			&& self.description == wanted.description
			&& self.enabled == wanted.enabled
			&& self.mode == wanted.mode
			&& self.priority == wanted.priority
			&& self.flow.0 == wanted.flow
			&& self.applies_to == wanted.applies_to
	}

	/// Every rule, locked against changes.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn lock_all(tx: &mut Transaction<'_, Postgres>) -> Result<Vec<Self>, sqlx::Error> {
		sqlx::query("SELECT 1 FROM guard_rules FOR UPDATE").execute(&mut **tx).await?;
		Self::load_all(&mut **tx).await
	}

	/// Every rule.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn load_all(executor: impl PgExecutor<'_>) -> Result<Vec<Self>, sqlx::Error> {
		let rows: Vec<GuardRuleRow> = sqlx::query_as("SELECT * FROM guard_rules ORDER BY created_at, id").fetch_all(executor).await?;
		Ok(rows.into_iter().map(Into::into).collect())
	}

	/// Creates the rule, or makes the one with `id` what `wanted` describes. Whom it applies to follows in
	/// [`Self::store_managed_targets`].
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, id: Option<&Uuid>, wanted: &GuardRuleInput) -> Result<Uuid, sqlx::Error> {
		let sources: Vec<&str> = wanted.applies_to.iter().map(|source| source.as_str()).collect();
		sqlx::query_scalar(
			r"
			INSERT INTO guard_rules (id, name, description, enabled, mode, priority, flow, applies_to)
			VALUES (COALESCE($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8)
			ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, description = EXCLUDED.description, enabled = EXCLUDED.enabled, mode = EXCLUDED.mode,
				priority = EXCLUDED.priority, flow = EXCLUDED.flow, applies_to = EXCLUDED.applies_to, version = guard_rules.version + 1, updated_at = NOW()
			RETURNING id
			",
		)
		.bind(id)
		.bind(&wanted.name)
		.bind(&wanted.description)
		.bind(wanted.enabled)
		.bind(wanted.mode)
		.bind(wanted.priority)
		.bind(Json(&wanted.flow))
		.bind(sources)
		.fetch_one(&mut **tx)
		.await
	}

	/// Gives a rule of the file the models that are known, and returns whether that changed something. A model that is not
	/// known yet leaves the stored one in place.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_models(tx: &mut Transaction<'_, Postgres>, id: &Uuid, models: &GuardModels) -> Result<bool, sqlx::Error> {
		let row: GuardRuleRow = sqlx::query_as("SELECT * FROM guard_rules WHERE id = $1 FOR UPDATE").bind(id).fetch_one(&mut **tx).await?;
		let rule = Self::from(row);
		let mut flow = rule.flow.0.clone();
		models.place_in(&mut flow);
		if flow == rule.flow.0 {
			return Ok(false);
		}
		sqlx::query("UPDATE guard_rules SET flow = $2, version = version + 1, updated_at = NOW() WHERE id = $1")
			.bind(id)
			.bind(Json(&flow))
			.execute(&mut **tx)
			.await?;
		Ok(true)
	}

	/// Applies a rule of the file to exactly these targets, and returns whether that changed something. Without any, it
	/// applies to nobody unless the file names none.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed_targets(tx: &mut Transaction<'_, Postgres>, id: &Uuid, targets: &ManagedTargets) -> Result<bool, sqlx::Error> {
		let is_for_all = targets.everyone && !targets.is_scoped;
		let targets: Vec<(Option<Uuid>, Option<Uuid>, Option<Uuid>)> = is_for_all
			.then_some((None, None, None))
			.into_iter()
			.chain(targets.team_ids.iter().map(|id| (Some(*id), None, None)))
			.chain(targets.model_ids.iter().map(|id| (None, Some(*id), None)))
			.chain(targets.preset_ids.iter().map(|id| (None, None, Some(*id))))
			.collect();
		let (mut teams, mut models, mut presets) = (Vec::with_capacity(targets.len()), Vec::with_capacity(targets.len()), Vec::with_capacity(targets.len()));
		for (team, model, preset) in targets {
			teams.push(team);
			models.push(model);
			presets.push(preset);
		}
		let is_same: bool = sqlx::query_scalar(
			r"
			WITH wanted AS (SELECT * FROM UNNEST($2::uuid[], $3::uuid[], $4::uuid[]) AS target(team_id, model_id, preset_id)),
			stored AS (SELECT team_id, model_id, preset_id, user_id, api_key_id FROM guard_rule_assignments WHERE rule_id = $1)
			SELECT NOT EXISTS (SELECT team_id, model_id, preset_id, NULL::uuid, NULL::uuid FROM wanted EXCEPT SELECT * FROM stored)
				AND NOT EXISTS (SELECT * FROM stored EXCEPT SELECT team_id, model_id, preset_id, NULL::uuid, NULL::uuid FROM wanted)
			",
		)
		.bind(id)
		.bind(&teams)
		.bind(&models)
		.bind(&presets)
		.fetch_one(&mut **tx)
		.await?;
		if is_same {
			return Ok(false);
		}
		sqlx::query("DELETE FROM guard_rule_assignments WHERE rule_id = $1").bind(id).execute(&mut **tx).await?;
		sqlx::query("INSERT INTO guard_rule_assignments (rule_id, team_id, model_id, preset_id) SELECT $1, * FROM UNNEST($2::uuid[], $3::uuid[], $4::uuid[])")
			.bind(id)
			.bind(teams)
			.bind(models)
			.bind(presets)
			.execute(&mut **tx)
			.await?;
		Ok(true)
	}

	/// Turns the rule off.
	///
	/// # Errors
	/// Returns a database error when the write fails.
	pub async fn disable(tx: &mut Transaction<'_, Postgres>, id: &Uuid) -> Result<(), sqlx::Error> {
		sqlx::query("UPDATE guard_rules SET enabled = false, version = version + 1, updated_at = NOW() WHERE id = $1 AND enabled")
			.bind(id)
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	/// Refuses a change while the configuration file sets the rule.
	pub(super) async fn check_not_in_file(connection: &mut PgConnection, id: &Uuid) -> Result<(), GuardError> {
		if ConfigFileEntries::manages(connection, EntityKind::Guardrail, &[*id]).await? {
			return Err(GuardError::ManagedByConfigFile);
		}
		Ok(())
	}
}

/// The sources in the order they are stored in, each once.
#[must_use]
pub fn ordered_sources(sources: &[GuardSource]) -> Vec<GuardSource> {
	[GuardSource::WebChat, GuardSource::Gateway].into_iter().filter(|source| sources.contains(source)).collect()
}
