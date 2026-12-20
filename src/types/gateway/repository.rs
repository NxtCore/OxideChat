use super::{
	GatewayAuthContext, GatewayAuthError, GatewayAuthFailure, GatewayCredential, GatewayInference, GatewayModelAccessError, GatewayProviderModel, public_model_id,
};
use super::{GatewayRatePolicy, GatewayRateRule};
use crate::types::{
	BudgetAdmission, BudgetLedger, GatewayModel, GatewayModelChoice, GatewayModelRoute, GatewayName, GatewayPreset, PRESET_LEVEL_SEPARATOR, Preset,
	RESERVED_PROVIDER_NAME, RequestLogOwner, TokenEstimate, attempt_order, cooling_down, preset_key_parts,
};
use crate::utils::auth::hash_api_secret;
use chrono::Utc;
use omniference::types::providers::OpenAIModel;
use sqlx::{PgPool, types::Json};
use std::collections::HashSet;
use std::sync::Arc;
use uuid::Uuid;

// Internal Types

macro_rules! accessible_to_key {
	() => {
		"m.is_enabled = TRUE AND p.is_enabled = TRUE AND EXISTS (
			SELECT 1
			FROM teams t
			LEFT JOIN team_model_access model_access ON model_access.team_id = t.id AND model_access.model_id = m.id
			LEFT JOIN team_model_access provider_access ON provider_access.team_id = t.id AND provider_access.provider_id = p.id
			WHERE ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = $1))
			  AND t.id = $2
			  AND (t.allow_all_models OR model_access.id IS NOT NULL OR provider_access.id IS NOT NULL)
		)"
	};
}

macro_rules! resolved_model_select {
	() => {
		"SELECT DISTINCT m.id, p.id AS provider_id, p.kind AS provider_kind, mpo.pricing AS override_pricing,
			m.model_id AS engine_model_id, p.name AS provider_name,
			COALESCE(c.max_output_tokens, m.max_tokens) AS max_tokens, COALESCE(c.context_length, m.context_length) AS context_length
		 FROM models m
		 JOIN providers p ON p.id = m.provider_id
		 LEFT JOIN model_configs c ON c.model_id = m.id AND c.owner_id IS NULL
		 LEFT JOIN model_pricing_overrides mpo ON mpo.model_id = m.id"
	};
}

#[derive(Clone, sqlx::FromRow)]
pub(crate) struct ResolvedModel {
	pub(crate) id: Uuid,
	pub(crate) provider_id: Uuid,
	pub(crate) provider_kind: crate::types::providers::ProviderKind,
	pub(crate) override_pricing: Option<serde_json::Value>,
	#[sqlx(skip)]
	pub(crate) cached_pricing: Option<super::CachedModelPricing>,
	pub(crate) engine_model_id: String,
	pub(crate) provider_name: String,
	pub(crate) max_tokens: Option<i32>,
	pub(crate) context_length: Option<i32>,
}

impl From<ResolvedModel> for GatewayInference {
	fn from(model: ResolvedModel) -> Self {
		Self {
			model_id: model.id,
			provider_id: model.provider_id,
			provider_kind: model.provider_kind,
			override_pricing: model.override_pricing,
			cached_pricing: model.cached_pricing,
			engine_model_id: model.engine_model_id.clone(),
			public_model_id: public_model_id(&model.provider_name, &model.engine_model_id),
			provider_name: model.provider_name,
			max_output_tokens: model.max_tokens.and_then(|value| u32::try_from(value).ok()).filter(|value| *value > 0),
			context_length: model.context_length.and_then(|value| u32::try_from(value).ok()).filter(|value| *value > 0),
			budget: BudgetAdmission::default(),
			preset: None,
			gateway: None,
			estimate: TokenEstimate::default(),
		}
	}
}

impl From<&ResolvedModel> for GatewayInference {
	fn from(model: &ResolvedModel) -> Self {
		Self {
			model_id: model.id,
			provider_id: model.provider_id,
			provider_kind: model.provider_kind.clone(),
			override_pricing: None,
			cached_pricing: model.cached_pricing.clone(),
			engine_model_id: model.engine_model_id.clone(),
			public_model_id: public_model_id(&model.provider_name, &model.engine_model_id),
			provider_name: model.provider_name.clone(),
			max_output_tokens: model.max_tokens.and_then(|value| u32::try_from(value).ok()).filter(|value| *value > 0),
			context_length: model.context_length.and_then(|value| u32::try_from(value).ok()).filter(|value| *value > 0),
			budget: BudgetAdmission::default(),
			preset: None,
			gateway: None,
			estimate: TokenEstimate::default(),
		}
	}
}

