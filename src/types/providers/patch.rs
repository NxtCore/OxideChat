use super::rows::ProviderCredentials;
use super::{Provider, ProviderKind, ProviderReportedCost};
use crate::types::AppError;
use crate::types::config_file::{ConfigFileEntries, EntityKind};
use crate::types::provider_status::sources::source_for;
use crate::utils::encryption::{encrypt_object_values, keeps_stored_secret};
use crate::utils::outbound::same_origin;
use crate::utils::response::ErrorCode;
use serde_json::Value;
use uuid::Uuid;

impl Provider {
	/// Sets how this provider reports request cost, or clears it to use token pricing.
	///
	/// # Errors
	/// Returns a database error when the update fails.
	pub async fn set_reported_cost(executor: impl sqlx::PgExecutor<'_>, id: &Uuid, reported_cost: Option<&ProviderReportedCost>) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as::<_, Self>(
			r#"
			UPDATE providers SET reported_cost = $2, updated_at = NOW()
			WHERE id = $1 AND owner_id IS NULL
			RETURNING id, owner_id, kind, name, base_url, api_key, extra_headers, is_enabled, reported_cost, protocols, paths, chat_protocol, vendor, models, google_auth, region, aws_region, aws_credentials, created_at, updated_at
			"#,
		)
		.bind(id)
		.bind(reported_cost.map(sqlx::types::Json))
		.fetch_optional(executor)
		.await
	}

	/// Returns `true` when a system provider reports its cost in a currency other than US dollars.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn any_reports_cost_in_currency(pool: &sqlx::PgPool) -> Result<bool, sqlx::Error> {
		sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM providers WHERE owner_id IS NULL AND reported_cost->>'unit' = 'currency')")
			.fetch_one(pool)
			.await
	}
}

impl ProviderCredentials {
	/// Whether an update would send this provider's stored key, headers or AWS credentials to another host.
	///
	/// True when `base_url` names a different origin and the key is not replaced (`new_key`), the headers
	/// are left as they are or still contain masked values, or stored AWS credentials are neither replaced
	/// nor removed (`new_aws`).
	#[must_use]
	pub fn redirects_secrets(&self, base_url: Option<&str>, new_key: bool, extra_headers: Option<&Value>, new_aws: bool) -> bool {
		let Some(base_url) = base_url else {
			return false;
		};
		if self.base_url == base_url || same_origin(&self.base_url, base_url) {
			return false;
		}
		let keeps_key = self.api_key.as_deref().is_some_and(|key| !key.is_empty()) && !new_key;
		let headers = extra_headers.or(self.extra_headers.as_ref());
		let keeps_headers = match (extra_headers, headers.and_then(Value::as_object)) {
			(_, None) => false,
			(None, Some(stored)) => !stored.is_empty(),
			(Some(_), Some(sent)) => sent.values().any(|value| value.as_str().is_some_and(keeps_stored_secret)),
		};
		let keeps_aws = self.aws_credentials.is_some() && !new_aws;
		keeps_key || keeps_headers || keeps_aws
	}
}

/// The fields an admin changes on a system provider; `None` keeps the stored value, `Some(None)` clears a nullable one.
#[derive(Debug, Default)]
pub struct ProviderPatch<'a> {
	pub kind: Option<&'a ProviderKind>,
	pub name: Option<&'a str>,
	pub base_url: Option<&'a str>,
	pub api_key: Option<Option<&'a str>>,
	pub extra_headers: Option<&'a Value>,
	pub is_enabled: Option<bool>,
	pub protocols: Option<&'a [super::Protocol]>,
	pub paths: Option<&'a super::ProviderPaths>,
	pub chat_protocol: Option<Option<super::Protocol>>,
	pub vendor: Option<Option<&'a str>>,
	pub models: Option<Option<&'a [super::FixedModel]>>,
	pub google_auth: Option<bool>,
	pub region: Option<Option<&'a str>>,
	/// The region and encrypted keys of new AWS credentials, or `Some(None)` to remove them.
	pub aws: Option<Option<(&'a str, &'a str)>>,
}

impl Provider {
	/// Applies `patch` to a system provider that the configuration file does not manage, see [`Self::patch_in`].
	///
	/// # Errors
	/// Returns `ManagedByConfigFile` when the configuration file manages the provider, and the errors of
	/// [`Self::patch_in`].
	pub async fn patch_system(pool: &sqlx::PgPool, id: &Uuid, patch: &ProviderPatch<'_>) -> Result<Option<Self>, AppError> {
		let mut tx = pool.begin().await?;
		let updated = Self::patch_in(&mut tx, id, patch).await?;
		if ConfigFileEntries::manages(&mut *tx, EntityKind::Provider, &[*id]).await? {
			return Err(ErrorCode::ManagedByConfigFile.into());
		}
		tx.commit().await?;
		Ok(updated)
	}

