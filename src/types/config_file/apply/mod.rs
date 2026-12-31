mod budgets;
mod models;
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
use crate::types::models::ModelPricing;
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
	/// Names a setting or entry uses that nothing is known for yet, by the setting or entry.
	pub unknown: Vec<(String, String)>,
	/// Names of providers that also exist outside the file.
	pub duplicates: Vec<String>,
	/// Sign-in providers whose issuer did not tell their addresses, and why.
	pub unreachable: Vec<(String, String)>,
	/// Models whose price does not count, because it misses the input or output rate and none is known.
	pub unpriced: Vec<String>,
}

impl Applied {
	fn add(&mut self, kind: EntityKind, changes: Changes) {
		if changes != Changes::default() {
			self.changes.insert(kind, changes);
		}
	}

	/// Counts entries of which only something looked up changed as updated too.
	fn note_updated(&mut self, kind: EntityKind, names: Vec<String>) {
		if names.is_empty() {
			return;
		}
		let changes = self.changes.entry(kind).or_default();
		for name in names {
			if !changes.created.contains(&name) && !changes.updated.contains(&name) {
				changes.updated.push(name);
			}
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
	/// No longer in the file and left to the settings pages; providers, sign-in providers and budgets are disabled first.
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
		let entities = self.apply_entities(&mut tx, endpoints, &mut applied).await?;
		let values = self.store_entries(&mut tx, &entities, current_icon, &mut applied).await?;
		self.apply_references(&mut tx, &mut applied).await?;
		let changes = Config::store_managed(&mut tx, &values).await?;
		audit(&mut tx, &changes, &applied.changes).await?;
		tx.commit().await?;
		applied.settings = changes.into_keys().collect();
		Ok(applied)
	}

	/// Stores the entries of the file besides models, each after those it names.
	async fn apply_entities(&self, tx: &mut Transaction<'_, Postgres>, endpoints: sign_in::Endpoints, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let mut entities = self.apply_providers(tx, applied).await?;
		entities.extend(self.apply_roles(tx, applied).await?);
		entities.extend(self.apply_teams(tx, applied).await?);
		entities.extend(self.apply_budgets(tx, applied).await?);
		entities.extend(self.apply_sign_in(tx, endpoints, applied).await?);
		self.note_removed_models(tx, applied).await?;
		Ok(entities)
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
		ConfigFileEntries::replace(tx, &names, entities, &self.models).await?;
		for resolved in ConfigFileEntries::resolve_settings(tx).await? {
			applied.unknown.extend(resolved.unknown.into_iter().map(|name| (resolved.key.clone(), name)));
			values.insert(resolved.key, resolved.value);
		}
		Ok(values)
	}

	/// Stores what the entries of the file name: the models of teams, the teams of budgets and the models themselves.
	async fn apply_references(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<(), sqlx::Error> {
		let access = teams::store_access(tx).await?;
		let budgets = budgets::store_teams(tx).await?;
		let models = models::store(tx).await?;
		let team_names = access.changed.iter().filter_map(|key| self.teams.get(key)).map(|team| team.team.name.clone()).collect();
		let budget_names = budgets.changed.iter().filter_map(|key| self.budgets.get(key)).map(|budget| budget.budget.name.clone()).collect();
		applied.note_updated(EntityKind::Team, team_names);
		applied.note_updated(EntityKind::Budget, budget_names);
		applied.note_updated(EntityKind::Model, models.changed);
		applied.unknown.extend(access.unknown.into_iter().chain(budgets.unknown).chain(models.unknown));
		applied.unpriced = models.unpriced;
		Ok(())
	}
}

/// What storing something that entries of the file name did.
#[derive(Debug, Default)]
struct ReferenceChanges {
	/// Keys of the entries that changed.
	changed: Vec<String>,
	/// Names nothing is known for, by the entry.
	unknown: Vec<(String, String)>,
}

/// Looks up again what the settings, teams and budgets of the file name and which models it sets, after a sync may have
/// added them.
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
	let budgets = budgets::store_teams(&mut tx).await?.changed;
	let models = models::store(&mut tx).await?;
	let changes: BTreeMap<EntityKind, Changes> = [(EntityKind::Team, teams), (EntityKind::Budget, budgets), (EntityKind::Model, models.changed)]
		.into_iter()
		.filter(|(_, updated)| !updated.is_empty())
		.map(|(kind, updated)| (kind, Changes { updated, ..Changes::default() }))
		.collect();
	audit(&mut tx, &settings, &changes).await?;
	tx.commit().await?;
	invalidate_caches(&changes);
	if changes.contains_key(&EntityKind::Model) {
		warn_unpriced(&models.unpriced);
	}
	for provider in models.providers {
		ModelPricing::push_provider(pool, &provider).await?;
	}
	Ok(!settings.is_empty())
}

fn invalidate_caches(changes: &BTreeMap<EntityKind, Changes>) {
	if changes.contains_key(&EntityKind::Team) {
		crate::types::gateway::cache::invalidate_access();
	}
	if changes.contains_key(&EntityKind::Budget) {
		crate::types::gateway::cache::invalidate_budgets();
	}
}

/// Logs the models whose price in the file does not count.
fn warn_unpriced(models: &[String]) {
	for model in models {
		tracing::warn!(%model, "the price of the model in the configuration file does not count without an input and output rate");
	}
}

/// Waits until no other server applies its file or looks up its references.
async fn lock(tx: &mut Transaction<'_, Postgres>) -> Result<(), sqlx::Error> {
	sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(APPLY_ADVISORY_LOCK_ID).execute(&mut **tx).await?;
	Ok(())
}

/// Writes one audit row for everything the file changed, or none when nothing did.
async fn audit(tx: &mut Transaction<'_, Postgres>, settings: &BTreeMap<String, SettingChange>, changes: &BTreeMap<EntityKind, Changes>) -> Result<(), sqlx::Error> {
	if settings.is_empty() && changes.is_empty() {
		return Ok(());
	}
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
