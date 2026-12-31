use super::gateway::resolved_team_gateway;
use super::{Checker, MAX_KEY_LEN, valid_key};
use crate::types::config_file::access::{EndpointsSection, RoleSection, SignInSection, TeamSection};
use crate::types::config_file::entries::TeamAccess;
use crate::types::config_file::problem::{FieldPath, Finding, closest};
use crate::types::config_file::provider::ProviderSection;
use crate::types::config_file::reference::ConfigText;
use crate::types::oauth::{ClaimMapping, OAuthEndpoints, OAuthPresetResponse, OAuthProvider, SaveOAuthProviderRequest, is_valid_slug};
use crate::types::{MAX_ROLE_NAME_LEN, ManagedTeam, ManagedTeamGateway, SaveRoleRequest, TeamProviderRouting, normalize_allowlists, permissions};
use crate::utils::outbound::{PRIVATE_HOSTS_VARIABLE, is_allowed_ip};
use std::collections::BTreeMap;

const MAX_SIGN_IN_NAME_LEN: usize = 100;
const MAX_TEAM_NAME_LEN: usize = 100;
const DEFAULT_SCOPES: [&str; 3] = ["openid", "email", "profile"];

/// A team of the file and what it may use.
#[derive(Debug)]
pub struct ResolvedTeam {
	pub team: ManagedTeam,
	pub access: TeamAccess,
	/// `None` leaves what its API keys may do to the developer pages.
	pub gateway: Option<ManagedTeamGateway>,
}

