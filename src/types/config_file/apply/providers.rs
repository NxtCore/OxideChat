use super::{Applied, ApplyError, Changes};
use crate::ai::parse_extra_headers;
use crate::types::AppError;
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{EntityKind, ManagedEntity};
use crate::types::config_file::matcher::{Matcher, same_name};
use crate::types::providers::{AwsRequest, CreateProviderRequest, Provider, ProviderPatch};
use crate::utils::encryption::{EncryptionError, decrypt_api_key, encrypt_api_key};
use serde_json::Value;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

impl ResolvedConfig {
	/// Creates and updates the providers of the file and disables those that left it.
	pub(super) async fn apply_providers(&self, tx: &mut Transaction<'_, Postgres>, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let stored = Provider::lock_system(tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::Provider, &stored, &self.providers).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.providers.len());
		for (key, request) in &self.providers {
			let failed = |error: AppError| ApplyError::entry(EntityKind::Provider, key, error);
			let id = if let Some((provider, adopted)) = matcher.find(key, &request.name) {
				changes.adopt(&request.name, adopted);
				if !matches(provider, request) {
					update(tx, &provider.id, request).await.map_err(failed)?;
					changes.updated.push(request.name.clone());
				}
				provider.id
			} else {
				changes.created.push(request.name.clone());
				create(tx, request).await?
			};
			entities.push(ManagedEntity::new(EntityKind::Provider, key, id));
		}
		let same_name_outside = matcher.untouched().filter(|provider| self.providers.values().any(|request| same_name(&provider.name, &request.name)));
		applied.duplicates.extend(same_name_outside.map(|provider| provider.name.clone()));
		for provider in matcher.removed() {
			if provider.is_enabled {
				let patch = ProviderPatch {
					is_enabled: Some(false),
					..Default::default()
				};
				let disabled = Provider::patch_in(tx, &provider.id, &patch).await;
				disabled.map_err(|error| ApplyError::entry(EntityKind::Provider, &provider.name, error))?;
			}
			changes.removed.push(provider.name.clone());
		}
		applied.add(EntityKind::Provider, changes);
		Ok(entities)
	}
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
