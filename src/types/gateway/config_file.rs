use super::admin_teams::{replace_rules, stored_rules};
use super::keys_repository::RuleColumns;
use super::{GatewayAdminError, GatewayAdminTeamResponse, GatewayKeyRuleRequest};
use crate::types::config_file::ConfigFileEntries;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

/// What the API keys of a team may do, as the configuration file describes it.
#[derive(Debug)]
pub struct ManagedTeamGateway {
	pub enabled: bool,
	pub max_concurrent_requests: Option<i32>,
	pub rules: Vec<GatewayKeyRuleRequest>,
}

impl GatewayAdminTeamResponse {
	/// Stores what the configuration file sets for the API keys of the team and returns whether something changed.
	///
	/// # Errors
	/// Returns an error for a rule that cannot be enforced, and database errors.
	pub async fn store_managed(tx: &mut Transaction<'_, Postgres>, team_id: &Uuid, gateway: &ManagedTeamGateway) -> Result<bool, GatewayAdminError> {
		let columns = RuleColumns::validated(&gateway.rules)?;
		let (enabled, concurrency): (bool, Option<i32>) = sqlx::query_as("SELECT gateway_enabled, gateway_max_concurrent_requests FROM teams WHERE id = $1 FOR UPDATE")
			.bind(team_id)
			.fetch_one(&mut **tx)
			.await?;
		let same_team = (enabled, concurrency) == (gateway.enabled, gateway.max_concurrent_requests);
		if !same_team {
			sqlx::query("UPDATE teams SET gateway_enabled = $2, gateway_max_concurrent_requests = $3, updated_at = NOW() WHERE id = $1")
				.bind(team_id)
				.bind(gateway.enabled)
				.bind(gateway.max_concurrent_requests)
				.execute(&mut **tx)
				.await?;
		}
		let same_rules = columns.are_stored(&stored_rules(tx, team_id).await?);
		if !same_rules {
			replace_rules(tx, team_id, &columns).await?;
		}
		Ok(!(same_team && same_rules))
	}
}

/// Refuses a change while the configuration file sets what the API keys of the team may do.
pub(super) async fn check_not_in_file(tx: &mut Transaction<'_, Postgres>, team_id: &Uuid) -> Result<(), GatewayAdminError> {
	if ConfigFileEntries::team_gateways(&mut **tx).await?.contains(team_id) {
		return Err(GatewayAdminError::ManagedByConfigFile);
	}
	Ok(())
}