impl Checker<'_> {
	pub(super) fn sign_in_providers(&mut self, path: &FieldPath, providers: &BTreeMap<String, SignInSection>) -> BTreeMap<String, SaveOAuthProviderRequest> {
		let requests = providers
			.iter()
			.filter_map(|(slug, provider)| Some((slug.clone(), self.sign_in_provider(&path.join(slug.as_str()), slug, provider)?)));
		requests.collect()
	}

	fn sign_in_provider(&mut self, path: &FieldPath, slug: &str, provider: &SignInSection) -> Option<SaveOAuthProviderRequest> {
		if !is_valid_slug(slug) {
			self.error(
				path,
				"The key is not allowed, because it is part of the address of the login page.",
				"Use up to 50 lowercase letters, digits or `-`, and start with a letter or digit.",
			);
		}
		let preset = OAuthProvider::presets().into_iter().find(|preset| preset.slug == slug);
		let name = provider.name.as_deref().or(preset.as_ref().map(|preset| preset.name.as_str())).unwrap_or(slug).trim().to_owned();
		if name.is_empty() || name.chars().count() > MAX_SIGN_IN_NAME_LEN {
			self.error(&path.join("name"), "The name is not allowed.", format!("Use 1 to {MAX_SIGN_IN_NAME_LEN} characters."));
		}
		let endpoints = self.endpoints(&path.join("endpoints"), provider.endpoints.as_ref(), preset.as_ref());
		let client_id_path = path.join("client_id");
		let client_id = self.text(&client_id_path, provider.client_id.as_ref()).map(|id| id.trim().to_owned());
		let secret_path = path.join("client_secret");
		let client_secret = self.secret(&secret_path, provider.client_secret.as_ref());
		for (path, value) in [(&client_id_path, &client_id), (&secret_path, &client_secret)] {
			if value.as_ref().is_some_and(String::is_empty) {
				self.error(path, "The text is empty.", "Enter the value the provider shows for this app.");
			}
		}
		if self.is_broken(path) {
			return None;
		}
		let scopes = match (&provider.scopes, &preset) {
			(Some(scopes), _) => scopes.clone(),
			(None, Some(preset)) => preset.scopes.clone(),
			(None, None) => DEFAULT_SCOPES.map(str::to_owned).to_vec(),
		};
		Some(SaveOAuthProviderRequest {
			slug: slug.to_owned(),
			name,
			icon: provider.icon.clone().or(preset.as_ref().and_then(|preset| preset.icon.clone())),
			endpoints: endpoints?,
			client_id: client_id?,
			client_secret: Some(client_secret?),
			scopes,
			claim_mapping: claim_mapping(provider, preset.map(|preset| preset.claim_mapping).unwrap_or_default()),
			trust_email: provider.trust_email,
			allow_registration: provider.allow_registration,
			enabled: provider.enabled,
		})
	}

	fn endpoints(&mut self, path: &FieldPath, endpoints: Option<&EndpointsSection>, preset: Option<&OAuthPresetResponse>) -> Option<OAuthEndpoints> {
		let Some(endpoints) = endpoints else {
			if preset.is_none() {
				self.add(
					path,
					Finding::error("missing_field", "The field `endpoints` is missing.", "Add `endpoints` with the `issuer_url` of the provider."),
				);
			}
			return preset.map(|preset| preset.endpoints.clone());
		};
		let direct = [&endpoints.authorization_url, &endpoints.token_url, &endpoints.userinfo_url];
		if endpoints.issuer_url.is_none() && direct.iter().any(|url| url.is_none()) {
			self.error(
				path,
				"The addresses of the provider are incomplete.",
				"Add `issuer_url`, or all of `authorization_url`, `token_url` and `userinfo_url`.",
			);
		}
		Some(OAuthEndpoints {
			issuer_url: self.sign_in_address(&path.join("issuer_url"), endpoints.issuer_url.as_ref()),
			authorization_url: self.sign_in_address(&path.join("authorization_url"), endpoints.authorization_url.as_ref()),
			token_url: self.sign_in_address(&path.join("token_url"), endpoints.token_url.as_ref()),
			userinfo_url: self.sign_in_address(&path.join("userinfo_url"), endpoints.userinfo_url.as_ref()),
		})
	}

	/// The server only contacts sign-in providers over https at public addresses, unless its environment says otherwise.
	fn sign_in_address(&mut self, path: &FieldPath, address: Option<&ConfigText>) -> Option<String> {
		let address = self.web_address(path, address)?;
		let url = reqwest::Url::parse(&address).ok()?;
		let host = url.host_str().unwrap_or_default().trim_matches(['[', ']']);
		let is_private = url.scheme() != "https" || host.parse().is_ok_and(|ip| !is_allowed_ip(ip, false));
		if is_private && !self.references.is_on(PRIVATE_HOSTS_VARIABLE) {
			let finding = Finding::warning(
				"private_address",
				"Sign-in providers in a private network or without https are blocked.",
				format!("Use a public https address, or set `{PRIVATE_HOSTS_VARIABLE}=true` in the environment of the server."),
			);
			self.add(path, finding);
		}
		Some(address)
	}

	pub(super) fn roles(&mut self, path: &FieldPath, roles: &BTreeMap<String, RoleSection>) -> BTreeMap<String, SaveRoleRequest> {
		self.names(path, "role", MAX_ROLE_NAME_LEN, roles.iter().map(|(key, role)| (key.as_str(), role.name.as_deref())));
		let mut resolved = BTreeMap::new();
		for (key, role) in roles {
			let path = path.join(key.as_str());
			self.key(&path, key);
			let permissions = role.permissions.clone().unwrap_or_default();
			for (index, permission) in permissions.iter().enumerate() {
				if !permissions::NAMES.contains(&permission.as_str()) {
					let fix = closest(permission, permissions::NAMES.iter().copied()).map_or_else(
						|| "Use a permission the page Settings > Roles lists, such as `admin.users.view`.".to_owned(),
						|suggestion| format!("Did you mean `{suggestion}`?"),
					);
					let finding = Finding::error("not_allowed", format!("The permission `{permission}` does not exist."), fix);
					self.add(&path.join("permissions").join(index), finding);
				}
			}
			let request = SaveRoleRequest {
				name: role.name.as_deref().unwrap_or(key).trim().to_owned(),
				permissions,
			};
			resolved.insert(key.clone(), request);
		}
		resolved
	}

	pub(super) fn teams(&mut self, path: &FieldPath, teams: &BTreeMap<String, TeamSection>, providers: &BTreeMap<String, ProviderSection>) -> BTreeMap<String, ResolvedTeam> {
		self.names(path, "team", MAX_TEAM_NAME_LEN, teams.iter().map(|(key, team)| (key.as_str(), team.name.as_deref())));
		teams
			.iter()
			.map(|(key, team)| {
				let path = path.join(key.as_str());
				self.key(&path, key);
				self.team_access(&path, team, providers);
				if let Some(gateway) = &team.gateway {
					self.team_gateway(&path.join("gateway"), gateway);
				}
				(key.clone(), resolved_team(key, team))
			})
			.collect()
	}

	fn team_access(&mut self, path: &FieldPath, team: &TeamSection, providers: &BTreeMap<String, ProviderSection>) {
		for (field, names) in [("providers", &team.providers), ("models", &team.models)] {
			let path = path.join(field);
			if team.all_models && !names.is_empty() {
				let message = "The list has no effect, because the team may use every model.";
				self.add(&path, Finding::warning("ignored", message, format!("Remove `{field}` or `all_models`.")));
			}
			for (index, name) in names.iter().enumerate() {
				let path = path.join(index);
				if field == "models" {
					self.model_reference(&path, name, providers);
				} else {
					self.provider_reference(&path, name, providers);
				}
			}
		}
		if let Some(model) = &team.default_model {
			self.model_reference(&path.join("default_model"), model, providers);
		}
		self.allowed_providers(&path.join("provider_routing").join("allowed_providers"), &team.provider_routing.allowed_providers);
	}

	pub(super) fn team_reference(&mut self, path: &FieldPath, team: &str, teams: &BTreeMap<String, TeamSection>) {
		if teams.contains_key(team) {
			return;
		}
		let fix = closest(team, teams.keys().map(String::as_str)).map_or_else(
			|| "Add it under `teams`, or make sure a team with this name exists in the settings pages.".to_owned(),
			|suggestion| format!("Did you mean `{suggestion}`?"),
		);
		self.add(path, Finding::warning("unknown_team", format!("The team `{team}` is not in this file."), fix));
	}

	/// The key names the entry in the database, so it must be short and plain.
	pub(super) fn key(&mut self, path: &FieldPath, key: &str) {
		if !valid_key(key) {
			self.error(
				path,
				"The key is not allowed.",
				format!("Use up to {MAX_KEY_LEN} lowercase letters, digits, `-` or `_`, and start with a letter or digit."),
			);
		}
	}
}