impl GatewayCredential {
	/// Returns whether this credential is currently active and permitted to authenticate.
	#[must_use]
	pub(crate) fn is_active(&self) -> bool {
		self.is_member
			&& !self.owner_disabled
			&& self.team_enabled
			&& !self.admin_disabled
			&& self.key_enabled
			&& self.revoked_at.is_none()
			&& !self.expires_at.is_some_and(|expires_at| expires_at <= Utc::now())
	}

	async fn load_policy(credential: &Self) -> Result<GatewayRatePolicy, GatewayAuthFailure> {
		GatewayRatePolicy::from_stored(
			credential.team_rules.0.clone(),
			credential.key_rules.0.clone(),
			credential.team_concurrency,
			credential.key_concurrency,
		)
		.map_err(|error| {
			tracing::error!(%error, team_id = %credential.team_id, key_id = %credential.key_id, "invalid gateway rate policy");
			GatewayAuthFailure::from(GatewayAuthError::Unavailable)
		})
	}

	/// Authenticates a gateway API key owned by a signed-in user for Developer Playground requests.
	///
	/// Rejects nonexistent keys, service-account keys, keys owned by another user, and inactive,
	/// revoked, expired, or disabled credentials. Uses `cache` when enabled.
	///
	/// # Errors
	///
	/// Returns the authentication error together with the key owner when the authenticated user
	/// owns the rejected key.
	pub async fn authenticate_for_user_cached(
		pool: &PgPool,
		cache: &super::GatewayCache,
		user_id: &Uuid,
		key_id: &Uuid,
	) -> Result<GatewayAuthContext, GatewayAuthFailure> {
		if !cache.is_enabled() {
			return Self::authenticate_for_user(pool, user_id, key_id).await;
		}
		let epoch = super::cache::credentials_epoch();
		let (cached, loaded_now) = match cache.get_credential(key_id) {
			Some(hit) => (hit, false),
			None => {
				let loaded = Self::find(pool, key_id).await.map_err(|error| {
					tracing::error!(%error, %key_id, "gateway credential or policy could not be loaded");
					GatewayAuthFailure::from(GatewayAuthError::Unavailable)
				})?;
				let entry = match loaded {
					Some(credential) => {
						let policy = Self::load_policy(&credential).await?;
						Some(Arc::new(super::CachedCredential {
							credential,
							policy: Arc::new(policy),
						}))
					}
					None => None,
				};
				if entry.as_ref().is_some_and(|entry| entry.credential.user_id == Some(*user_id)) {
					cache.put_credential(*key_id, entry.clone(), epoch);
				}
				(entry, true)
			}
		};
		let Some(entry) = cached.filter(|entry| entry.credential.user_id == Some(*user_id)) else {
			return Err(GatewayAuthError::Invalid.into());
		};
		let credential = &entry.credential;
		if !credential.is_active() {
			return Err(GatewayAuthFailure {
				error: GatewayAuthError::Invalid,
				owner: Some(RequestLogOwner {
					user_id: credential.user_id,
					team_id: credential.team_id,
					api_key_id: credential.key_id,
				}),
			});
		}
		if loaded_now
			&& credential.last_used_at.is_none_or(|at| at < Utc::now() - chrono::Duration::minutes(1))
			&& cache.claim_key_touch(credential.key_id)
		{
			Self::touch(pool, &credential.key_id).await;
		}
		Ok(GatewayAuthContext {
			key_id: credential.key_id,
			user_id: credential.user_id,
			team_id: credential.team_id,
			scopes: credential.scopes.0.clone(),
			policy: Arc::clone(&entry.policy),
		})
	}

	/// Authenticates a gateway API key owned by a signed-in user without using the credential cache.
	///
	/// # Errors
	///
	/// Returns the authentication error together with the key owner when the authenticated user
	/// owns the rejected key.
	pub async fn authenticate_for_user(pool: &PgPool, user_id: &Uuid, key_id: &Uuid) -> Result<GatewayAuthContext, GatewayAuthFailure> {
		let credential = Self::find(pool, key_id).await.map_err(|error| {
			tracing::error!(%error, %key_id, "gateway credential or policy could not be loaded");
			GatewayAuthFailure::from(GatewayAuthError::Unavailable)
		})?;
		let Some(credential) = credential.filter(|credential| credential.user_id == Some(*user_id)) else {
			return Err(GatewayAuthError::Invalid.into());
		};
		if !credential.is_active() {
			return Err(GatewayAuthFailure {
				error: GatewayAuthError::Invalid,
				owner: Some(RequestLogOwner {
					user_id: credential.user_id,
					team_id: credential.team_id,
					api_key_id: credential.key_id,
				}),
			});
		}
		if credential.last_used_at.is_none_or(|at| at < Utc::now() - chrono::Duration::minutes(1)) {
			Self::touch(pool, &credential.key_id).await;
		}
		let policy = Self::load_policy(&credential).await?;
		Ok(GatewayAuthContext {
			key_id: credential.key_id,
			user_id: credential.user_id,
			team_id: credential.team_id,
			scopes: credential.scopes.0,
			policy: Arc::new(policy),
		})
	}

