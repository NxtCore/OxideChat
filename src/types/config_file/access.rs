use super::gateway::TeamGatewaySection;
use super::reference::ConfigText;
use crate::types::ProviderAllowlists;
use crate::types::providers::ProviderKind;
use schemars::JsonSchema;
use serde::Deserialize;
use std::collections::BTreeMap;

const fn yes() -> bool {
	true
}

/// A way to sign in besides email and password. `google` and `discord` only need a client ID and secret.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SignInSection {
	/// Name on the login page; the key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub name: Option<String>,
	/// Icon on the login page: `google` or `discord`; others get a neutral one.
	#[serde(default)]
	#[schemars(with = "String", length(min = 1, max = 50))]
	pub icon: Option<String>,
	/// Where the provider's sign-in pages are: `issuer_url`, or the three other addresses.
	#[serde(default)]
	#[schemars(with = "EndpointsSection")]
	pub endpoints: Option<EndpointsSection>,
	#[schemars(required, with = "ConfigText")]
	pub client_id: Option<ConfigText>,
	#[schemars(required, with = "ConfigText")]
	pub client_secret: Option<ConfigText>,
	/// `openid`, `email` and `profile` when left out.
	#[serde(default)]
	#[schemars(with = "Vec<String>", inner(length(min = 1)))]
	pub scopes: Option<Vec<String>>,
	#[serde(default)]
	pub claim_mapping: ClaimMappingSection,
	/// Treat the provider's email as verified even when it does not say so.
	#[serde(default)]
	pub trust_email: bool,
	/// Whether people without an account get one when they sign in.
	#[serde(default = "yes")]
	pub allow_registration: bool,
	/// Lets the provider create, update and disable users and teams through SCIM.
	#[serde(default)]
	#[schemars(with = "ScimSection")]
	pub scim: Option<ScimSection>,
	#[serde(default = "yes")]
	pub enabled: bool,
}

#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ScimSection {
	/// The bearer token the provider sends: at least 32 random characters that you choose.
	pub token: ConfigText,
}

#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct EndpointsSection {
	/// Issuer of an `OpenID` Connect provider, which tells the server the other addresses.
	#[schemars(with = "ConfigText")]
	pub issuer_url: Option<ConfigText>,
	#[schemars(with = "ConfigText")]
	pub authorization_url: Option<ConfigText>,
	#[schemars(with = "ConfigText")]
	pub token_url: Option<ConfigText>,
	#[schemars(with = "ConfigText")]
	pub userinfo_url: Option<ConfigText>,
}

/// Fields of the provider's user profile, where they differ from `OpenID` Connect; dots reach into nested objects.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct ClaimMappingSection {
	#[schemars(with = "String", length(min = 1))]
	pub subject: Option<String>,
	#[schemars(with = "String", length(min = 1))]
	pub email: Option<String>,
	#[schemars(with = "String", length(min = 1))]
	pub email_verified: Option<String>,
	#[schemars(with = "String", length(min = 1))]
	pub name: Option<String>,
	#[schemars(with = "String", length(min = 1))]
	pub avatar: Option<String>,
	#[schemars(with = "String", length(min = 1))]
	pub groups: Option<String>,
}

/// What the users who hold the role may do.
#[derive(Debug, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RoleSection {
	/// The key in this file when left out.
	#[serde(default)]
	#[schemars(with = "String")]
	pub name: Option<String>,
	/// Permissions such as `admin.users.view`; `admin.*` grants everything an administrator may do.
	#[schemars(required, with = "Vec<String>")]
	pub permissions: Option<Vec<String>>,
}

/// A team and the models its members may use. Members are added in the settings pages or through SCIM.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct TeamSection {
	/// The key in this file when left out.
	#[schemars(with = "String")]
	pub name: Option<String>,
	#[schemars(with = "String")]
	pub description: Option<String>,
	/// Every model, now and later.
	pub all_models: bool,
	/// Every model of these providers.
	pub providers: Vec<String>,
	/// These models, as `<provider>/<model>`.
	pub models: Vec<String>,
	/// Model of new chats, as `<provider>/<model>`.
	#[schemars(with = "String")]
	pub default_model: Option<String>,
	pub provider_routing: TeamRoutingSection,
	/// What the API keys of the team may do; set in the developer pages when left out.
	#[schemars(with = "TeamGatewaySection")]
	pub gateway: Option<TeamGatewaySection>,
}

/// Overrides of `settings.provider_routing` for the team.
#[derive(Debug, Default, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct TeamRoutingSection {
	#[schemars(with = "bool")]
	pub selector_enabled: Option<bool>,
	#[schemars(with = "BTreeMap<ProviderKind, Vec<String>>")]
	pub allowed_providers: ProviderAllowlists,
}