fn claim_mapping(provider: &SignInSection, usual: ClaimMapping) -> ClaimMapping {
	let claims = &provider.claim_mapping;
	let claim = |own: &Option<String>, usual: String| own.clone().unwrap_or(usual);
	ClaimMapping {
		subject: claim(&claims.subject, usual.subject),
		email: claim(&claims.email, usual.email),
		email_verified: claim(&claims.email_verified, usual.email_verified),
		name: claim(&claims.name, usual.name),
		avatar: claim(&claims.avatar, usual.avatar),
		groups: claim(&claims.groups, usual.groups),
	}
}

fn resolved_team(key: &str, team: &TeamSection) -> ResolvedTeam {
	let allowed = &team.provider_routing.allowed_providers;
	ResolvedTeam {
		team: ManagedTeam {
			name: team.name.as_deref().unwrap_or(key).trim().to_owned(),
			description: team.description.as_deref().map(str::trim).filter(|text| !text.is_empty()).map(str::to_owned),
			all_models: team.all_models,
			provider_routing: TeamProviderRouting {
				selector_enabled: team.provider_routing.selector_enabled,
				allowed_providers: normalize_allowlists(allowed).unwrap_or_default(),
			},
		},
		access: TeamAccess {
			providers: team.providers.clone(),
			models: team.models.clone(),
			default_model: team.default_model.clone(),
			gateway: team.gateway.is_some(),
		},
		gateway: team.gateway.as_ref().map(resolved_team_gateway),
	}
}