	/// Authenticates a gateway token and returns its enabled team-pinned context.
	///
	/// Invalid tokens and disabled, revoked, or expired keys return
	/// [`GatewayAuthError::Invalid`]. Database and verification-task failures
	/// return [`GatewayAuthError::Unavailable`].
	///
	/// # Errors
	///
	/// Returns a gateway authentication error when the credential is invalid or
	/// the authentication service is unavailable.
	#[cfg(test)]
	pub async fn authenticate(pool: &PgPool, token: &str) -> Result<GatewayAuthContext, GatewayAuthError> {
		Self::authenticate_with_owner(pool, token).await.map_err(|failure| failure.error)
	}

	/// Like [`Self::authenticate_with_owner`], using `cache` to avoid database roundtrips on hot gateway keys.
	///
	/// # Errors
	///
	/// Returns the authentication error together with the verified key owner, if any.
	pub async fn authenticate_with_owner_cached(pool: &PgPool, cache: &super::GatewayCache, token: &str) -> Result<GatewayAuthContext, GatewayAuthFailure> {
		if !cache.is_enabled() {
			return Self::authenticate_with_owner(pool, token).await;
		}
		let parsed = parse_token(token);
		let secret_hash = parsed.as_ref().map(|parsed| hash_api_secret(parsed.secret));
		let epoch = super::cache::credentials_epoch();
		let (cached, loaded_now) = match parsed.as_ref() {
			Some(parsed) => match cache.get_credential(&parsed.key_id) {
				Some(hit) => (hit, false),
				None => {
					let loaded = Self::find(pool, &parsed.key_id).await.map_err(|error| {
						tracing::error!(%error, key_id = %parsed.key_id, "gateway credential or policy could not be loaded");
						GatewayAuthFailure::from(GatewayAuthError::Unavailable)
					})?;
					let entry = match loaded {
						Some(credential) => {
							let policy = GatewayRatePolicy::from_stored(
								credential.team_rules.0.clone(),
								credential.key_rules.0.clone(),
								credential.team_concurrency,
								credential.key_concurrency,
							)
							.map_err(|error| {
								tracing::error!(%error, team_id = %credential.team_id, key_id = %credential.key_id, "invalid gateway rate policy");
								GatewayAuthFailure::from(GatewayAuthError::Unavailable)
							})?;
							Some(Arc::new(super::CachedCredential {
								credential,
								policy: Arc::new(policy),
							}))
						}
						None => None,
					};
					if entry.as_ref().is_none_or(|entry| secret_hash.as_deref() == Some(entry.credential.secret_hash.as_str())) {
						cache.put_credential(parsed.key_id, entry.clone(), epoch);
					}
					(entry, true)
				}
			},
			None => (None, false),
		};
		let Some(entry) = cached.filter(|entry| secret_hash.as_deref() == Some(entry.credential.secret_hash.as_str())) else {
			return Err(GatewayAuthError::Invalid.into());
		};
		let credential = &entry.credential;
		if !credential.is_member
			|| credential.owner_disabled
			|| !credential.team_enabled
			|| credential.admin_disabled
			|| !credential.key_enabled
			|| credential.revoked_at.is_some()
			|| credential.expires_at.is_some_and(|expires_at| expires_at <= Utc::now())
		{
			return Err(GatewayAuthFailure {
				error: GatewayAuthError::Invalid,
				owner: Some(RequestLogOwner {
					user_id: credential.user_id,
					team_id: credential.team_id,
					api_key_id: credential.key_id,
				}),
			});
		}
		if loaded_now
			&& credential.last_used_at.is_none_or(|at| at < Utc::now() - chrono::Duration::minutes(1))
			&& cache.claim_key_touch(credential.key_id)
		{
			Self::touch(pool, &credential.key_id).await;
		}
		Ok(GatewayAuthContext {
			key_id: credential.key_id,
			user_id: credential.user_id,
			team_id: credential.team_id,
			scopes: credential.scopes.0.clone(),
			policy: Arc::clone(&entry.policy),
		})
	}

	async fn touch(pool: &PgPool, key_id: &Uuid) {
		if let Err(error) = sqlx::query!(
			"UPDATE gateway_api_keys SET last_used_at = NOW() WHERE id = $1 AND (last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '1 minute')",
			key_id
		)
		.execute(pool)
		.await
		{
			tracing::warn!(%error, %key_id, "failed to update gateway API key usage timestamp");
		}
	}

