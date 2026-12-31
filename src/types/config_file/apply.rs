use super::check::ResolvedConfig;
use super::entries::ConfigFileEntries;
use super::reference::IconImage;
use super::settings::StoredSetting;
use crate::ai::parse_extra_headers;
use crate::config::{Config, SettingChange};
use crate::logging::AuditLog;
use crate::types::providers::{AwsRequest, CreateProviderRequest, Provider, ProviderPatch};
use crate::types::{AppError, ICON_SOURCE, ImageError, get_icon_image, store_image_in};
use crate::utils::encryption::{EncryptionError, decrypt_api_key, encrypt_api_key};
use serde_json::{Value, json};
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::{BTreeMap, HashSet};
use uuid::Uuid;

/// Lets one server at a time apply its file, so that servers starting together do not create a provider twice.
const APPLY_ADVISORY_LOCK_ID: i64 = 0x6F78_6366_6766_696C;
const ICON_KEY: &str = "instance_icon_id";

/// Why a valid configuration file could not be applied. Nothing is changed then.
#[derive(Debug, thiserror::Error)]
pub enum ApplyError {
	#[error("the database refused a change: {0}")]
	Database(#[from] sqlx::Error),
	#[error("the provider `{key}` could not be saved: {error}")]
	Provider { key: String, error: AppError },
	#[error("a secret could not be encrypted: {0}")]
	Encryption(#[from] EncryptionError),
	#[error("the app icon could not be stored: {0}")]
	Icon(#[from] ImageError),
}

/// What applying the file did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Applied {
	/// Keys in `app_config` of the settings that changed.
	pub settings: Vec<String>,
	pub providers: ProviderChanges,
	/// Models and providers a setting names that do not exist yet, by the setting.
	pub unknown: Vec<(String, String)>,
	/// Names of providers that also exist outside the file.
	pub duplicates: Vec<String>,
}

/// Names of the providers that applying the file changed.
#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct ProviderChanges {
	pub created: Vec<String>,
	pub updated: Vec<String>,
	/// Existed in the settings pages and is managed by the file now.
	pub adopted: Vec<String>,
	/// No longer in the file: disabled, and left to the settings pages.
	pub disabled: Vec<String>,
}

impl ProviderChanges {
	fn is_empty(&self) -> bool {
		self.created.is_empty() && self.updated.is_empty() && self.adopted.is_empty() && self.disabled.is_empty()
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
		let mut tx = pool.begin().await?;
		sqlx::query("SELECT pg_advisory_xact_lock($1)").bind(APPLY_ADVISORY_LOCK_ID).execute(&mut *tx).await?;

		let mut applied = Applied::default();
		let provider_ids = self.apply_providers(&mut tx, &mut applied).await?;
		let mut settings = self.settings.clone();
		if let Some(icon) = &self.icon {
			settings.insert(ICON_KEY, store_icon(&mut tx, icon.as_ref(), current_icon).await?);
		}
		let names = settings
			.iter()
			.map(|(key, setting)| {
				let names = if let StoredSetting::References(names) = setting { Some(names.clone()) } else { None };
				(*key, names)
			})
			.collect();
		ConfigFileEntries::replace(&mut tx, &names, &provider_ids).await?;

		let mut values: BTreeMap<String, Option<String>> = settings
			.into_iter()
			.filter_map(|(key, setting)| match setting {
				StoredSetting::Text(value) => Some((key.to_owned(), Some(value))),
				StoredSetting::Unset => Some((key.to_owned(), None)),
				StoredSetting::References(_) => None,
			})
			.collect();
		for resolved in ConfigFileEntries::resolve(&mut tx).await? {
			applied.unknown.extend(resolved.unknown.into_iter().map(|name| (resolved.key.clone(), name)));
			values.insert(resolved.key, resolved.value);
		}
		let changes = Config::store_managed(&mut tx, &values).await?;
		if !changes.is_empty() || !applied.providers.is_empty() {
			audit(&mut tx, &changes, &applied.providers).await?;
		}
		tx.commit().await?;
		applied.settings = changes.into_keys().collect();
		Ok(applied)
	}

