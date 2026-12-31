use super::{Applied, ApplyError, Changes, ReferenceChanges};
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{ConfigFileEntries, EntityKind, ManagedEntity};
use crate::types::config_file::matcher::Matcher;
use crate::types::{GatewayAdminTeamResponse, ManagedTeam, Team, is_unique_violation};
use sqlx::{Postgres, Transaction};

impl ResolvedConfig {
	/// Creates and updates the teams of the file; what they may use follows in [`store_access`], once their entries exist.
	/// A team that SCIM manages keeps the name of its group.
	pub(super) async fn apply_teams(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let stored = Team::lock_all(tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::Team, &stored, &self.teams).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.teams.len());
		for (key, resolved) in &self.teams {
			let wanted = &resolved.team;
			let known = matcher.find(key, &wanted.name);
			changes.adopt(&wanted.name, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(team, _)| team);
			let scim_name = match known {
				Some(team) if team.name != wanted.name && Team::manager(&mut **tx, &team.id).await?.is_some() => Some(team.name.as_str()),
				_ => None,
			};
			let name = scim_name.unwrap_or(&wanted.name);
			let id = match known {
				Some(team) if matches(team, name, wanted) => team.id,
				_ => {
					let list = if known.is_some() { &mut changes.updated } else { &mut changes.created };
					list.push(wanted.name.clone());
					let stored = Team::store_managed(tx, known.map(|team| &team.id), name, wanted).await;
					stored.map_err(|error| if is_unique_violation(&error) { ApplyError::TeamName(key.clone()) } else { error.into() })?
				}
			};
			if let Some(gateway) = &resolved.gateway {
				let stored = GatewayAdminTeamResponse::store_managed(tx, &id, gateway).await;
				if stored.map_err(|error| ApplyError::entry(EntityKind::Team, key, error))? {
					changes.note_updated(wanted.name.clone());
				}
			}
			entities.push(ManagedEntity {
				access: Some(resolved.access.clone()),
				..ManagedEntity::new(EntityKind::Team, key, id)
			});
		}
		changes.removed.extend(matcher.removed().map(|team| team.name.clone()));
		applied.add(EntityKind::Team, changes);
		Ok(entities)
	}
}

/// Grants the teams of the file the providers and models they name, as far as these exist.
pub(super) async fn store_access(tx: &mut Transaction<'_, Postgres>) -> Result<ReferenceChanges, sqlx::Error> {
	let mut result = ReferenceChanges::default();
	for team in ConfigFileEntries::resolve_teams(tx).await? {
		if Team::store_managed_access(tx, &team.team_id, &team.provider_ids, &team.model_ids, team.default_model_id).await? {
			result.changed.push(team.key.clone());
		}
		result.unknown.extend(team.unknown.into_iter().map(|name| (format!("teams.{}", team.key), name)));
	}
	Ok(result)
}

fn matches(team: &Team, name: &str, wanted: &ManagedTeam) -> bool {
	team.name == name && team.description == wanted.description && team.allow_all_models == wanted.all_models && team.provider_routing() == wanted.provider_routing
}
