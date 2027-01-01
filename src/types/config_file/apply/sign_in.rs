use super::{Applied, ApplyError, Changes};
use crate::types::config_file::check::ResolvedConfig;
use crate::types::config_file::entries::{EntityKind, ManagedEntity};
use crate::types::config_file::matcher::Matcher;
use crate::types::oauth::{OAuthProvider, ResolvedEndpoints, SaveOAuthProviderRequest};
use crate::utils::oauth::{OAuthError, resolve_endpoints};
use futures_util::future::join_all;
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::BTreeMap;

/// The addresses of each sign-in provider of the file, or why its issuer did not tell them.
pub type Endpoints = BTreeMap<String, Result<ResolvedEndpoints, OAuthError>>;

impl ResolvedConfig {
	/// Asks the issuers for the addresses the file leaves out. Runs before the transaction, because a slow issuer must not
	/// hold locks. An issuer that does not answer keeps the addresses it told before.
	pub(super) async fn sign_in_endpoints(&self, pool: &PgPool) -> Result<Endpoints, sqlx::Error> {
		if self.sign_in.is_empty() {
			return Ok(Endpoints::new());
		}
		let stored = OAuthProvider::list(pool).await?;
		let resolved = self.sign_in.iter().map(|(slug, request)| {
			let known = stored.iter().find(|provider| provider.slug == *slug);
			async move {
				if let Some(endpoints) = request.endpoints.complete() {
					return (slug.clone(), Ok(endpoints));
				}
				let discovered = resolve_endpoints(&request.endpoints).await;
				let endpoints = discovered.or_else(|error| known.filter(|provider| provider.issuer_url == request.endpoints.issuer_url).map(OAuthProvider::endpoints).ok_or(error));
				(slug.clone(), endpoints)
			}
		});
		Ok(join_all(resolved).await.into_iter().collect())
	}

	/// Creates and updates the sign-in providers of the file and disables those that left it. A provider without known
	/// addresses stays as it is, except that the file can turn it off, and is tried again at the next start.
	pub(super) async fn apply_sign_in(&self, tx: &mut Transaction<'_, Postgres>, endpoints: Endpoints, applied: &mut Applied) -> Result<Vec<ManagedEntity>, ApplyError> {
		let stored = OAuthProvider::lock_all(tx).await?;
		let mut matcher = Matcher::new(tx, EntityKind::SignIn, &stored, &self.sign_in).await?;
		let mut changes = Changes::default();
		let mut entities = Vec::with_capacity(self.sign_in.len());
		for (slug, endpoints) in endpoints {
			let Some(request) = self.sign_in.get(&slug) else {
				continue;
			};
			let known = matcher.find(&slug, &slug);
			changes.adopt(&request.name, known.is_some_and(|(_, adopted)| adopted));
			let known = known.map(|(provider, _)| provider);
			let id = match (known, endpoints) {
				(Some(provider), Ok(endpoints)) => {
					if !matches(provider, request, &endpoints) {
						OAuthProvider::update_in(&mut **tx, provider.id, request, &endpoints).await?;
						changes.updated.push(request.name.clone());
					}
					Some(provider.id)
				}
				(None, Ok(endpoints)) => {
					changes.created.push(request.name.clone());
					Some(OAuthProvider::create(&mut **tx, request, &endpoints).await?.id)
				}
				(known, Err(error)) => {
					applied.unreachable.push((slug.clone(), error.to_string()));
					if let Some(provider) = known.filter(|provider| provider.enabled && !request.enabled) {
						provider.disable(&mut **tx).await?;
						changes.updated.push(request.name.clone());
					}
					known.map(|provider| provider.id)
				}
			};
			entities.extend(id.map(|id| ManagedEntity::new(EntityKind::SignIn, &slug, id)));
		}
		for provider in matcher.removed() {
			if provider.enabled {
				provider.disable(&mut **tx).await?;
			}
			changes.removed.push(provider.name.clone());
		}
		applied.add(EntityKind::SignIn, changes);
		Ok(entities)
	}
}

/// Whether the provider already is what the file describes. A secret that cannot be decrypted counts as different.
fn matches(provider: &OAuthProvider, request: &SaveOAuthProviderRequest, endpoints: &ResolvedEndpoints) -> bool {
	provider.name == request.name
		&& provider.icon == request.icon
		&& provider.endpoints() == *endpoints
		&& provider.client_id == request.client_id
		&& provider.scopes == request.scopes
		&& provider.claim_mapping.0 == request.claim_mapping
		&& provider.trust_email == request.trust_email
		&& provider.allow_registration == request.allow_registration
		&& provider.enabled == request.enabled
		&& provider.plain_client_secret().ok() == request.client_secret
}
