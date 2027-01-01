use super::yaml::{Fields, Node};
use super::{Exporter, LeftOutReason, own_name, word};
use crate::types::config_file::entries::EntityKind;
use crate::types::oauth::{ClaimMapping, OAuthPresetResponse, OAuthProvider};
use crate::types::permissions::NAMES;
use crate::types::{Role, RoleResponse, Team};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const USUAL_SCOPES: [&str; 3] = ["openid", "email", "profile"];

/// A limit of the API keys of a team: what it counts, its capacity and its period in seconds.
#[derive(Debug, sqlx::FromRow)]
struct TeamLimit {
	team_id: Uuid,
	route_class: String,
	metric: String,
	capacity: i64,
	refill_period_seconds: i32,
}

/// What teams may use besides their own row.
struct TeamAccess {
	/// The providers and models of each team.
	granted: Vec<(Uuid, Option<Uuid>, Option<Uuid>)>,
	/// Whether the API keys of each team work, and how many requests they may run at once.
	gateway: HashMap<Uuid, (bool, Option<i32>)>,
	limits: Vec<TeamLimit>,
}

impl Exporter<'_> {
	pub(super) async fn sign_in(&mut self) -> Result<Fields, sqlx::Error> {
		let with_token: Vec<Uuid> = sqlx::query_scalar("SELECT DISTINCT oauth_provider_id FROM scim_tokens WHERE revoked_at IS NULL").fetch_all(&mut *self.tx).await?;
		let mut section = Fields::default();
		for provider in OAuthProvider::list(&mut *self.tx).await? {
			if self.skipped.has(EntityKind::SignIn, &provider.id) {
				continue;
			}
			if with_token.contains(&provider.id) {
				self.leave_out(LeftOutReason::ScimToken, &provider.name);
			}
			let fields = self.sign_in_provider(&provider);
			section = section.set(provider.slug, fields);
		}
		Ok(section)
	}

	fn sign_in_provider(&mut self, provider: &OAuthProvider) -> Fields {
		let preset = OAuthProvider::presets().into_iter().find(|preset| preset.slug == provider.slug);
		let usual_name = preset.as_ref().map_or(provider.slug.as_str(), |preset| preset.name.as_str());
		let usual_icon = preset.as_ref().and_then(|preset| preset.icon.as_ref());
		let usual_scopes = preset.as_ref().map_or_else(|| USUAL_SCOPES.map(str::to_owned).to_vec(), |preset| preset.scopes.clone());
		let usual_claims = preset.as_ref().map(|preset| preset.claim_mapping.clone()).unwrap_or_default();
		Fields::default()
			.maybe("name", own_name(&provider.name, usual_name))
			.maybe("icon", provider.icon.as_ref().filter(|icon| Some(*icon) != usual_icon).map(String::as_str))
			.maybe("endpoints", endpoints(provider, preset.as_ref()))
			.set("client_id", provider.client_id.as_str())
			.set("client_secret", self.secret(&provider.slug, "client_secret"))
			.unless("scopes", provider.scopes.clone(), &usual_scopes)
			.filled("claim_mapping", claims(&provider.claim_mapping.0, &usual_claims))
			.unless("trust_email", provider.trust_email, &false)
			.unless("allow_registration", provider.allow_registration, &true)
			.unless("enabled", provider.enabled, &true)
	}

	/// A built-in role nobody changed is left out: in the file it would miss permissions that later releases add to it.
	pub(super) async fn roles(&mut self) -> Result<Fields, sqlx::Error> {
		let mut section = Fields::default();
		let roles = Role::list_detailed(&mut *self.tx).await?;
		for role in roles.into_iter().filter(|role| !is_as_delivered(role)) {
			if let Some(key) = self.key(EntityKind::Role, &role.id) {
				let fields = Fields::default().maybe("name", own_name(&role.name, &key)).set("permissions", role.permissions);
				section = section.set(key, fields);
			}
		}
		Ok(section)
	}

	pub(super) async fn teams(&mut self) -> Result<Fields, sqlx::Error> {
		let teams: Vec<Team> = sqlx::query_as("SELECT * FROM teams ORDER BY created_at, id").fetch_all(&mut *self.tx).await?;
		let gateway: Vec<(Uuid, bool, Option<i32>)> = sqlx::query_as("SELECT id, gateway_enabled, gateway_max_concurrent_requests FROM teams").fetch_all(&mut *self.tx).await?;
		let access = TeamAccess {
			granted: sqlx::query_as("SELECT team_id, provider_id, model_id FROM team_model_access").fetch_all(&mut *self.tx).await?,
			gateway: gateway.into_iter().map(|(id, enabled, concurrency)| (id, (enabled, concurrency))).collect(),
			limits: sqlx::query_as(
				"SELECT team_id, route_class, metric, capacity, refill_period_seconds FROM gateway_rate_limit_rules \
				 WHERE team_id IS NOT NULL AND is_enabled ORDER BY route_class, metric, refill_period_seconds",
			)
			.fetch_all(&mut *self.tx)
			.await?,
		};
		let mut section = Fields::default();
		for team in teams {
			if let Some(key) = self.key(EntityKind::Team, &team.id) {
				let fields = self.team(&key, &team, &access);
				section = section.set(key, fields);
			}
		}
		Ok(section)
	}

	fn team(&self, key: &str, team: &Team, access: &TeamAccess) -> Fields {
		let granted = || access.granted.iter().filter(|(id, _, _)| *id == team.id);
		let providers: Vec<Uuid> = granted().filter_map(|(_, provider, _)| *provider).collect();
		let models: Vec<Uuid> = granted().filter_map(|(_, _, model)| *model).collect();
		let routing = Fields::default()
			.maybe("selector_enabled", team.provider_selector_enabled)
			.filled("allowed_providers", word(&team.allowed_upstream_providers));
		Fields::default()
			.maybe("name", own_name(&team.name, key))
			.maybe("description", team.description.as_deref())
			.unless("all_models", team.allow_all_models, &false)
			.filled("providers", self.named(&providers, |names, id| names.key(EntityKind::Provider, id)))
			.filled("models", self.named(&models, super::names::Names::model))
			.maybe("default_model", self.model(team.default_model_id))
			.filled("provider_routing", routing)
			.filled("gateway", access.gateway_of(&team.id))
	}
}

