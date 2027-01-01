mod access;
mod costs;
mod gateway;
mod guardrails;
mod knowledge;
mod notices;
mod presets;
mod scim;
mod tools;
mod translations;

pub use access::ResolvedTeam;
pub use costs::ResolvedBudget;
pub use gateway::ResolvedGateway;
pub use guardrails::ResolvedGuardrail;
pub use knowledge::{ResolvedKnowledge, ResolvedKnowledgeBase};
pub use notices::ResolvedNotice;
pub use presets::ResolvedPreset;
pub use tools::ResolvedTools;

use super::document::Document;
use super::problem::{FieldPath, Finding, Problem, Severity, closest};
use super::provider::{AwsSection, ProviderSection};
use super::reference::{ConfigText, IconImage, References};
use super::schema::check_shape;
use super::settings::{SettingsSection, StoredSettings};
use super::access::TeamSection;
use super::costs::ModelSection;
use super::{ConfigFile, FirstAdmin};
use crate::types::oauth::SaveOAuthProviderRequest;
use crate::types::tools::ManagedMcpServer;
use crate::types::providers::{
	AUTH_HEADERS, AwsRequest, CreateProviderRequest, FixedModel, MAX_PATHS, Protocol, Provider, ProviderKind, ProviderReportedCost, ReportedCostUnit, aws_region_fits,
	google_auth_allowed, pricing_regions, valid_model_id, valid_path, valid_region, valid_source, valid_vendor,
};
use crate::types::{MAX_ALLOWED_PROVIDERS, ManagedTranslation, SaveRoleRequest, is_reserved_model_id, is_reserved_provider_name, valid_slug};
use crate::utils::auth::{validate_email, validate_password, validate_username};
use crate::utils::encryption::keeps_stored_secret;
use crate::utils::outbound::is_allowed_ip;
use reqwest::header::{HeaderName, HeaderValue};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};

const MAX_KEY_LEN: usize = 64;
const MAX_NAME_LEN: usize = 100;
const MAX_URL_LEN: usize = 500;

/// Checks a configuration file without the database and the network, and returns every problem in the order of the file.
///
/// What only the running server can know, such as whether a provider accepts its key, is not checked; what depends on
/// the place of the check, such as a missing environment variable, is as severe as `references` makes it.
#[must_use]
pub fn check(text: &str, references: &References<'_>) -> Vec<Problem> {
	read(text, references).1
}

/// What a configuration file sets, with every reference replaced by what it stands for.
#[derive(Default)]
pub struct ResolvedConfig {
	pub first_admin: Option<ResolvedAdmin>,
	/// By their key in `app_config`; the icon is apart, because its image is stored first.
	pub settings: StoredSettings,
	/// The app icon; `Some(None)` restores the logo.
	pub icon: Option<Option<IconImage>>,
	/// By their key in the file.
	pub providers: BTreeMap<String, CreateProviderRequest>,
	pub sign_in: BTreeMap<String, SaveOAuthProviderRequest>,
	pub roles: BTreeMap<String, SaveRoleRequest>,
	pub teams: BTreeMap<String, ResolvedTeam>,
	pub budgets: BTreeMap<String, ResolvedBudget>,
	/// By `<provider>/<model>`.
	pub models: BTreeMap<String, ModelSection>,
	pub gateway: ResolvedGateway,
	pub tools: ResolvedTools,
	pub mcp_servers: BTreeMap<String, ManagedMcpServer>,
	pub knowledge: ResolvedKnowledge,
	pub presets: BTreeMap<String, ResolvedPreset>,
	pub arenas: BTreeMap<String, ResolvedPreset>,
	pub guardrails: BTreeMap<String, ResolvedGuardrail>,
	pub notices: BTreeMap<String, ResolvedNotice>,
	/// By the key of their sign-in provider.
	pub scim_tokens: BTreeMap<String, String>,
	pub translations: Vec<ManagedTranslation>,
}

pub struct ResolvedAdmin {
	pub email: String,
	pub username: String,
	pub password: String,
}