	/// Applies `patch` to a system provider under a row lock. A provider that uses Google credentials keeps no API key
	/// and may only point at Google Cloud hosts.
	///
	/// # Errors
	/// Returns `SecretRequiredForNewHost` when a stored secret would follow a changed host, `ValidationFailed` when
	/// Google credentials would go to another host or come with an API key, and database errors.
	pub async fn patch_in(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, id: &Uuid, patch: &ProviderPatch<'_>) -> Result<Option<Self>, AppError> {
		let existing = sqlx::query_as!(
			ProviderCredentials,
			r#"SELECT kind AS "kind: ProviderKind", base_url, paths AS "paths: sqlx::types::Json<super::ProviderPaths>", api_key, extra_headers, google_auth, aws_region, aws_credentials FROM providers WHERE id = $1 AND owner_id IS NULL FOR UPDATE"#,
			id
		)
		.fetch_optional(&mut **tx)
		.await?;
		let Some(existing) = existing else {
			return Ok(None);
		};
		let (base_url, extra_headers) = (patch.base_url, patch.extra_headers);
		let google_auth = patch.google_auth.unwrap_or(existing.google_auth);
		if existing.redirects_secrets(base_url, patch.api_key.is_some() || google_auth || matches!(patch.aws, Some(Some(_))), extra_headers, patch.aws.is_some()) {
			return Err(ErrorCode::SecretRequiredForNewHost.into());
		}
		let aws = match patch.aws {
			Some(aws) => aws,
			None => existing.aws_region.as_deref().zip(existing.aws_credentials.as_deref()),
		};
		let signs_elsewhere = aws.is_some_and(|(region, _)| !super::aws_region_fits(base_url.unwrap_or(&existing.base_url), region));
		if aws.is_some() && (google_auth || patch.kind.unwrap_or(&existing.kind) != &ProviderKind::Bedrock || patch.api_key.flatten().is_some() || signs_elsewhere) {
			return Err(ErrorCode::ValidationFailed.into());
		}
		let headers = extra_headers.or(existing.extra_headers.as_ref()).unwrap_or(&Value::Null);
		if google_auth && (patch.api_key.flatten().is_some() || !super::google_auth_allowed(base_url.unwrap_or(&existing.base_url), headers)) {
			return Err(ErrorCode::ValidationFailed.into());
		}

		let api_key = if google_auth || aws.is_some() { None } else { patch.api_key.unwrap_or(existing.api_key.as_deref()) };
		let protected_headers = extra_headers
			.map(|headers| encrypt_object_values(headers, existing.extra_headers.as_ref()))
			.transpose()
			.map_err(|error| sqlx::Error::Protocol(error.to_string()))?;

		let updated = sqlx::query_as::<_, Self>(
			r#"
			UPDATE providers
			SET
				kind = COALESCE($2, kind),
				name = COALESCE($3, name),
				status_checked_at = CASE WHEN COALESCE($4, base_url) <> base_url OR $7 IS FALSE THEN NULL ELSE status_checked_at END,
				status_impact = CASE WHEN COALESCE($4, base_url) <> base_url OR $7 IS FALSE THEN NULL ELSE status_impact END,
				base_url = COALESCE($4, base_url),
				api_key = $5,
				extra_headers = COALESCE($6, extra_headers),
				is_enabled = COALESCE($7, is_enabled),
				protocols = COALESCE($8, protocols),
				paths = COALESCE($9, paths),
				chat_protocol = CASE WHEN $10 THEN $11 ELSE chat_protocol END,
				vendor = CASE WHEN $12 THEN $13 ELSE vendor END,
				models = CASE WHEN $14 THEN $15 ELSE models END,
				google_auth = $16,
				aws_region = $17,
				aws_credentials = $18,
				region = CASE WHEN $19 THEN $20 ELSE region END,
				updated_at = NOW()
			WHERE id = $1 AND owner_id IS NULL
			RETURNING id, owner_id, kind, name, base_url, api_key, extra_headers, is_enabled, reported_cost, protocols, paths, chat_protocol, vendor, models, google_auth, region, aws_region, aws_credentials, created_at, updated_at
			"#,
		)
		.bind(id)
		.bind(patch.kind)
		.bind(patch.name)
		.bind(base_url)
		.bind(api_key)
		.bind(protected_headers.as_ref())
		.bind(patch.is_enabled)
		.bind(patch.protocols.map(sqlx::types::Json))
		.bind(patch.paths.map(sqlx::types::Json))
		.bind(patch.chat_protocol.is_some())
		.bind(patch.chat_protocol.flatten())
		.bind(patch.vendor.is_some())
		.bind(patch.vendor.flatten())
		.bind(patch.models.is_some())
		.bind(patch.models.flatten().map(sqlx::types::Json))
		.bind(google_auth)
		.bind(aws.map(|(region, _)| region))
		.bind(aws.map(|(_, credentials)| credentials))
		.bind(patch.region.is_some())
		.bind(patch.region.flatten())
		.fetch_optional(&mut **tx)
		.await?;
		if updated.as_ref().is_some_and(|provider| !provider.region_fits()) {
			return Err(ErrorCode::ValidationFailed.into());
		}
		if let Some(provider) = &updated
			&& source_for(&provider.kind, &provider.base_url, &provider.paths) != source_for(&existing.kind, &existing.base_url, &existing.paths)
		{
			sqlx::query!(
				"UPDATE notices SET resolved_at=NOW(), updated_at=NOW() WHERE provider_id=$1 AND source='provider_status' AND resolved_at IS NULL",
				id
			)
			.execute(&mut **tx)
			.await?;
			sqlx::query!("UPDATE providers SET status_checked_at=NULL, status_impact=NULL WHERE id=$1", id).execute(&mut **tx).await?;
		}
		Ok(updated)
	}
}