	/// Creates and updates the providers of the file, disables those that left it, and returns the IDs by key.
	async fn apply_providers(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<BTreeMap<String, Uuid>, ApplyError> {
		let managed = ConfigFileEntries::providers(&mut **tx).await?;
		let stored = Provider::lock_system(tx).await?;
		let mut taken: HashSet<Uuid> = managed.iter().filter(|(key, _)| self.providers.contains_key(*key)).map(|(_, id)| *id).collect();
		let mut ids = BTreeMap::new();
		for (key, request) in &self.providers {
			let known = managed.get(key).and_then(|id| stored.iter().find(|provider| provider.id == *id));
			let existing = known.or_else(|| stored.iter().find(|provider| !taken.contains(&provider.id) && same_name(&provider.name, &request.name)));
			let changes = &mut applied.providers;
			let id = if let Some(provider) = existing {
				if known.is_none() && !managed.values().any(|id| *id == provider.id) {
					changes.adopted.push(request.name.clone());
				}
				if !matches(provider, request) {
					update(tx, &provider.id, request).await.map_err(|error| ApplyError::Provider { key: key.clone(), error })?;
					changes.updated.push(request.name.clone());
				}
				provider.id
			} else {
				changes.created.push(request.name.clone());
				create(tx, request).await?
			};
			taken.insert(id);
			ids.insert(key.clone(), id);
		}
		for provider in stored.iter().filter(|provider| !taken.contains(&provider.id)) {
			if self.providers.values().any(|request| same_name(&provider.name, &request.name)) {
				applied.duplicates.push(provider.name.clone());
			}
			if let Some((key, _)) = managed.iter().find(|(_, id)| **id == provider.id) {
				let patch = ProviderPatch {
					is_enabled: Some(false),
					..Default::default()
				};
				if provider.is_enabled {
					Provider::patch_in(tx, &provider.id, &patch)
						.await
						.map_err(|error| ApplyError::Provider { key: key.clone(), error })?;
				}
				applied.providers.disabled.push(provider.name.clone());
			}
		}
		Ok(ids)
	}
}

/// Looks up again which models and providers the settings of the file mean, after a sync may have added them. Returns
/// whether a stored setting changed.
///
/// # Errors
/// Returns a database error when a read or write fails.
pub async fn refresh_references(pool: &PgPool) -> Result<bool, sqlx::Error> {
	let mut tx = pool.begin().await?;
	let settings: BTreeMap<String, Option<String>> = ConfigFileEntries::resolve(&mut tx)
		.await?
		.into_iter()
		.map(|resolved| (resolved.key, resolved.value))
		.collect();
	if settings.is_empty() {
		return Ok(false);
	}
	let changes = Config::store_managed(&mut tx, &settings).await?;
	if changes.is_empty() {
		return Ok(false);
	}
	audit(&mut tx, &changes, &ProviderChanges::default()).await?;
	tx.commit().await?;
	Ok(true)
}

async fn audit(tx: &mut Transaction<'_, Postgres>, settings: &BTreeMap<String, SettingChange>, providers: &ProviderChanges) -> Result<(), sqlx::Error> {
	let side = |value: fn(&SettingChange) -> Option<&String>| -> BTreeMap<&String, &String> {
		settings.iter().filter_map(|(key, change)| value(change).map(|value| (key, value))).collect()
	};
	let metadata = json!({
		"source": "config_file",
		"before": side(|change| change.before.as_ref()),
		"after": side(|change| change.after.as_ref()),
		"providers": providers,
	});
	AuditLog::write_config(tx, None, &metadata).await
}

fn same_name(one: &str, other: &str) -> bool {
	one.trim().to_lowercase() == other.trim().to_lowercase()
}

async fn create(tx: &mut Transaction<'_, Postgres>, request: &CreateProviderRequest) -> Result<Uuid, ApplyError> {
	let api_key = request.api_key.as_deref().filter(|_| request.aws.is_none()).map(encrypt_api_key).transpose()?;
	let provider = Provider::create_system(&mut **tx, request, &request.base_url, api_key.as_deref()).await?;
	if request.reported_cost.is_some() {
		Provider::set_reported_cost(&mut **tx, &provider.id, request.reported_cost.as_ref()).await?;
	}
	Ok(provider.id)
}

async fn update(tx: &mut Transaction<'_, Postgres>, id: &Uuid, request: &CreateProviderRequest) -> Result<(), AppError> {
	let encryption = |error: EncryptionError| AppError::Database(sqlx::Error::Protocol(error.to_string()));
	let api_key = request.api_key.as_deref().filter(|_| request.aws.is_none()).map(encrypt_api_key).transpose().map_err(encryption)?;
	let aws_keys = request.aws.as_ref().map(AwsRequest::encrypted_keys).transpose().map_err(encryption)?;
	let patch = ProviderPatch {
		kind: Some(&request.kind),
		name: Some(&request.name),
		base_url: Some(&request.base_url),
		api_key: Some(api_key.as_deref()),
		extra_headers: Some(&request.extra_headers),
		is_enabled: Some(request.is_enabled),
		protocols: Some(&request.protocols),
		paths: Some(&request.paths),
		chat_protocol: Some(request.chat_protocol),
		vendor: Some(request.vendor.as_deref()),
		models: Some(request.models.as_deref()),
		google_auth: Some(request.google_auth),
		region: Some(request.region.as_deref()),
		aws: Some(request.aws.as_ref().zip(aws_keys.as_deref()).map(|(aws, keys)| (aws.region.as_str(), keys))),
	};
	Provider::patch_in(tx, id, &patch).await?;
	Provider::set_reported_cost(&mut **tx, id, request.reported_cost.as_ref()).await?;
	Ok(())
}

/// Whether the provider already is what the file describes. Secrets that cannot be decrypted count as different.
fn matches(provider: &Provider, request: &CreateProviderRequest) -> bool {
	let reported_cost = provider.reported_cost.as_ref().map(|cost| &cost.0);
	let models = provider.models.as_ref().map(|models| &models.0);
	provider.kind == request.kind
		&& provider.name == request.name
		&& provider.base_url == request.base_url
		&& provider.is_enabled == request.is_enabled
		&& reported_cost == request.reported_cost.as_ref()
		&& provider.protocols.0 == request.protocols
		&& provider.paths.0 == request.paths
		&& provider.chat_protocol == request.chat_protocol
		&& provider.vendor == request.vendor
		&& models == request.models.as_ref()
		&& provider.google_auth == request.google_auth
		&& provider.region == request.region
		&& same_secrets(provider, request).unwrap_or(false)
}

/// Whether the stored secrets are those of the file; `None` when they cannot be read.
fn same_secrets(provider: &Provider, request: &CreateProviderRequest) -> Option<bool> {
	let api_key = provider.api_key.as_deref().map(decrypt_api_key).transpose().ok()?;
	let headers = parse_extra_headers(&provider.extra_headers.0).ok()?;
	let sent = request.extra_headers.as_object()?;
	let same_headers = headers.len() == sent.len() && headers.iter().all(|(name, value)| sent.get(name).and_then(Value::as_str) == Some(value));
	let same_aws = match (provider.aws().ok()?, &request.aws) {
		(None, None) => true,
		(Some(stored), Some(aws)) => stored.region == aws.region && stored.access_key_id == aws.access_key_id && stored.secret_access_key == aws.secret_access_key,
		_ => false,
	};
	Some(api_key.as_ref() == request.api_key.as_ref().filter(|_| request.aws.is_none()) && same_headers && same_aws)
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
