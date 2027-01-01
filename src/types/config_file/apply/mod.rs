mod providers;
mod roles;
mod sign_in;
mod teams;

use super::check::ResolvedConfig;
use super::entries::{ConfigFileEntries, EntityKind, ManagedEntity};
use super::reference::IconImage;
use super::settings::StoredSetting;
use crate::config::{Config, SettingChange};
use crate::logging::AuditLog;
use crate::types::{AppError, ICON_SOURCE, ImageError, RoleError, get_icon_image, store_image_in};
use crate::utils::encryption::EncryptionError;
use serde_json::json;
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::BTreeMap;
use uuid::Uuid;

/// Lets one server at a time apply its file, so that servers starting together do not create a provider twice.
const APPLY_ADVISORY_LOCK_ID: i64 = 0x6F78_6366_6766_696C;
const ICON_KEY: &str = "instance_icon_id";

/// Why a valid configuration file could not be applied. Nothing is changed then.
#[derive(Debug, thiserror::Error)]
pub enum ApplyError {
	#[error("the database refused a change: {0}")]
	Database(#[from] sqlx::Error),
	#[error("`{section}.{key}` could not be saved: {error}")]
	Entry { section: &'static str, key: String, error: AppError },
	#[error("`teams.{0}` could not be saved: another team already has this name. Rename or delete that team in the settings pages first")]
	TeamName(String),
	#[error("the roles could not be saved: {0}")]
	Roles(#[from] RoleError),
	#[error("a secret could not be encrypted: {0}")]
	Encryption(#[from] EncryptionError),
	#[error("the app icon could not be stored: {0}")]
	Icon(#[from] ImageError),
}

impl ApplyError {
	fn entry(kind: EntityKind, key: &str, error: impl Into<AppError>) -> Self {
		Self::Entry {
			section: kind.section(),
			key: key.to_owned(),
			error: error.into(),
		}
	}
}

/// What applying the file did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Applied {
	/// Keys in `app_config` of the settings that changed.
	pub settings: Vec<String>,
	/// What changed besides settings; a kind without changes is left out.
	pub changes: BTreeMap<EntityKind, Changes>,
	/// Names a setting or team uses that nothing is known for yet, by the setting or team.
	pub unknown: Vec<(String, String)>,
	/// Names of providers that also exist outside the file.
	pub duplicates: Vec<String>,
	/// Sign-in providers whose issuer did not tell their addresses, and why.
	pub unreachable: Vec<(String, String)>,
}

impl Applied {
	fn add(&mut self, kind: EntityKind, changes: Changes) {
		if changes != Changes::default() {
			self.changes.insert(kind, changes);
		}
	}
}

/// Names of the entries of one kind that applying the file changed.
#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct Changes {
	pub created: Vec<String>,
	pub updated: Vec<String>,
	/// Existed in the settings pages and is managed by the file now.
	pub adopted: Vec<String>,
	/// No longer in the file and left to the settings pages; providers and sign-in providers are disabled first.
	pub removed: Vec<String>,
}

impl Changes {
	fn adopt(&mut self, name: &str, adopted: bool) {
		if adopted {
			self.adopted.push(name.to_owned());
		}
	}
}

impl ResolvedConfig {
	/// Makes the installation match the file and records what the file manages, all in one transaction. What already
	/// matches is not written.
	///
	/// # Errors
	/// Returns an error when a change cannot be stored; nothing is changed then.
	pub async fn apply(&self, pool: &PgPool) -> Result<Applied, ApplyError> {
		let current_icon = current_icon(pool).await?;
		let endpoints = self.sign_in_endpoints(pool).await?;
		let mut tx = pool.begin().await?;
		lock(&mut tx).await?;

		let mut applied = Applied::default();
		let mut entities = self.apply_providers(&mut tx, &mut applied).await?;
		entities.extend(self.apply_roles(&mut tx, &mut applied).await?);
		entities.extend(self.apply_teams(&mut tx, &mut applied).await?);
		entities.extend(self.apply_sign_in(&mut tx, endpoints, &mut applied).await?);
		let values = self.store_entries(&mut tx, &entities, current_icon, &mut applied).await?;
		let access = teams::store_access(&mut tx).await?;
		applied.unknown.extend(access.unknown);
		self.note_team_access(&access.changed, &mut applied);
		let changes = Config::store_managed(&mut tx, &values).await?;
		if !changes.is_empty() || !applied.changes.is_empty() {
			audit(&mut tx, &changes, &applied.changes).await?;
		}
		tx.commit().await?;
		applied.settings = changes.into_keys().collect();
		Ok(applied)
	}

	/// Records what the file manages and returns the values of its settings, with the names in them looked up.
	async fn store_entries(
		&self,
		tx: &mut Transaction<'_, Postgres>,
		entities: &[ManagedEntity],
		current_icon: Option<(Uuid, Vec<u8>)>,
		applied: &mut Applied,
	) -> Result<BTreeMap<String, Option<String>>, ApplyError> {
		let mut settings = self.settings.clone();
		if let Some(icon) = &self.icon {
			settings.insert(ICON_KEY, store_icon(tx, icon.as_ref(), current_icon).await?);
		}
		let mut names = BTreeMap::new();
		let mut values = BTreeMap::new();
		for (key, setting) in settings {
			let (value, references) = match setting {
				StoredSetting::Text(value) => (Some(value), None),
				StoredSetting::Unset => (None, None),
				StoredSetting::References(references) => (None, Some(references)),
			};
			values.insert(key.to_owned(), value);
			names.insert(key, references);
		}
		ConfigFileEntries::replace(tx, &names, entities).await?;
		for resolved in ConfigFileEntries::resolve_settings(tx).await? {
			applied.unknown.extend(resolved.unknown.into_iter().map(|name| (resolved.key.clone(), name)));
			values.insert(resolved.key, resolved.value);
		}
		Ok(values)
	}

	/// Counts teams that only gained or lost models as updated too.
	fn note_team_access(&self, keys: &[String], applied: &mut Applied) {
		let names: Vec<String> = keys.iter().filter_map(|key| self.teams.get(key)).map(|team| team.team.name.clone()).collect();
		if names.is_empty() {
			return;
		}
		let changes = applied.changes.entry(EntityKind::Team).or_default();
		for name in names {
			if !changes.created.contains(&name) && !changes.updated.contains(&name) {
				changes.updated.push(name);
			}
		}
	}
}

/// Looks up again which models and providers the settings and teams of the file mean, after a sync may have added them.
/// Returns whether a stored setting changed.
///
/// # Errors
/// Returns a database error when a read or write fails.
pub async fn refresh_references(pool: &PgPool) -> Result<bool, sqlx::Error> {
	let mut tx = pool.begin().await?;
	lock(&mut tx).await?;
	let resolved = ConfigFileEntries::resolve_settings(&mut tx).await?;
	let settings: BTreeMap<String, Option<String>> = resolved.into_iter().map(|setting| (setting.key, setting.value)).collect();
	let settings = if settings.is_empty() { BTreeMap::new() } else { Config::store_managed(&mut tx, &settings).await? };
	let teams = teams::store_access(&mut tx).await?.changed;
	if settings.is_empty() && teams.is_empty() {
		return Ok(false);
	}
	let has_new_access = !teams.is_empty();
	let mut changes = BTreeMap::new();
	if has_new_access {
		let updated = Changes { updated: teams, ..Changes::default() };
		changes.insert(EntityKind::Team, updated);
	}
	audit(&mut tx, &settings, &changes).await?;
	tx.commit().await?;
	if has_new_access {
		crate::types::gateway::cache::invalidate_access();
	}
	Ok(!settings.is_empty())
}

/// Waits until no other server applies its file or looks up its references.
async fn lock(tx: &mut Transaction<'_, Postgres>) -> Result<(), sqlx::Error> {
	sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(APPLY_ADVISORY_LOCK_ID).execute(&mut **tx).await?;
	Ok(())
}

async fn audit(tx: &mut Transaction<'_, Postgres>, settings: &BTreeMap<String, SettingChange>, changes: &BTreeMap<EntityKind, Changes>) -> Result<(), sqlx::Error> {
	let side = |value: fn(&SettingChange) -> Option<&String>| -> BTreeMap<&String, &String> {
		settings.iter().filter_map(|(key, change)| value(change).map(|value| (key, value))).collect()
	};
	let changes: BTreeMap<&str, &Changes> = changes.iter().map(|(kind, changes)| (kind.section(), changes)).collect();
	let metadata = json!({
		"source": "config_file",
		"before": side(|change| change.before.as_ref()),
		"after": side(|change| change.after.as_ref()),
		"changes": changes,
	});
	AuditLog::write_config(tx, None, &metadata).await
}

/// The ID and content of the app icon in use.
async fn current_icon(pool: &PgPool) -> Result<Option<(Uuid, Vec<u8>)>, ApplyError> {
	let Some(id) = Config::stored_icon(pool).await? else {
		return Ok(None);
	};
	Ok(get_icon_image(pool, id).await.ok().flatten().map(|(data, _)| (id, data)))
}

async fn store_icon(tx: &mut Transaction<'_, Postgres>, icon: Option<&IconImage>, current: Option<(Uuid, Vec<u8>)>) -> Result<StoredSetting, ApplyError> {
	let Some(icon) = icon else {
		return Ok(StoredSetting::Unset);
	};
	let id = match current {
		Some((id, data)) if data == icon.data => id,
		_ => store_image_in(tx, &icon.data, icon.mime_type, None, Some(ICON_SOURCE)).await?.id,
	};
	Ok(StoredSetting::Text(id.to_string()))
}