	/// Authenticates a gateway token and names the key owner of a rejected credential.
	///
	/// The owner is only reported when the secret itself was verified, so
	/// unknown or forged keys never identify an account.
	///
	/// # Errors
	///
	/// Returns the authentication error together with the verified key owner, if any.
	pub async fn authenticate_with_owner(pool: &PgPool, token: &str) -> Result<GatewayAuthContext, GatewayAuthFailure> {
		let parsed = parse_token(token);
		let credential = match parsed.as_ref() {
			Some(parsed) => Self::find(pool, &parsed.key_id).await.map_err(|error| {
				tracing::error!(%error, key_id = %parsed.key_id, "gateway credential or policy could not be loaded");
				GatewayAuthFailure::from(GatewayAuthError::Unavailable)
			})?,
			None => None,
		};
		let secret_hash = parsed.map(|parsed| hash_api_secret(parsed.secret));
		let Some(credential) = credential.filter(|credential| secret_hash.as_deref() == Some(credential.secret_hash.as_str())) else {
			return Err(GatewayAuthError::Invalid.into());
		};
		if !credential.is_member
			|| credential.owner_disabled
			|| !credential.team_enabled
			|| credential.admin_disabled
			|| !credential.key_enabled
			|| credential.revoked_at.is_some()
			|| credential.expires_at.is_some_and(|expires_at| expires_at <= Utc::now())
		{
			return Err(GatewayAuthFailure {
				error: GatewayAuthError::Invalid,
				owner: Some(RequestLogOwner {
					user_id: credential.user_id,
					team_id: credential.team_id,
					api_key_id: credential.key_id,
				}),
			});
		}
		if credential.last_used_at.is_none_or(|at| at < Utc::now() - chrono::Duration::minutes(1)) {
			Self::touch(pool, &credential.key_id).await;
		}
		let policy = GatewayRatePolicy::from_stored(
			credential.team_rules.0,
			credential.key_rules.0,
			credential.team_concurrency,
			credential.key_concurrency,
		)
		.map_err(|error| {
			tracing::error!(%error, team_id = %credential.team_id, key_id = %credential.key_id, "invalid gateway rate policy");
			GatewayAuthFailure::from(GatewayAuthError::Unavailable)
		})?;
		Ok(GatewayAuthContext {
			key_id: credential.key_id,
			user_id: credential.user_id,
			team_id: credential.team_id,
			scopes: credential.scopes.0,
			policy: Arc::new(policy),
		})
	}

	async fn find(pool: &PgPool, key_id: &Uuid) -> Result<Option<Self>, sqlx::Error> {
		sqlx::query_as!(
			Self,
			r#"
			SELECT
				k.id AS "key_id!",
				k.user_id,
				k.team_id,
				k.secret_hash,
				k.scopes AS "scopes!: Json<Vec<String>>",
				k.is_enabled AS "key_enabled!",
				k.expires_at,
				k.revoked_at,
				k.last_used_at,
				(k.user_id IS NULL OR tm.user_id IS NOT NULL) AS "is_member!",
				(u.disabled_at IS NOT NULL) AS "owner_disabled!",
				t.gateway_enabled AS "team_enabled!",
				(k.admin_disabled_at IS NOT NULL) AS "admin_disabled!",
				t.gateway_max_concurrent_requests AS team_concurrency,
				k.max_concurrent_requests AS key_concurrency,
				rules.team_rules AS "team_rules!: Json<Vec<GatewayRateRule>>",
				rules.key_rules AS "key_rules!: Json<Vec<GatewayRateRule>>"
			FROM gateway_api_keys k
			JOIN teams t ON t.id = k.team_id
			LEFT JOIN team_members tm ON tm.team_id = k.team_id AND tm.user_id = k.user_id
			LEFT JOIN users u ON u.id = k.user_id
			CROSS JOIN LATERAL (
				SELECT
					COALESCE(jsonb_agg(r.rule ORDER BY r.id) FILTER (WHERE r.team_id = t.id), '[]'::jsonb) AS team_rules,
					COALESCE(jsonb_agg(r.rule ORDER BY r.id) FILTER (WHERE r.api_key_id = k.id), '[]'::jsonb) AS key_rules
				FROM (
					SELECT id, team_id, api_key_id, jsonb_build_object('id', id, 'route_class', route_class, 'metric', metric, 'capacity', capacity, 'refill_period_seconds', refill_period_seconds) AS rule
					FROM gateway_rate_limit_rules
					WHERE is_enabled AND (team_id = t.id OR api_key_id = k.id)
				) r
			) rules
			WHERE k.id = $1
			"#,
			key_id
		)
		.fetch_optional(pool)
		.await
	}
}