impl TeamAccess {
	/// What the API keys of the team may do; empty when they are not limited.
	fn gateway_of(&self, id: &Uuid) -> Fields {
		let (enabled, concurrency) = self.gateway.get(id).copied().unwrap_or((true, None));
		let limits = self.limits.iter().filter(|limit| limit.team_id == *id).map(|limit| {
			Fields::default()
				.unless("route_class", limit.route_class.clone(), &"inference".to_owned())
				.set("metric", limit.metric.as_str())
				.set("capacity", limit.capacity)
				.set("refill_period_seconds", limit.refill_period_seconds)
		});
		Fields::default()
			.unless("enabled", enabled, &true)
			.maybe("max_concurrent_requests", concurrency)
			.filled("limits", limits.collect::<Vec<_>>())
	}
}

/// Whether it is a built-in role with the permissions that a new installation gives it.
fn is_as_delivered(role: &RoleResponse) -> bool {
	let is_usual = |permission: &str| match role.name.as_str() {
		"admin" => ["admin.*", "settings.*"].contains(&permission) || permission.starts_with("admin.developer."),
		_ => permission.starts_with("settings.") && permission != "settings.*",
	};
	let usual: HashSet<&str> = NAMES.iter().copied().filter(|permission| is_usual(permission)).collect();
	role.is_builtin && usual == role.permissions.iter().map(String::as_str).collect()
}

/// The addresses of the provider, unless they are the known ones of its preset.
fn endpoints(provider: &OAuthProvider, preset: Option<&OAuthPresetResponse>) -> Option<Node> {
	let stored = provider.endpoints();
	let is_usual = preset.is_some_and(|preset| {
		let usual = &preset.endpoints;
		let direct = [&usual.authorization_url, &usual.token_url, &usual.userinfo_url];
		let stored_direct = [&stored.authorization_url, &stored.token_url, &stored.userinfo_url];
		usual.issuer_url == stored.issuer_url && direct.iter().zip(stored_direct).all(|(usual, stored)| usual.as_ref().is_none_or(|usual| usual == stored))
	});
	let endpoints = Fields::default()
		.maybe("issuer_url", stored.issuer_url)
		.set("authorization_url", stored.authorization_url)
		.set("token_url", stored.token_url)
		.set("userinfo_url", stored.userinfo_url);
	(!is_usual).then(|| endpoints.into())
}

fn claims(stored: &ClaimMapping, usual: &ClaimMapping) -> Fields {
	Fields::default()
		.unless("subject", stored.subject.clone(), &usual.subject)
		.unless("email", stored.email.clone(), &usual.email)
		.unless("email_verified", stored.email_verified.clone(), &usual.email_verified)
		.unless("name", stored.name.clone(), &usual.name)
		.unless("avatar", stored.avatar.clone(), &usual.avatar)
		.unless("groups", stored.groups.clone(), &usual.groups)
}