/// Like [`check`], and returns what the file sets. That is only complete when no problem is an error.
#[must_use]
pub fn read(text: &str, references: &References<'_>) -> (ResolvedConfig, Vec<Problem>) {
	let mut document = match Document::parse(text) {
		Ok(document) => document,
		Err(problems) => return (ResolvedConfig::default(), problems),
	};
	let mut problems = check_shape(&mut document);
	let mut resolved = ResolvedConfig::default();
	match serde_json::from_value::<ConfigFile>(document.value.clone()) {
		Ok(file) => {
			let mut checker = Checker {
				document: &document,
				references,
				problems,
			};
			resolved = checker.file(&file);
			problems = checker.problems;
		}
		Err(error) => {
			let root = FieldPath::default();
			let finding = Finding::error(
				"invalid_value",
				format!("A value cannot be read: {error}."),
				"Compare the values with the documentation.",
			);
			problems.push(finding.at(root.clone(), document.position(&root)));
		}
	}
	problems.sort_by(|a, b| (a.position, &a.path).cmp(&(b.position, &b.path)));
	(resolved, problems)
}

struct Checker<'a> {
	document: &'a Document,
	references: &'a References<'a>,
	problems: Vec<Problem>,
}

impl Checker<'_> {
	fn add(&mut self, path: &FieldPath, finding: Finding) {
		let path = self.document.original_path(path);
		let position = self.document.position(&path);
		self.problems.push(finding.at(path, position));
	}

	fn error(&mut self, path: &FieldPath, message: impl Into<String>, fix: impl Into<String>) {
		self.add(path, Finding::error("invalid_value", message, fix));
	}

	/// The text a value stands for; what is missing is reported.
	fn text(&mut self, path: &FieldPath, text: Option<&ConfigText>) -> Option<String> {
		match self.references.resolve(text?) {
			Ok(text) => Some(text),
			Err(finding) => {
				self.add(path, finding);
				None
			}
		}
	}

	/// Like [`Self::text`], for a value that should not be written in the file itself.
	fn secret(&mut self, path: &FieldPath, text: Option<&ConfigText>) -> Option<String> {
		if matches!(text, Some(ConfigText::Plain(_))) {
			self.add(
				path,
				Finding::warning(
					"plain_secret",
					"The secret is written in the file.",
					"Move it to an environment variable and write `{ env: NAME }`.",
				),
			);
		}
		let secret = self.text(path, text);
		self.reject_placeholder(path, secret.as_deref());
		secret
	}

	/// A masked or encrypted value stands for a secret stored by the server, which a file cannot refer to.
	fn reject_placeholder(&mut self, path: &FieldPath, value: Option<&str>) {
		if value.is_some_and(keeps_stored_secret) {
			self.error(path, "This is a placeholder and not the secret itself.", "Enter the secret, or write `{ env: NAME }`.");
		}
	}

	fn file(&mut self, file: &ConfigFile) -> ResolvedConfig {
		let root = FieldPath::default();
		let first_admin = file.first_admin.as_ref().and_then(|admin| self.first_admin(&root.join("first_admin"), admin));
		let providers = root.join("providers");
		self.names(&providers, "provider", MAX_NAME_LEN, file.providers.iter().map(|(key, provider)| (key.as_str(), provider.name.as_deref())));
		let resolved_providers = file
			.providers
			.iter()
			.filter_map(|(key, provider)| Some((key.clone(), self.provider(&providers.join(key.as_str()), key, provider)?)))
			.collect();
		let settings_path = root.join("settings");
		self.settings(&settings_path, &file.settings, &file.providers);
		self.image_access(&settings_path.join("images").join("allowed_teams"), &file.settings, &file.teams);
		let mut slugs = HashMap::new();
		let icon = file.settings.instance.as_ref().and_then(|instance| instance.icon.as_ref());
		ResolvedConfig {
			first_admin,
			settings: self.stored_settings(&settings_path, &file.settings),
			icon: icon.and_then(|icon| self.icon(&settings_path.join("instance").join("icon"), icon.as_deref())),
			providers: resolved_providers,
			sign_in: self.sign_in_providers(&root.join("sign_in"), &file.sign_in),
			roles: self.roles(&root.join("roles"), &file.roles),
			teams: self.teams(&root.join("teams"), &file.teams, &file.providers),
			budgets: self.budgets(&root.join("budgets"), &file.budgets, &file.teams),
			models: self.model_sections(&root.join("models"), &file.models, &file.providers),
			gateway: self.gateway(&root.join("gateway"), &file.gateway, &file.providers),
			tools: self.tools(&root.join("tools"), &file.tools, &file.providers),
			mcp_servers: self.mcp_servers(&root.join("mcp_servers"), &file.mcp_servers),
			knowledge: self.knowledge(&root.join("knowledge"), file),
			presets: self.presets(&root.join("presets"), file, &mut slugs),
			arenas: self.arenas(&root.join("arenas"), file, &mut slugs),
			guardrails: self.guardrails(&root.join("guardrails"), file),
			notices: self.notices(&root.join("notices"), file),
			scim_tokens: self.scim_tokens(&root.join("sign_in"), &file.sign_in),
			translations: self.translations(&root.join("translations"), &file.translations),
		}
	}

	fn stored_settings(&mut self, path: &FieldPath, settings: &SettingsSection) -> StoredSettings {
		settings.stored().unwrap_or_else(|error| {
			self.error(path, format!("The settings cannot be stored: {error}."), "Compare the values with the documentation.");
			StoredSettings::new()
		})
	}

	fn icon(&mut self, path: &FieldPath, file: Option<&str>) -> Option<Option<IconImage>> {
		let Some(file) = file else {
			return Some(None);
		};
		match self.references.icon(file) {
			Ok(icon) => Some(Some(icon)),
			Err(finding) => {
				self.add(path, finding);
				None
			}
		}
	}

	fn first_admin(&mut self, path: &FieldPath, admin: &FirstAdmin) -> Option<ResolvedAdmin> {
		let email_path = path.join("email");
		let email = self.text(&email_path, Some(&admin.email));
		if email.as_deref().is_some_and(|value| !validate_email(value)) {
			self.error(&email_path, "This is not an email address.", "Enter an address such as `admin@example.com`.");
		}
		let username_path = path.join("username");
		let username = self.text(&username_path, Some(&admin.username));
		if username.as_deref().is_some_and(|value| validate_username(value).is_err()) {
			self.error(&username_path, "The username is not allowed.", "Use 3 to 32 letters, digits, `_` or `-`.");
		}
		let password_path = path.join("password");
		let password = self.secret(&password_path, Some(&admin.password));
		if password.as_deref().is_some_and(|value| validate_password(value).is_err()) {
			self.error(
				&password_path,
				"The password is too weak.",
				"Use 8 to 128 characters with an uppercase letter, a lowercase letter, a digit and a special character.",
			);
		}
		Some(ResolvedAdmin {
			email: email?,
			username: username?,
			password: password?,
		})
	}

	fn settings(&mut self, path: &FieldPath, settings: &SettingsSection, providers: &BTreeMap<String, ProviderSection>) {
		self.model(&path.join("default_model"), settings.default_model.as_ref(), providers);
		if let Some(titles) = &settings.title_generation {
			self.model(&path.join("title_generation").join("model"), titles.model.as_ref(), providers);
		}
		if let Some(subagents) = &settings.subagents {
			self.model(&path.join("subagents").join("default_model"), subagents.default_model.as_ref(), providers);
		}
		if let Some(interactive_ui) = &settings.interactive_ui {
			let path = path.join("interactive_ui");
			for (index, provider) in interactive_ui.providers.iter().flatten().enumerate() {
				self.provider_reference(&path.join("providers").join(index), provider, providers);
			}
			for (index, model) in interactive_ui.models.iter().flatten().enumerate() {
				self.model_reference(&path.join("models").join(index), model, providers);
			}
		}
		if let Some(allowed) = settings.provider_routing.as_ref().and_then(|routing| routing.allowed_providers.as_ref()) {
			self.allowed_providers(&path.join("provider_routing").join("allowed_providers"), allowed);
		}
	}

	/// Only teams are possible, since users have no name in the file.
	fn image_access(&mut self, path: &FieldPath, settings: &SettingsSection, teams: &BTreeMap<String, TeamSection>) {
		let allowed = settings.images.as_ref().and_then(|images| images.allowed_teams.as_ref()).and_then(Option::as_ref);
		for (index, team) in allowed.into_iter().flatten().enumerate() {
			self.team_reference(&path.join(index), team, teams);
		}
	}

	fn allowed_providers(&mut self, path: &FieldPath, allowed: &BTreeMap<ProviderKind, Vec<String>>) {
		for (kind, slugs) in allowed {
			let name = serde_json::to_value(kind).ok().and_then(|name| name.as_str().map(str::to_owned)).unwrap_or_default();
			let path = path.join(name.as_str());
			if !kind.routes_upstream() {
				self.error(
					&path,
					format!("{name} does not route requests to other providers."),
					"Remove it, or use OPENROUTER or CORTECS.",
				);
			}
			if slugs.is_empty() || slugs.len() > MAX_ALLOWED_PROVIDERS {
				self.error(
					&path,
					format!("The list must have 1 to {MAX_ALLOWED_PROVIDERS} entries."),
					"Remove the list to allow every upstream provider.",
				);
			}
			for (index, slug) in slugs.iter().enumerate() {
				if !valid_slug(slug.trim()) {
					self.error(
						&path.join(index),
						"This is not the slug of an upstream provider.",
						"Use the slug the routing provider lists, such as `deepinfra`.",
					);
				}
			}
		}
	}

	fn model(&mut self, path: &FieldPath, model: Option<&Option<String>>, providers: &BTreeMap<String, ProviderSection>) {
		if let Some(Some(model)) = model {
			self.model_reference(path, model, providers);
		}
	}

	/// Checks a model written as `<provider>/<model>`. Which models a provider offers is only known when it lists them
	/// in the file.
	fn model_reference(&mut self, path: &FieldPath, reference: &str, providers: &BTreeMap<String, ProviderSection>) {
		let parts = reference.split_once('/').filter(|(provider, model)| !provider.is_empty() && !model.is_empty());
		let Some((provider, model)) = parts.filter(|_| !is_reserved_model_id(reference)) else {
			self.error(path, "This is not a model.", "Write it as `<provider>/<model>`, such as `openai/gpt-5`.");
			return;
		};
		self.provider_reference(path, provider, providers);
		let Some(models) = providers.get(provider).and_then(|provider| provider.models.as_ref()) else {
			return;
		};
		if !models.is_empty() && !models.iter().any(|known| known.public_id() == model) {
			let fix = closest(model, models.iter().map(FixedModel::public_id)).map_or_else(
				|| format!("Add it to `providers.{provider}.models` or choose another model."),
				|suggestion| format!("Did you mean `{provider}/{suggestion}`?"),
			);
			self.add(
				path,
				Finding::error("unknown_model", format!("The provider `{provider}` does not list the model `{model}`."), fix),
			);
		}
	}

	fn provider_reference(&mut self, path: &FieldPath, provider: &str, providers: &BTreeMap<String, ProviderSection>) {
		if providers.contains_key(provider) {
			return;
		}
		let fix = closest(provider, providers.keys().map(String::as_str)).map_or_else(
			|| "Add it under `providers`, or make sure a provider with this name exists in the settings pages.".to_owned(),
			|suggestion| format!("Did you mean `{suggestion}`?"),
		);
		self.add(
			path,
			Finding::warning("unknown_provider", format!("The provider `{provider}` is not in this file."), fix),
		);
	}

	/// Checks the names of a section's entries, each given with its key, which stands in for a name that is left out.
	fn names<'n>(&mut self, path: &FieldPath, kind: &str, max_len: usize, entries: impl Iterator<Item = (&'n str, Option<&'n str>)>) {
		let mut names: HashMap<String, &str> = HashMap::new();
		for (key, own_name) in entries {
			let name = own_name.unwrap_or(key).trim();
			let own_path = path.join(key);
			let place = if own_name.is_some() { own_path.join("name") } else { own_path };
			if let Some(other) = names.insert(name.to_lowercase(), key) {
				self.error(&place, format!("The {kind} `{other}` has the same name."), format!("Give each {kind} its own `name`."));
			}
			if name.is_empty() || name.chars().count() > max_len {
				self.error(&place, "The name is not allowed.", format!("Use 1 to {max_len} characters."));
			} else if kind == "provider" && is_reserved_provider_name(name) {
				self.error(&place, "The name is not allowed.", "Use another name than `presets`.");
			}
		}
	}

	/// Whether there is an error at `path` or below it.
	fn is_broken(&self, path: &FieldPath) -> bool {
		self.problems.iter().any(|problem| problem.severity == Severity::Error && problem.path.0.starts_with(&path.0))
	}

	fn provider(&mut self, path: &FieldPath, key: &str, provider: &ProviderSection) -> Option<CreateProviderRequest> {
		self.key(path, key);
		let base_url = self.base_url(&path.join("base_url"), provider.base_url.as_ref());
		let api_key = self.secret(&path.join("api_key"), provider.api_key.as_ref());
		let headers = self.headers(&path.join("extra_headers"), &provider.extra_headers);
		self.sign_in(path, provider, base_url.as_deref(), &headers);
		let aws = provider.aws.as_ref().and_then(|aws| self.aws(&path.join("aws"), aws, base_url.as_deref()));
		self.protocols(path, provider);
		self.pricing(path, provider, base_url.as_deref());
		self.models(&path.join("models"), provider.models.as_deref().unwrap_or_default());

		if self.is_broken(path) {
			return None;
		}
		let request = CreateProviderRequest {
			kind: provider.kind.clone()?,
			name: provider.name.as_deref().unwrap_or(key).trim().to_owned(),
			base_url: base_url?,
			api_key,
			extra_headers: Value::Object(headers),
			is_enabled: provider.enabled,
			reported_cost: provider.reported_cost.clone(),
			protocols: Protocol::normalized(provider.protocols.clone()),
			paths: provider.paths.clone(),
			chat_protocol: provider.chat_protocol,
			vendor: provider.vendor.clone(),
			models: provider.models.clone(),
			google_auth: provider.google_auth,
			region: provider.region.clone(),
			aws,
		};
		if Provider::validate_fields(&request, &request.base_url).is_err() {
			self.error(
				path,
				"These settings do not fit together.",
				"Compare them with a provider of this kind in the documentation.",
			);
			return None;
		}
		Some(request)
	}

	fn base_url(&mut self, path: &FieldPath, base_url: Option<&ConfigText>) -> Option<String> {
		self.web_address(path, base_url).map(|url| url.trim_end_matches('/').to_owned())
	}

	/// An address the server may send requests to.
	fn web_address(&mut self, path: &FieldPath, address: Option<&ConfigText>) -> Option<String> {
		let address = self.text(path, address)?.trim().to_owned();
		let url = reqwest::Url::parse(&address).ok().filter(|url| matches!(url.scheme(), "http" | "https"));
		let Some(host) = url.as_ref().and_then(reqwest::Url::host_str).filter(|_| address.len() <= MAX_URL_LEN) else {
			self.error(path, "This is not a web address.", "Enter an address such as `https://api.example.com/v1`.");
			return None;
		};
		if host.trim_matches(['[', ']']).parse().is_ok_and(|ip| !is_allowed_ip(ip, true)) {
			self.error(
				path,
				"Requests to this address are not allowed.",
				"Use an address that is not link-local, multicast or a metadata service.",
			);
			return None;
		}
		Some(address)
	}

	fn headers(&mut self, path: &FieldPath, headers: &BTreeMap<String, ConfigText>) -> Map<String, Value> {
		let mut resolved = Map::with_capacity(headers.len());
		for (name, text) in headers {
			let path = path.join(name.as_str());
			if HeaderName::from_bytes(name.as_bytes()).is_err() {
				self.error(&path, "This is not a header name.", "Use letters, digits and `-`.");
			}
			let is_secret = AUTH_HEADERS.contains(&name.to_ascii_lowercase().as_str());
			let value = if is_secret { self.secret(&path, Some(text)) } else { self.text(&path, Some(text)) };
			let Some(value) = value else {
				continue;
			};
			if !is_secret {
				self.reject_placeholder(&path, Some(&value));
			}
			if HeaderValue::from_str(&value).is_err() {
				self.error(
					&path,
					"The value contains characters a header cannot have.",
					"Remove line breaks and control characters.",
				);
			}
			resolved.insert(name.clone(), Value::String(value));
		}
		resolved
	}

	fn sign_in(&mut self, path: &FieldPath, provider: &ProviderSection, base_url: Option<&str>, headers: &Map<String, Value>) {
		if provider.google_auth {
			if provider.api_key.is_some() {
				self.error(
					&path.join("api_key"),
					"The provider signs in with Google Cloud credentials and takes no API key.",
					"Remove `api_key` or `google_auth`.",
				);
			}
			let has_auth_header = !google_auth_allowed("https://aiplatform.googleapis.com", &Value::Object(headers.clone()));
			if has_auth_header {
				self.error(
					&path.join("extra_headers"),
					"A header already carries a credential.",
					"Remove that header or `google_auth`.",
				);
			} else if base_url.is_some_and(|base_url| !google_auth_allowed(base_url, &Value::Null)) {
				self.error(
					&path.join("google_auth"),
					"Google Cloud credentials are only sent to Google Cloud.",
					"Use a `base_url` with https under `googleapis.com` or `vertexai.goog`.",
				);
			}
		}
		if provider.aws.is_none() {
			return;
		}
		if provider.google_auth {
			self.error(
				&path.join("google_auth"),
				"The provider already signs in with AWS credentials.",
				"Remove `aws` or `google_auth`.",
			);
		}
		if provider.kind.as_ref().is_some_and(|kind| *kind != ProviderKind::Bedrock) {
			self.error(
				&path.join("aws"),
				"Only providers of the kind BEDROCK sign in with AWS credentials.",
				"Remove `aws` or set `kind: BEDROCK`.",
			);
		}
		if provider.api_key.is_some() {
			self.add(
				&path.join("api_key"),
				Finding::warning("ignored", "The API key is not used, because `aws` is set.", "Remove `api_key` or `aws`."),
			);
		}
	}

	fn aws(&mut self, path: &FieldPath, aws: &AwsSection, base_url: Option<&str>) -> Option<AwsRequest> {
		let region_path = path.join("region");
		let region = self.text(&region_path, Some(&aws.region));
		if let Some(region) = &region {
			if !AwsRequest::valid_region(region) {
				self.error(&region_path, "This is not an AWS region.", "Enter a region such as `eu-central-1`.");
			} else if base_url.is_some_and(|base_url| !aws_region_fits(base_url, region)) {
				self.error(&region_path, "The region differs from the one in `base_url`.", "Use the same region in both.");
			}
		}
		let mut keys = [("access_key_id", &aws.access_key_id), ("secret_access_key", &aws.secret_access_key)].map(|(field, text)| {
			let path = path.join(field);
			let key = self.secret(&path, Some(text));
			if key.as_deref().is_some_and(|key| !AwsRequest::valid_key(key)) {
				self.error(&path, "This is not an AWS key.", "Check for spaces and line breaks.");
			}
			key
		});
		Some(AwsRequest {
			region: region?,
			access_key_id: keys[0].take()?,
			secret_access_key: keys[1].take()?,
		})
	}

	fn protocols(&mut self, path: &FieldPath, provider: &ProviderSection) {
		if provider.chat_protocol.is_some_and(|protocol| !protocol.is_chat()) {
			self.not_chat_protocol(&path.join("chat_protocol"));
		}
		let paths = path.join("paths");
		if provider.paths.len() > MAX_PATHS {
			self.error(&paths, format!("There are more than {MAX_PATHS} paths."), "Remove some paths.");
		}
		for (usual, custom) in &provider.paths {
			if !valid_path(usual) || !valid_path(custom) {
				self.error(
					&paths.join(usual.as_str()),
					"This is not a path.",
					"Start both paths with `/` and leave out spaces, `?` and `#`.",
				);
			}
		}
	}

	fn not_chat_protocol(&mut self, path: &FieldPath) {
		self.error(path, "This is not a chat protocol.", "Use `chat`, `responses` or `messages`.");
	}

	fn pricing(&mut self, path: &FieldPath, provider: &ProviderSection, base_url: Option<&str>) {
		let vendor = provider.vendor.as_deref();
		if vendor.is_some_and(|vendor| !valid_vendor(vendor)) {
			self.error(&path.join("vendor"), "This is not the slug of a vendor.", "Use a slug such as `amazon-bedrock`.");
		} else if let (Some(region), Some(kind), Some(base_url)) = (provider.region.as_deref(), &provider.kind, base_url) {
			let vendor = crate::ai::priced_vendor(kind, base_url, vendor);
			if !valid_region(Some(region), vendor.as_deref()) {
				let regions = [&["global"], pricing_regions(vendor.as_deref())].concat().join(", ");
				self.error(
					&path.join("region"),
					format!("This provider has no prices for the region `{region}`."),
					format!("Use one of: {regions}, or remove it."),
				);
			}
		}
		if let Some(cost) = &provider.reported_cost {
			self.reported_cost(&path.join("reported_cost"), cost);
		}
	}

	fn reported_cost(&mut self, path: &FieldPath, cost: &ProviderReportedCost) {
		let positive = |value: Option<rust_decimal::Decimal>| value.is_some_and(|value| value > rust_decimal::Decimal::ZERO);
		if cost.unit == ReportedCostUnit::Currency
			&& !cost
				.currency
				.as_deref()
				.is_some_and(|code| code.len() == 3 && code.chars().all(|c| c.is_ascii_uppercase()))
		{
			self.error(&path.join("currency"), "The unit `currency` needs a currency.", "Add a code such as `EUR`.");
		}
		if cost.unit == ReportedCostUnit::Credits && !positive(cost.usd_per_credit) {
			self.error(
				&path.join("usd_per_credit"),
				"The unit `credits` needs the value of a credit.",
				"Add a number greater than 0.",
			);
		}
		if cost.scale.is_some() && !positive(cost.scale) {
			self.error(&path.join("scale"), "The scale must be greater than 0.", "Use a number such as `0.000001`.");
		}
		if cost.source.as_deref().is_some_and(|source| !valid_source(source)) {
			self.error(
				&path.join("source"),
				"This does not name a field or header.",
				"Use a path such as `usage.cost`, or `header:<name>`.",
			);
		}
	}

	fn models(&mut self, path: &FieldPath, models: &[FixedModel]) {
		let mut ids = HashSet::with_capacity(models.len());
		let mut names = HashSet::with_capacity(models.len());
		for (index, model) in models.iter().enumerate() {
			let path = path.join(index);
			if !valid_model_id(&model.id) {
				self.error(
					&path.join("id"),
					"This is not a model ID.",
					"Use up to 150 characters without spaces around them, not starting with `presets/`.",
				);
			}
			if model.alias.as_deref().is_some_and(|alias| !valid_model_id(alias)) {
				self.error(
					&path.join("alias"),
					"This is not a model name.",
					"Use up to 150 characters without spaces around them, not starting with `presets/`.",
				);
			}
			if !ids.insert(model.id.as_str()) {
				self.error(&path.join("id"), "Another model of this provider has the same ID.", "Remove one of them.");
			} else if !names.insert(model.public_id().to_ascii_lowercase()) {
				let field = if model.alias.is_some() { "alias" } else { "id" };
				self.error(
					&path.join(field),
					"Another model of this provider has the same name.",
					"Give each model its own `alias`.",
				);
			}
			if model.chat_protocol.is_some_and(|protocol: Protocol| !protocol.is_chat()) {
				self.not_chat_protocol(&path.join("chat_protocol"));
			}
		}
	}
}

fn valid_key(key: &str) -> bool {
	key.len() <= MAX_KEY_LEN
		&& key.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
		&& key.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '-' | '_'))
}