impl GatewayProviderModel {
	/// Lists enabled models accessible through the key's pinned team.
	///
	/// Only the key's pinned team is considered.
	///
	/// # Errors
	///
	/// Returns an error when model-access storage cannot be queried.
	pub async fn list_for_context(pool: &PgPool, context: &GatewayAuthContext) -> Result<Vec<OpenAIModel>, sqlx::Error> {
		let models = sqlx::query_as!(
			Self,
			r#"
			SELECT DISTINCT
				p.name AS "provider_name!",
				m.model_id,
				m.created_at,
				COALESCE(sys_mc.capabilities, m.capabilities, '[]'::jsonb) AS "capabilities!: Json<Vec<String>>",
				COALESCE(sys_mc.output_modalities, m.output_modalities, '[]'::jsonb) AS "output_modalities!: Json<Vec<String>>"
			FROM models m
			JOIN providers p ON p.id = m.provider_id
			LEFT JOIN model_configs sys_mc ON sys_mc.model_id = m.id AND sys_mc.owner_id IS NULL
			WHERE m.is_enabled = TRUE
			  AND p.is_enabled = TRUE
			  AND EXISTS (
				SELECT 1
				FROM teams t
				LEFT JOIN team_model_access model_access
					ON model_access.team_id = t.id AND model_access.model_id = m.id
				LEFT JOIN team_model_access provider_access
					ON provider_access.team_id = t.id AND provider_access.provider_id = p.id
				WHERE ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.id AND tm.user_id = $1))
				  AND t.id = $2
				  AND (t.allow_all_models OR model_access.id IS NOT NULL OR provider_access.id IS NOT NULL)
			  )
			ORDER BY p.name, m.model_id
			"#,
			context.user_id,
			context.team_id
		)
		.fetch_all(pool)
		.await?;
		let hidden = GatewayModel::enabled_names(pool).await?;
		let mut listed: Vec<OpenAIModel> = models.into_iter().map(OpenAIModel::from).filter(|model| !hidden.contains(&model.id.to_lowercase())).collect();
		listed.extend(GatewayModel::list_for_gateway(pool, context).await?);
		let presets = Preset::list_for_gateway(pool, context).await?;
		if !presets.is_empty() {
			let model_ids: Vec<Uuid> = presets.iter().flat_map(Preset::model_ids).collect();
			let accessible: HashSet<Uuid> = Self::accessible_model_ids(pool, context, &model_ids).await?.into_iter().collect();
			for preset in &presets {
				let created = Some(u64::try_from(preset.updated_at.timestamp()).unwrap_or_default());
				let entry = |id: String| OpenAIModel {
					id,
					object: Some("model".to_string()),
					created,
					owned_by: Some(RESERVED_PROVIDER_NAME.to_string()),
					model_type: Some("chat".to_string()),
					capabilities: Vec::new(),
				};
				if preset.model_ids().any(|id| accessible.contains(&id)) {
					listed.push(entry(preset.key()));
				}
				let levels = preset.levels.iter().filter(|level| accessible.contains(&level.model_id));
				listed.extend(levels.map(|level| entry(format!("{}{PRESET_LEVEL_SEPARATOR}{}", preset.key(), level.key))));
			}
		}
		Ok(listed)
	}

	async fn accessible_model_ids(pool: &PgPool, context: &GatewayAuthContext, ids: &[Uuid]) -> Result<Vec<Uuid>, sqlx::Error> {
		sqlx::query_scalar(concat!(
			"SELECT m.id FROM models m JOIN providers p ON p.id = m.provider_id WHERE m.id = ANY($3) AND ",
			accessible_to_key!()
		))
		.bind(context.user_id)
		.bind(context.team_id)
		.bind(ids)
		.fetch_all(pool)
		.await
	}

	async fn resolve_model_by_id(pool: &PgPool, context: &GatewayAuthContext, model_id: &Uuid) -> Result<Option<ResolvedModel>, sqlx::Error> {
		sqlx::query_as::<_, ResolvedModel>(concat!(resolved_model_select!(), " WHERE m.id = $3 AND ", accessible_to_key!()))
			.bind(context.user_id)
			.bind(context.team_id)
			.bind(model_id)
			.fetch_optional(pool)
			.await
	}

	async fn resolve_preset(pool: &PgPool, context: &GatewayAuthContext, slug: &str, level: Option<&str>) -> Result<Option<GatewayInference>, sqlx::Error> {
		let Some(preset) = Preset::find_for_gateway(pool, context, slug).await? else {
			return Ok(None);
		};
		let public_model_id = match level {
			Some(level) => format!("{}{PRESET_LEVEL_SEPARATOR}{level}", preset.key()),
			None => preset.key(),
		};
		for candidate in preset.level_candidates(level) {
			let Some(model_id) = preset.model_at(candidate.as_deref()) else {
				continue;
			};
			let Some(model) = Self::resolve_model_by_id(pool, context, &model_id).await? else {
				continue;
			};
			let Some(preset) = preset.at_level(candidate.as_deref()) else {
				return Ok(None);
			};
			let mut inference = GatewayInference::from(model);
			inference.public_model_id = public_model_id;
			inference.preset = Some(GatewayPreset::from(preset));
			return Ok(Some(inference));
		}
		Ok(None)
	}

	/// Resolves a gateway model to its first target the key's team may use, in [`GatewayModelRoute::attempt_order`]
	/// with any active session pin first and targets cooling down last, and the other usable targets after it as
	/// fallbacks in that order.
	async fn resolve_route(
		pool: &PgPool,
		context: &GatewayAuthContext,
		route: GatewayModelRoute,
		pin_key: Option<&crate::types::conversation::MessageHash>,
	) -> Result<Option<GatewayInference>, sqlx::Error> {
		let pinned = match pin_key.filter(|_| route.targets.len() > 1) {
			Some(key) => crate::types::GatewayRoutePin::find(pool, &context.key_id, &route.id, key)
				.await
				.inspect_err(|error| tracing::warn!(%error, "failed to read a gateway model pin during admission"))
				.ok()
				.flatten(),
			None => None,
		};
		let order = attempt_order(&route.attempt_order(), pinned, |id| cooling_down(&route.id, id));
		let accessible: HashSet<Uuid> = Self::accessible_model_ids(pool, context, &order).await?.into_iter().collect();
		let mut usable = order.into_iter().filter(|id| accessible.contains(id));
		let Some(first) = usable.next() else { return Ok(None) };
		let Some(model) = Self::resolve_model_by_id(pool, context, &first).await? else {
			return Ok(None);
		};
		let mut inference = GatewayInference::from(model);
		inference.public_model_id = route.name;
		inference.gateway = Some(GatewayModelChoice {
			id: route.id,
			fallbacks: usable.collect(),
			retries: route.retries,
			first_chunk_timeout_ms: route.first_chunk_timeout_ms,
		});
		Ok(Some(inference))
	}

	/// Moves a gateway model request on to its next fallback target the key's team may still use, keeping its
	/// public name and budget; `false` when none is left.
	///
	/// # Errors
	///
	/// Returns the database error.
	pub async fn next_gateway_target(pool: &PgPool, context: &GatewayAuthContext, inference: &mut GatewayInference) -> Result<bool, sqlx::Error> {
		let Some(mut gateway) = inference.gateway.take() else { return Ok(false) };
		while !gateway.fallbacks.is_empty() {
			let model_id = gateway.fallbacks.remove(0);
			if let Some(model) = Self::resolve_model_by_id(pool, context, &model_id).await? {
				inference.target(GatewayInference::from(model));
				inference.gateway = Some(gateway);
				return Ok(true);
			}
		}
		inference.gateway = Some(gateway);
		Ok(false)
	}

	/// Points a gateway model request at its target `model_id` with a budget reservation of its own, for a fallback
	/// attempt. The reservation of the attempt before is released first (a no-op once usage was reported for it), so it
	/// never blocks this one; when the budget refuses, `inference` keeps its target without a reservation.
	///
	/// # Errors
	///
	/// Returns [`GatewayModelAccessError::NotFound`] when the key's team may no longer use the target, the budget's
	/// refusal, or the database error.
	pub async fn switch_gateway_target(pool: &PgPool, ledger: &BudgetLedger, context: &GatewayAuthContext, inference: &mut GatewayInference, model_id: &Uuid) -> Result<(), GatewayModelAccessError> {
		let model = Self::resolve_model_by_id(pool, context, model_id).await?.ok_or(GatewayModelAccessError::NotFound)?;
		inference.budget = BudgetAdmission::default();
		inference.budget = ledger.reserve_for_model(pool, context.budget_subject(), model_id, inference.estimate.clone()).await?;
		inference.target(GatewayInference::from(model));
		Ok(())
	}

	/// Resolves one enabled provider/model identifier accessible to the context.
	///
	/// The stored model id and the legacy `provider/stored-id` form both resolve,
	/// matched case-insensitively. An id matching more than one accessible model
	/// resolves to `None`.
	///
	/// # Errors
	///
	/// Returns an error when model-access storage cannot be queried.
	pub async fn resolve_accessible(pool: &PgPool, context: &GatewayAuthContext, requested_id: &str) -> Result<Option<Uuid>, sqlx::Error> {
		match Self::resolve_inference(pool, context, requested_id).await {
			Ok(inference) => Ok(Some(inference.model_id)),
			Err(GatewayModelAccessError::Database(error)) => Err(error),
			Err(_) => Ok(None),
		}
	}

	async fn resolve_model(pool: &PgPool, context: &GatewayAuthContext, requested_id: &str) -> Result<Option<ResolvedModel>, sqlx::Error> {
		let mut matches = sqlx::query_as::<_, ResolvedModel>(concat!(
			resolved_model_select!(),
			" WHERE (m.model_id = $3 OR LOWER(p.name || '/' || m.model_id) = LOWER($3)) AND ",
			accessible_to_key!(),
			" LIMIT 2"
		))
		.bind(context.user_id)
		.bind(context.team_id)
		.bind(requested_id)
		.fetch_all(pool)
		.await?;
		Ok(if matches.len() == 1 { matches.pop() } else { None })
	}

	/// Resolves one accessible model into the bounds gateway inference needs.
	///
	/// # Errors
	///
	/// Returns [`GatewayModelAccessError::NotFound`] for inaccessible or ambiguous
	/// models and a database error when model access cannot be queried.
	pub async fn resolve_inference(pool: &PgPool, context: &GatewayAuthContext, requested_id: &str) -> Result<GatewayInference, GatewayModelAccessError> {
		Self::resolve_inference_with_pin(pool, context, requested_id, None).await
	}

	/// Like [`Self::resolve_inference_with_pin`], using `cache` to avoid repeated database lookups for plain models.
	///
	/// # Errors
	///
	/// Returns [`GatewayModelAccessError::NotFound`] when the model is unknown or inaccessible, or the database error.
	pub async fn resolve_inference_with_pin_cached(
		pool: &PgPool,
		cache: &super::GatewayCache,
		context: &GatewayAuthContext,
		requested_id: &str,
		pin_key: Option<&crate::types::conversation::MessageHash>,
	) -> Result<GatewayInference, GatewayModelAccessError> {
		if let Some(model) = cache.get_model(context, requested_id) {
			return Ok(GatewayInference::from(model.as_ref()));
		}
		let epoch = super::cache::models_epoch();
		let mut inference = Self::resolve_inference_with_pin(pool, context, requested_id, pin_key).await?;
		if cache.is_enabled() && inference.preset.is_none() && inference.gateway.is_none() {
			let cached_pricing = crate::types::models::ModelPricing::resolve_cached_pricing(&inference).await;
			inference.cached_pricing = Some(cached_pricing.clone());
			cache.put_model(
				context,
				requested_id,
				Arc::new(ResolvedModel {
					id: inference.model_id,
					provider_id: inference.provider_id,
					provider_kind: inference.provider_kind.clone(),
					override_pricing: None,
					cached_pricing: Some(cached_pricing),
					engine_model_id: inference.engine_model_id.clone(),
					provider_name: inference.provider_name.clone(),
					max_tokens: inference.max_output_tokens.and_then(|value| i32::try_from(value).ok()),
					context_length: inference.context_length.and_then(|value| i32::try_from(value).ok()),
				}),
				epoch,
			);
		}
		Ok(inference)
	}

	/// Like [`Self::resolve_inference`], preferring the conversation's pinned target when `pin_key` is already known
	/// from request headers.
	///
	/// # Errors
	///
	/// Returns [`GatewayModelAccessError::NotFound`] when the model is unknown or inaccessible, or the database error.
	pub async fn resolve_inference_with_pin(
		pool: &PgPool,
		context: &GatewayAuthContext,
		requested_id: &str,
		pin_key: Option<&crate::types::conversation::MessageHash>,
	) -> Result<GatewayInference, GatewayModelAccessError> {
		if let Some((slug, level)) = preset_key_parts(requested_id) {
			return Self::resolve_preset(pool, context, slug, level).await?.ok_or(GatewayModelAccessError::NotFound);
		}
		match GatewayModel::find_name(pool, requested_id).await? {
			Some(GatewayName::Route(route)) => return Self::resolve_route(pool, context, route, pin_key).await?.ok_or(GatewayModelAccessError::NotFound),
			Some(GatewayName::ModelAlias(model_id)) => {
				let model = Self::resolve_model_by_id(pool, context, &model_id).await?.ok_or(GatewayModelAccessError::NotFound)?;
				return Ok(model.into());
			}
			None => {}
		}
		let model = Self::resolve_model(pool, context, requested_id).await?.ok_or(GatewayModelAccessError::NotFound)?;
		Ok(model.into())
	}

	/// Reserves the estimated cost of a resolved model against the key's budgets.
	///
	/// Free models bypass budget enforcement. Paid requests are admitted while
	/// every blocking budget has room, and the reservation travels with the
	/// returned inference.
	///
	/// # Errors
	///
	/// Returns [`GatewayModelAccessError::BudgetExceeded`] for blocked budgets,
	/// [`GatewayModelAccessError::BudgetUnavailable`] when reservation stopped, and
	/// a database error when policy evaluation fails.
	pub async fn authorize_inference(
		pool: &PgPool,
		ledger: &BudgetLedger,
		context: &GatewayAuthContext,
		mut inference: GatewayInference,
		tokens: TokenEstimate,
	) -> Result<GatewayInference, GatewayModelAccessError> {
		Self::reserve_budget(pool, ledger, context, &mut inference, tokens).await?;
		Ok(inference)
	}

	/// Reserves budget for an inference in place, using cached budget definitions and ledger spend when enabled.
	///
	/// # Errors
	/// Fails like [`GatewayProviderModel::authorize_inference`].
	pub async fn reserve_budget_cached(
		state: &crate::types::JobState,
		context: &GatewayAuthContext,
		inference: &mut GatewayInference,
		tokens: TokenEstimate,
	) -> Result<(), GatewayModelAccessError> {
		if state.budget_ledger.is_closed() {
			return Err(GatewayModelAccessError::BudgetUnavailable);
		}
		if !state.gateway_cache.is_enabled() {
			return Self::reserve_budget(&state.db, &state.budget_ledger, context, inference, tokens).await;
		}
		let subject = context.budget_subject();
		let cached_defs = state.gateway_cache.get_budgets(subject);
		if cached_defs.as_ref().is_some_and(|defs| defs.is_empty()) {
			inference.budget = BudgetAdmission::default();
			return Ok(());
		}
		let Some(estimated_cost) = crate::types::models::ModelPricing::charged_estimate_resolved(inference, tokens).await else {
			inference.budget = BudgetAdmission::default();
			return Ok(());
		};
		let budget_epoch = super::cache::budgets_epoch();
		if let Some(defs) = cached_defs.as_ref() {
			let specs = crate::types::Budget::specs_from_defs(subject.user_id, defs);
			let request = crate::types::CachedAdmitRequest {
				estimated_cost,
				budget_epoch,
				spend_ttl: state.gateway_cache.ttl(),
				within: None,
			};
			if let Some(admission) = state.budget_ledger.try_admit_cached(specs, request).await? {
				inference.budget = admission;
				return Ok(());
			}
		}
		let load = state.budget_ledger.start_load();
		let defs = match cached_defs {
			Some(defs) => defs,
			None => {
				let loaded = Arc::new(crate::types::Budget::cached_defs(&state.db, subject).await?);
				state.gateway_cache.put_budgets(subject, Arc::clone(&loaded), budget_epoch);
				loaded
			}
		};
		if defs.is_empty() {
			inference.budget = BudgetAdmission::default();
			return Ok(());
		}
		let (seeds, snapshot) = crate::types::Budget::seeds_from_defs(&state.db, subject.user_id, &defs).await?;
		let request = crate::types::SeedAdmitRequest {
			estimated_cost,
			epoch: load.epoch(),
			budget_epoch,
			within: None,
			snapshot,
		};
		inference.budget = state.budget_ledger.admit_and_seed(seeds, request).await?;
		drop(load);
		Ok(())
	}

	/// Reserves budget for an inference in place, keeping it available when the reservation fails.
	///
	/// # Errors
	///
	/// Fails like [`GatewayProviderModel::authorize_inference`].
	pub async fn reserve_budget(
		pool: &PgPool,
		ledger: &BudgetLedger,
		context: &GatewayAuthContext,
		inference: &mut GatewayInference,
		tokens: TokenEstimate,
	) -> Result<(), GatewayModelAccessError> {
		let Some(estimated_cost) = crate::types::models::ModelPricing::charged_estimate_resolved(inference, tokens).await else {
			inference.budget = BudgetAdmission::default();
			return Ok(());
		};
		inference.budget = ledger
			.reserve(
				pool,
				crate::types::BudgetRequest {
					subject: context.budget_subject(),
					estimated_cost,
					within: None,
				},
			)
			.await?;
		Ok(())
	}
}

struct ParsedToken<'a> {
	key_id: Uuid,
	secret: &'a str,
}

fn parse_token(token: &str) -> Option<ParsedToken<'_>> {
	let remainder = token.strip_prefix("oxc_")?;
	let (key_id, secret) = remainder.split_once('_')?;
	(secret.len() >= 32).then_some(ParsedToken {
		key_id: Uuid::parse_str(key_id).ok()?,
		secret,
	})
}
