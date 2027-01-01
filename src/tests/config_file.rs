#[cfg(test)]
mod tests {
	use crate::types::config_file::{ConfigText, Problem, References, Severity, check, json_schema};
	use crate::types::providers::{MODALITIES, MODEL_CAPABILITIES};
	use omniference::types::{Modality, ModelCapabilities};

	const FULL: &str = r#"
version: 1
first_admin:
  email: admin@example.com
  username: admin
  password: { env: ADMIN_PASSWORD }
settings:
  instance: { name: Acme Chat }
  language: de
  default_theme: { light: { primary: "oklch(0.5 0.1 200)" } }
  default_model: openai/gpt-5
  default_starters: null
  registration: { enabled: false }
  storage: { quota_mb: null }
  attachments: { native_pdf: true }
  temporary_chats: { retention_hours: 48 }
  title_generation: { enabled: true, model: bedrock/glm-5 }
  subagents: { max_concurrent: 2, max_per_turn: 4, default_model: null, generate_titles: true }
  interactive_ui: { all_models: false, providers: [openai], models: [bedrock/glm-5] }
  images: { enabled: false, allowed_teams: [support] }
  provider_routing:
    selector_enabled: true
    allowed_providers: { OPENROUTER: [deepinfra] }
providers:
  openai:
    kind: OPENAI
    name: OpenAI
    base_url: https://api.openai.com/v1
    api_key: { env: OPENAI_API_KEY }
    extra_headers: { X-Team: chat }
    region: eu
  local:
    kind: OPENAI_COMPAT
    base_url: http://10.0.0.5:8000/v1
    enabled: false
    protocols: [embeddings]
    paths: { /v1/embeddings: /embed }
    reported_cost: { unit: credits, usd_per_credit: 0.01, source: usage.cost, scale: "0.5" }
  bedrock:
    kind: BEDROCK
    base_url: https://bedrock-runtime.eu-central-1.amazonaws.com
    aws: { region: eu-central-1, access_key_id: { env: AWS_KEY }, secret_access_key: { env: AWS_SECRET } }
    models:
      - { id: zai.glm-5, alias: glm-5, capabilities: [TOOLS], input_modalities: [TEXT] }
sign_in:
  google: { client_id: { env: AWS_KEY }, client_secret: { env: AWS_SECRET } }
  company-sso:
    name: Company
    icon: discord
    endpoints: { issuer_url: https://login.example.com/ }
    client_id: chat
    client_secret: { env: AWS_SECRET }
    scopes: [openid, email]
    claim_mapping: { groups: roles.names }
    trust_email: true
    allow_registration: false
    enabled: false
roles:
  helpdesk: { name: Help desk, permissions: [admin.users.view, settings.*] }
teams:
  support:
    name: Support
    description: Answers customers
    providers: [openai]
    models: [bedrock/glm-5]
    default_model: openai/gpt-5
    provider_routing: { selector_enabled: false, allowed_providers: { OPENROUTER: [deepinfra] } }
  everyone: { name: General, all_models: true }
"#;

	fn variable(name: &str) -> Option<String> {
		let value = match name {
			"ADMIN_PASSWORD" => "Str0ng-password",
			"OPENAI_API_KEY" | "AWS_KEY" | "AWS_SECRET" => "key",
			"EMPTY" => "",
			"BROKEN_URL" => "not a url",
			_ => return None,
		};
		Some(value.to_owned())
	}

	fn problems(text: &str) -> Vec<Problem> {
		check(text, &References::optional(&variable))
	}

	/// The code, path and line of every problem.
	fn summary(text: &str) -> Vec<(&'static str, String, usize)> {
		problems(text)
			.into_iter()
			.map(|problem| (problem.code, problem.path.to_string(), problem.position.line))
			.collect()
	}

	fn found(code: &'static str, path: &str, line: usize) -> (&'static str, String, usize) {
		(code, path.to_owned(), line)
	}

	fn provider(fields: &str) -> String {
		format!("version: 1\nproviders:\n  p:\n    kind: OPENAI\n    base_url: https://api.openai.com/v1\n{fields}")
	}

	mod valid {
		use super::*;

		#[test]
		fn every_setting_is_accepted() {
			assert_eq!(problems(FULL), []);
		}

		#[test]
		fn json_is_accepted() {
			let json = "{\n\t\"version\": 1,\n\t\"providers\": {\n\t\t\"p\": {\n\t\t\t\"kind\": \"OPENAI\",\n\t\t\t\"base_url\": \"https:\\/\\/api.openai.com/v1\"\n\t\t}\n\t}\n}\n";
			assert_eq!(problems(json), []);
			assert_eq!(
				summary(&json.replace("\"kind\"", "\"kin\"")),
				[found("missing_field", "providers.p.kind", 4), found("unknown_field", "providers.p.kin", 5)]
			);
		}

		#[test]
		fn anchors_and_a_byte_order_mark_are_accepted() {
			assert_eq!(
				problems("\u{feff}version: 1\nproviders:\n  a: &a { kind: OPENAI, base_url: 'https://a.example/v1', name: A }\n"),
				[]
			);
			let repeated = "version: 1\nproviders:\n  a: &a { kind: OPENAI, base_url: 'https://a.example/v1' }\n  b: *a\n";
			assert_eq!(problems(repeated), []);
		}
	}

	mod shape {
		use super::*;

		#[test]
		fn problems_of_every_kind_are_listed_together() {
			let text = "version: 1
settings:
  registraton: { enabled: false }
  default_model: opnai/gpt-5
  registration: { enabled: yes }
  subagents: { max_concurrent: 99 }
providers:
  openai:
    kind: OPENAI
    base_url: api.openai.com
    vendor: Not A Vendor
  bedrock:
    kind: BEDROK
    base_url: https://bedrock-runtime.eu-central-1.amazonaws.com
    aws: { region: us-east-1, access_key_id: { env: AWS_KEY }, secret_access_key: { evn: AWS_SECRET } }
";
			assert_eq!(
				summary(text),
				[
					found("unknown_field", "settings.registraton", 3),
					found("unknown_provider", "settings.default_model", 4),
					found("wrong_type", "settings.registration.enabled", 5),
					found("out_of_range", "settings.subagents.max_concurrent", 6),
					found("invalid_value", "providers.openai.base_url", 10),
					found("invalid_value", "providers.openai.vendor", 11),
					found("not_allowed", "providers.bedrock.kind", 13),
					found("wrong_type", "providers.bedrock.aws.secret_access_key", 15),
				]
			);
		}

		#[test]
		fn misspellings_get_a_suggestion() {
			let fixes: Vec<String> = problems("version: 1\nsettings: { registraton: {}, language: dee }\n")
				.into_iter()
				.map(|problem| problem.fix)
				.collect();
			assert_eq!(fixes, ["Did you mean `registration`?", "Did you mean `de`? Use one of: en, de."]);
		}

		#[test]
		fn a_missing_field_does_not_hide_its_neighbours() {
			assert_eq!(
				summary("providers:\n  p:\n    vendor: Not A Vendor\n"),
				[
					found("missing_field", "version", 1),
					found("missing_field", "providers.p.base_url", 2),
					found("missing_field", "providers.p.kind", 2),
					found("invalid_value", "providers.p.vendor", 3),
				]
			);
		}

		#[test]
		fn problems_after_a_broken_list_item_keep_their_place() {
			let text = provider("    models:\n      - { idd: x }\n      - { id: a }\n      - { id: b, alias: 5 }\n      - { id: ' c' }\n");
			assert_eq!(
				summary(&text),
				[
					found("missing_field", "providers.p.models[0].id", 7),
					found("unknown_field", "providers.p.models[0].idd", 7),
					found("wrong_type", "providers.p.models[2].alias", 9),
					found("invalid_value", "providers.p.models[3].id", 10),
				]
			);
		}

		#[test]
		fn a_newer_file_version_is_refused() {
			assert_eq!(summary("version: 2\n"), [found("unknown_version", "version", 1)]);
		}

		#[test]
		fn a_field_without_a_value_is_refused() {
			assert_eq!(
				summary("version: 1\nsettings:\nproviders:\n"),
				[found("no_value", "settings", 2), found("no_value", "providers", 3)]
			);
		}

		#[test]
		fn a_file_that_is_no_mapping_is_refused() {
			assert_eq!(summary("just text"), [found("wrong_type", "", 1)]);
		}
	}

	mod syntax {
		use super::*;

		#[test]
		fn a_syntax_error_names_its_line() {
			let found = problems("version: 1\nsettings: { language: de\nproviders: {}\n");
			assert_eq!(found.len(), 1);
			assert_eq!((found[0].code, found[0].severity), ("syntax", Severity::Error));
			assert!(found[0].position.line >= 2);
		}

		#[test]
		fn repeated_keys_are_all_reported() {
			assert_eq!(
				summary("version: 1\nversion: 1\nproviders: {}\nproviders: {}\n"),
				[found("duplicate_key", "version", 2), found("duplicate_key", "providers", 4)]
			);
		}

		#[test]
		fn unreadable_documents_are_refused() {
			assert_eq!(summary(""), [found("empty", "", 1)]);
			assert_eq!(summary("# only a comment\n"), [found("empty", "", 1)]);
			assert_eq!(summary("version: 1\n---\nversion: 1\n"), [found("multiple_documents", "", 2)]);
			assert_eq!(summary("version: 1\nsettings: !vault x\n"), [found("unknown_tag", "settings", 2)]);
			assert_eq!(summary(&"#".repeat(1024 * 1024 + 1)), [found("too_large", "", 1)]);
		}

		#[test]
		fn aliases_cannot_blow_up_the_file() {
			let mut text = String::from("a0: &a0 [x, x, x, x, x, x, x, x, x, x]\n");
			for level in 1..10 {
				let previous = format!("*a{}", level - 1);
				text.push_str(&format!("a{level}: &a{level} [{}]\n", vec![previous; 10].join(", ")));
			}
			assert_eq!(summary(&text).first().map(|problem| problem.0), Some("too_complex"));
			let long = format!("a: &a {}\nb: [{}]\n", "x".repeat(500_000), vec!["*a"; 1000].join(", "));
			assert_eq!(summary(&long).first().map(|problem| problem.0), Some("too_complex"));
			let deep = format!("a: {}{}\n", "[".repeat(200), "]".repeat(200));
			assert_eq!(summary(&deep).first().map(|problem| problem.0), Some("too_complex"));
		}

		#[test]
		fn unquoted_words_follow_yaml_1_2() {
			let text = |value: &str| format!("version: 1\nsettings: {{ instance: {{ name: {value} }} }}\n");
			for name in ["yes", "on", "1.2.3", "1-2", "a-", "'5'", "!!str 5", "2026-12-31"] {
				assert_eq!(problems(&text(name)), [], "{name}");
			}
			for number in ["5", "0x1F", "1.5", "-3", "1e3", "true"] {
				assert_eq!(summary(&text(number)), [found("wrong_type", "settings.instance.name", 2)], "{number}");
			}
		}
	}

	mod references {
		use super::*;

		#[test]
		fn missing_variables_and_files_are_warnings_away_from_the_server() {
			let text = provider("    api_key: { env: UNSET }\n    extra_headers: { a: { env: EMPTY }, b: { file: /does/not/exist } }\n");
			assert_eq!(
				summary(&text),
				[
					found("env_not_set", "providers.p.api_key", 6),
					found("env_not_set", "providers.p.extra_headers.a", 7),
					found("file_not_readable", "providers.p.extra_headers.b", 7),
				]
			);
			assert!(problems(&text).iter().all(|problem| problem.severity == Severity::Warning));
		}

		#[test]
		fn values_behind_references_are_checked() {
			assert_eq!(
				summary("version: 1\nproviders: { p: { kind: OPENAI, base_url: { env: BROKEN_URL } } }\n"),
				[found("invalid_value", "providers.p.base_url", 2)]
			);
		}

		#[test]
		fn a_file_is_read_without_its_last_line_break() -> std::io::Result<()> {
			let path = std::env::temp_dir().join(format!("oxidechat-config-{}", uuid::Uuid::new_v4()));
			std::fs::write(&path, "admin@example.com\n")?;
			let reference: Result<ConfigText, _> = serde_json::from_value(serde_json::json!({"file": path}));
			let text = reference.ok().and_then(|reference| References::optional(&variable).resolve(&reference).ok()).flatten();
			std::fs::remove_file(&path)?;
			assert_eq!(text.as_deref(), Some("admin@example.com"));
			Ok(())
		}

		#[test]
		fn missing_references_are_errors_on_the_server() {
			let text = provider("    api_key: { env: UNSET }\n");
			let found = check(&text, &References::required(&variable));
			assert_eq!(found.iter().map(|problem| (problem.code, problem.severity)).collect::<Vec<_>>(), [("env_not_set", Severity::Error)]);
		}

		#[test]
		fn a_masked_or_encrypted_value_is_no_secret() {
			let text = provider("    api_key: '***'\n    extra_headers: { X-Team: '***' }\n");
			let paths: Vec<String> = problems(&text).into_iter().filter(|problem| problem.severity == Severity::Error).map(|problem| problem.path.to_string()).collect();
			assert_eq!(paths, ["providers.p.api_key", "providers.p.extra_headers.X-Team"]);
		}

		#[test]
		fn the_app_icon_must_be_an_image() -> std::io::Result<()> {
			let path = std::env::temp_dir().join(format!("oxidechat-icon-{}", uuid::Uuid::new_v4()));
			std::fs::write(&path, "<svg/>")?;
			let text = |icon: &str| format!("version: 1\nsettings: {{ instance: {{ icon: {icon} }} }}\n");
			let not_an_image = summary(&text(&path.display().to_string()));
			std::fs::remove_file(&path)?;
			assert_eq!(not_an_image, [found("invalid_value", "settings.instance.icon", 2)]);
			assert_eq!(summary(&text("/does/not/exist.png")), [found("file_not_readable", "settings.instance.icon", 2)]);
			assert_eq!(problems(&text("null")), []);
			Ok(())
		}

		#[test]
		fn plain_secrets_are_a_warning_and_never_repeated() {
			let text = provider("    api_key: sk-very-secret\n    extra_headers: { Authorization: Bearer very-secret }\n");
			let found_problems = problems(&text);
			assert_eq!(
				summary(&text),
				[
					found("plain_secret", "providers.p.api_key", 6),
					found("plain_secret", "providers.p.extra_headers.Authorization", 7)
				]
			);
			assert!(
				found_problems
					.iter()
					.all(|problem| problem.severity == Severity::Warning && !problem.describe("f").contains("very-secret"))
			);
			assert_eq!(format!("{:?}", ConfigText::Plain("very-secret".to_owned())), "Plain(***)");
		}
	}

	mod rules {
		use super::*;

		#[test]
		fn each_provider_rule_names_its_field() {
			let cases = [
				("    chat_protocol: ocr\n", "providers.p.chat_protocol"),
				("    region: mars\n", "providers.p.region"),
				("    paths: { /v1/chat: no-slash }\n", "providers.p.paths.\"/v1/chat\""),
				("    extra_headers: { 'bad header': x }\n", "providers.p.extra_headers.\"bad header\""),
				("    extra_headers: { X-A: \"a\\nb\" }\n", "providers.p.extra_headers.X-A"),
				("    reported_cost: { unit: currency }\n", "providers.p.reported_cost.currency"),
				("    reported_cost: { unit: credits }\n", "providers.p.reported_cost.usd_per_credit"),
				("    reported_cost: { unit: usd, scale: 0 }\n", "providers.p.reported_cost.scale"),
				("    reported_cost: { unit: usd, source: 'a b' }\n", "providers.p.reported_cost.source"),
				("    models: [{ id: a }, { id: a }]\n", "providers.p.models[1].id"),
				("    models: [{ id: a }, { id: b, alias: A }]\n", "providers.p.models[1].alias"),
				("    models: [{ id: presets/a }]\n", "providers.p.models[0].id"),
				("    google_auth: true\n", "providers.p.google_auth"),
				("    name: Presets\n", "providers.p.name"),
				(
					"    aws: { region: eu-central-1, access_key_id: { env: AWS_KEY }, secret_access_key: { env: AWS_SECRET } }\n",
					"providers.p.aws",
				),
			];
			for (fields, path) in cases {
				assert_eq!(
					summary(&provider(fields)),
					[found("invalid_value", path, if path == "providers.p" { 3 } else { 6 })],
					"{fields}"
				);
			}
		}

		#[test]
		fn addresses_that_are_never_contacted_are_refused() {
			for address in ["http://169.254.169.254/", "http://[fe80::1]/", "ftp://example.com", "example.com", "''"] {
				let text = format!("version: 1\nproviders: {{ p: {{ kind: OPENAI, base_url: \"{}\" }} }}\n", address.trim_matches('\''));
				assert_eq!(summary(&text), [found("invalid_value", "providers.p.base_url", 2)], "{address}");
			}
		}

		#[test]
		fn aws_credentials_must_fit_the_address() {
			let text = "version: 1\nproviders:\n  p:\n    kind: BEDROCK\n    base_url: https://bedrock-runtime.eu-central-1.amazonaws.com\n    aws: { region: us-east-1, access_key_id: { env: AWS_KEY }, secret_access_key: { env: AWS_SECRET } }\n";
			assert_eq!(summary(text), [found("invalid_value", "providers.p.aws.region", 6)]);
		}

		#[test]
		fn keys_and_names_are_unique_and_plain() {
			let text = "version: 1\nproviders:\n  a: { kind: OPENAI, base_url: 'https://a.example' }\n  b: { kind: OPENAI, base_url: 'https://b.example', name: A }\n  C: { kind: OPENAI, base_url: 'https://c.example' }\n";
			assert_eq!(
				summary(text),
				[found("invalid_value", "providers.b.name", 4), found("invalid_value", "providers.C", 5)]
			);
		}

		#[test]
		fn model_references_are_checked_as_far_as_the_file_knows() {
			let text = |model: &str| {
				format!(
					"version: 1\nsettings: {{ default_model: {model} }}\nproviders:\n  a: {{ kind: OPENAI, base_url: 'https://a.example', models: [{{ id: x, alias: glm-5 }}] }}\n  b: {{ kind: OPENAI, base_url: 'https://b.example' }}\n"
				)
			};
			assert_eq!(problems(&text("a/glm-5")), []);
			assert_eq!(problems(&text("b/org/anything")), []);
			assert_eq!(summary(&text("a/glm5")), [found("unknown_model", "settings.default_model", 2)]);
			assert_eq!(summary(&text("gpt-5")), [found("invalid_value", "settings.default_model", 2)]);
			assert_eq!(summary(&text("presets/x")), [found("invalid_value", "settings.default_model", 2)]);
			let unknown = problems(&text("elsewhere/x"));
			assert_eq!((unknown[0].code, unknown[0].severity), ("unknown_provider", Severity::Warning));
		}

		#[test]
		fn only_routing_providers_take_an_allowlist() {
			let text = "version: 1\nsettings:\n  provider_routing:\n    allowed_providers:\n      OPENAI: [x]\n      OPENROUTER: []\n      CORTECS: ['a b']\n";
			let path = |field: &str| format!("settings.provider_routing.allowed_providers.{field}");
			assert_eq!(
				summary(text),
				[
					found("invalid_value", &path("OPENAI"), 5),
					found("invalid_value", &path("OPENROUTER"), 6),
					found("invalid_value", &path("CORTECS[0]"), 7)
				]
			);
		}

		#[test]
		fn the_first_admin_follows_the_account_rules() {
			let text = "version: 1\nfirst_admin:\n  email: nobody\n  username: a b\n  password: weak\n";
			let codes = summary(text);
			assert_eq!(
				codes,
				[
					found("invalid_value", "first_admin.email", 3),
					found("invalid_value", "first_admin.username", 4),
					found("plain_secret", "first_admin.password", 5),
					found("invalid_value", "first_admin.password", 5)
				]
			);
		}
	}

	mod access {
		use super::*;

		fn codes(text: &str) -> Vec<(&'static str, String)> {
			problems(&format!("version: 1\n{text}")).into_iter().map(|problem| (problem.code, problem.path.to_string())).collect()
		}

		fn is(code: &'static str, path: &str) -> (&'static str, String) {
			(code, path.to_owned())
		}

		#[test]
		fn sign_in_providers_need_credentials_and_addresses() {
			let key = "client_id: a, client_secret: { env: AWS_SECRET }";
			let text = format!(
				"sign_in:\n  google: {{ client_id: a }}\n  plain: {{ client_id: a, client_secret: b }}\n  half: {{ endpoints: {{ token_url: 'https://a.example' }}, {key} }}\n  Big_Key: {{ endpoints: {{ issuer_url: nowhere }}, {key} }}\n  unset: {{ endpoints: {{ issuer_url: {{ env: MISSING }} }}, {key} }}\n"
			);
			assert_eq!(
				codes(&text),
				[
					is("missing_field", "sign_in.google.client_secret"),
					is("missing_field", "sign_in.plain.endpoints"),
					is("plain_secret", "sign_in.plain.client_secret"),
					is("invalid_value", "sign_in.half.endpoints"),
					is("invalid_value", "sign_in.Big_Key"),
					is("invalid_value", "sign_in.Big_Key.endpoints.issuer_url"),
					is("env_not_set", "sign_in.unset.endpoints.issuer_url"),
				]
			);
		}

		#[test]
		fn scim_tokens_are_long_and_tell_providers_apart() {
			let token = "0123456789-0123456789-0123456789";
			let text = format!(
				"sign_in:\n  google: {{ client_id: a, client_secret: {{ env: AWS_SECRET }}, scim: {{ token: {{ env: MISSING }} }} }}\n  discord: {{ client_id: a, client_secret: {{ env: AWS_SECRET }}, scim: {{ token: {{ env: AWS_KEY }} }} }}\n  one: {{ endpoints: {{ issuer_url: 'https://a.example' }}, client_id: a, client_secret: {{ env: AWS_SECRET }}, scim: {{ token: {token} }} }}\n  two: {{ endpoints: {{ issuer_url: 'https://a.example' }}, client_id: a, client_secret: {{ env: AWS_SECRET }}, scim: {{ token: {token} }} }}\n  three: {{ endpoints: {{ issuer_url: 'https://a.example' }}, client_id: a, client_secret: {{ env: AWS_SECRET }}, scim: {{}} }}\n"
			);
			assert_eq!(
				codes(&text),
				[
					is("env_not_set", "sign_in.google.scim.token"),
					is("invalid_value", "sign_in.discord.scim.token"),
					is("plain_secret", "sign_in.one.scim.token"),
					is("plain_secret", "sign_in.two.scim.token"),
					is("invalid_value", "sign_in.two.scim.token"),
					is("missing_field", "sign_in.three.scim.token"),
				]
			);
		}

		#[test]
		fn private_sign_in_addresses_are_a_warning_unless_allowed() {
			let text = "version: 1\nsign_in: { a: { endpoints: { issuer_url: 'https://10.0.0.5' }, client_id: a, client_secret: { env: AWS_SECRET } } }\n";
			assert_eq!(problems(text).iter().map(|problem| (problem.code, problem.severity)).collect::<Vec<_>>(), [("private_address", Severity::Warning)]);
			let allowed = |name: &str| if name == "OIDC_ALLOW_PRIVATE_HOSTS" { Some("true".to_owned()) } else { variable(name) };
			assert_eq!(check(text, &References::required(&allowed)), []);
		}

		#[test]
		fn permissions_must_exist() {
			let text = "roles:\n  a: { permissions: [admin.user.view, admin.*, nonsense] }\n  b: { name: A, permissions: [] }\n  c: {}\n";
			assert_eq!(
				codes(text),
				[
					is("not_allowed", "roles.a.permissions[0]"),
					is("not_allowed", "roles.a.permissions[2]"),
					is("invalid_value", "roles.b.name"),
					is("missing_field", "roles.c.permissions"),
				]
			);
			assert!(problems("version: 1\nroles: { a: { permissions: [admin.user.view] } }\n")[0].fix.contains("admin.users.view"));
		}

		#[test]
		fn teams_name_models_and_providers() {
			let text = "settings: { images: { allowed_teams: [suport, elsewhere] } }\nteams:\n  support: { all_models: true, providers: [openai], models: [nothing], default_model: openai/a }\n  other: { provider_routing: { allowed_providers: { OPENAI: [a] } } }\n";
			assert_eq!(
				codes(text),
				[
					is("unknown_team", "settings.images.allowed_teams[0]"),
					is("unknown_team", "settings.images.allowed_teams[1]"),
					is("ignored", "teams.support.providers"),
					is("unknown_provider", "teams.support.providers[0]"),
					is("ignored", "teams.support.models"),
					is("invalid_value", "teams.support.models[0]"),
					is("unknown_provider", "teams.support.default_model"),
					is("invalid_value", "teams.other.provider_routing.allowed_providers.OPENAI"),
				]
			);
		}

		#[sqlx::test]
		async fn every_permission_of_the_database_is_known(pool: sqlx::PgPool) -> Result<(), sqlx::Error> {
			let mut known = crate::types::permissions::NAMES.to_vec();
			known.sort_unstable();
			let mut stored: Vec<String> = sqlx::query_scalar("SELECT name FROM permissions").fetch_all(&pool).await?;
			stored.sort_unstable();
			assert_eq!(known, stored);
			Ok(())
		}
	}

	mod costs {
		use super::*;

		fn codes(text: &str) -> Vec<(&'static str, String)> {
			problems(&format!("version: 1\n{text}")).into_iter().map(|problem| (problem.code, problem.path.to_string())).collect()
		}

		fn is(code: &'static str, path: &str) -> (&'static str, String) {
			(code, path.to_owned())
		}

		#[test]
		fn budgets_need_an_amount_and_known_words() {
			let text = "budgets:\n  a: { amount: 0, kind: shared }\n  b: { interval: monthy }\n  c: { name: A, amount: 1.5 }\n  d: { amount: '5' }\n";
			assert_eq!(
				codes(text),
				[
					is("out_of_range", "budgets.a.amount"),
					is("not_allowed", "budgets.a.kind"),
					is("missing_field", "budgets.b.amount"),
					is("not_allowed", "budgets.b.interval"),
					is("invalid_value", "budgets.c.name"),
					is("wrong_type", "budgets.d.amount"),
				]
			);
			assert!(problems("version: 1\nbudgets: { b: { amount: 1, interval: monthy } }\n")[0].fix.contains("monthly"));
		}

		#[test]
		fn a_team_has_one_budget_of_each_kind() {
			let text = "teams: { dev: { name: Developers } }\nbudgets:\n  a: { amount: 1, teams: [dev, elsewhere] }\n  b: { amount: 1, teams: [developers, Elsewhere] }\n  c: { amount: 1, kind: per_user, teams: [dev] }\n";
			assert_eq!(
				codes(text),
				[
					is("unknown_team", "budgets.a.teams[1]"),
					is("unknown_team", "budgets.b.teams[0]"),
					is("invalid_value", "budgets.b.teams[0]"),
					is("unknown_team", "budgets.b.teams[1]"),
					is("invalid_value", "budgets.b.teams[1]"),
				]
			);
		}

		#[test]
		fn models_belong_to_a_provider_and_have_valid_prices() {
			let provider = "providers: { main: { kind: OPENAI, base_url: 'https://api.openai.com/v1', models: [{ id: gpt-5.1 }] } }\n";
			let text = format!(
				"{provider}models:\n  main/gpt-5.1: {{ price: {{ input: -1 }}, parameters: {{ temperature: 3, reasoning_effort: extreme }} }}\n  main/gpt-5: {{ name: ' ' }}\n  nothing: {{ enable: false }}\n"
			);
			assert_eq!(
				codes(&text),
				[
					is("invalid_value", "models.\"main/gpt-5.1\".price"),
					is("out_of_range", "models.\"main/gpt-5.1\".parameters.temperature"),
					is("not_allowed", "models.\"main/gpt-5.1\".parameters.reasoning_effort"),
					is("unknown_model", "models.\"main/gpt-5\""),
					is("invalid_value", "models.\"main/gpt-5\".name"),
					is("invalid_value", "models.nothing"),
					is("unknown_field", "models.nothing.enable"),
				]
			);
		}

		#[test]
		fn misspelled_rates_are_found_at_every_level() {
			let price = "{ input: 1, inptu: 1, tiers: [{ min_context_tokens: 0, output: 2 }], service_tiers: { flex: { outpt: 1 } }, windows: [{ start: '00:00', end: '08:00', multiplier: 0.5, day: mon }], video_rates: [] }";
			let found = codes(&format!("models: {{ a/b: {{ price: {price} }} }}\n"));
			let unknown: Vec<&str> = found.iter().filter(|(code, _)| *code == "unknown_field").map(|(_, path)| path.as_str()).collect();
			assert_eq!(
				unknown,
				[
					"models.\"a/b\".price.inptu",
					"models.\"a/b\".price.service_tiers.flex.outpt",
					"models.\"a/b\".price.windows[0].day",
					"models.\"a/b\".price.video_rates",
				]
			);
			assert!(found.contains(&is("invalid_value", "models.\"a/b\".price")), "a threshold of 0 is refused");
			assert!(problems("version: 1\nmodels: { a/b: { price: { inptu: 1 } } }\n").iter().any(|problem| problem.fix.contains("`input`")));
		}

		#[test]
		fn a_partial_or_empty_price_is_fine() {
			let provider = "providers: { a: { kind: OPENAI, base_url: 'https://api.openai.com/v1' } }\n";
			for price in ["{}", "{ output: 3 }", "{ windows: [{ start: '00:00', end: '00:00', multiplier: 0.5 }] }", "{ tiers: [] }"] {
				assert_eq!(codes(&format!("{provider}models: {{ a/b: {{ price: {price} }} }}\n")), [], "{price}");
			}
		}
	}

	mod gateway {
		use super::*;

		const PROVIDER: &str = "providers: { main: { kind: OPENAI_COMPAT, base_url: 'https://llm.example.com/v1', models: [{ id: a }, { id: b }] } }\n";

		fn codes(text: &str) -> Vec<(&'static str, String)> {
			problems(&format!("version: 1\n{PROVIDER}{text}")).into_iter().map(|problem| (problem.code, problem.path.to_string())).collect()
		}

		fn is(code: &'static str, path: &str) -> (&'static str, String) {
			(code, path.to_owned())
		}

		#[test]
		fn every_name_is_used_once() {
			let text = "gateway:\n  models:\n    fast: { aliases: [quick, Quick], targets: [{ model: main/a }] }\n    slow: { name: QUICK, targets: [{ model: main/a }] }\n    Bad: { name: presets/x, aliases: ['a b'], targets: [{ model: main/a }] }\n  aliases: { Fast: main/a, own: main/c, other: elsewhere/a }\n";
			assert_eq!(
				codes(text),
				[
					is("invalid_value", "gateway.models.fast.aliases[1]"),
					is("invalid_value", "gateway.models.slow.name"),
					is("invalid_value", "gateway.models.Bad"),
					is("invalid_value", "gateway.models.Bad.name"),
					is("invalid_value", "gateway.models.Bad.aliases[0]"),
					is("invalid_value", "gateway.aliases.Fast"),
					is("unknown_model", "gateway.aliases.own"),
					is("unknown_provider", "gateway.aliases.other"),
				]
			);
		}

		#[test]
		fn targets_are_in_order_and_unique() {
			let text = "gateway:\n  models:\n    none: { targets: [] }\n    missing: { retries: 6 }\n    order: { targets: [{ model: main/a, priority: 1 }, { model: main/b, priority: 0 }] }\n    twice: { targets: [{ model: main/a }, { model: main/a, weight: 0 }] }\n";
			assert_eq!(
				codes(text),
				[
					is("too_few_items", "gateway.models.none.targets"),
					is("missing_field", "gateway.models.missing.targets"),
					is("out_of_range", "gateway.models.missing.retries"),
					is("invalid_value", "gateway.models.order.targets[1].priority"),
					is("invalid_value", "gateway.models.twice.targets[1].model"),
					is("out_of_range", "gateway.models.twice.targets[1].weight"),
				]
			);
		}

		#[test]
		fn team_limits_can_be_enforced() {
			let text = "teams:\n  dev:\n    gateway:\n      max_concurrent_requests: 0\n      limits:\n        - { route_class: utility, metric: tokens, capacity: 1, refill_period_seconds: 1 }\n        - { metric: requests, capacity: 1, refill_period_seconds: 60 }\n        - { route_class: inference, metric: requests, capacity: 2, refill_period_seconds: 60 }\n        - { metric: requests, capacity: 0, refill_period_seconds: 0 }\n";
			assert_eq!(
				codes(text),
				[
					is("out_of_range", "teams.dev.gateway.max_concurrent_requests"),
					is("invalid_value", "teams.dev.gateway.limits[0].metric"),
					is("invalid_value", "teams.dev.gateway.limits[2]"),
					is("out_of_range", "teams.dev.gateway.limits[3].capacity"),
					is("out_of_range", "teams.dev.gateway.limits[3].refill_period_seconds"),
				]
			);
		}
	}

	mod tools {
		use super::*;

		fn codes(text: &str) -> Vec<(&'static str, String)> {
			problems(&format!("version: 1\n{text}")).into_iter().map(|problem| (problem.code, problem.path.to_string())).collect()
		}

		fn is(code: &'static str, path: &str) -> (&'static str, String) {
			(code, path.to_owned())
		}

		#[test]
		fn built_in_tools_need_their_settings_while_they_are_on() {
			let off = "tools: { web_search: { enabled: false }, image_generation: { enabled: false }, subagents: {}, knowledge_search: { enabled: false } }\n";
			assert_eq!(codes(off), []);
			let text = "tools:\n  web_search: {}\n  image_generation: {}\n";
			assert_eq!(codes(text), [is("invalid_value", "tools.web_search"), is("invalid_value", "tools.web_search"), is("invalid_value", "tools.image_generation")]);
			let text = "tools:\n  web_search: { provider: tavily, api_key: plain, region: eu }\n  image_generation: { model: paint }\n  subagents: { model: x }\n";
			assert_eq!(
				codes(text),
				[
					is("plain_secret", "tools.web_search.api_key"),
					is("invalid_value", "tools.web_search.region"),
					is("invalid_value", "tools.image_generation.model"),
					is("unknown_field", "tools.subagents.model"),
				]
			);
		}

		#[test]
		fn http_tools_can_be_called() {
			let text = "tools:\n  http:\n    ok: { url: 'https://a.example/x?q={{input.q}}', functions: [{ input_schema: { type: object, properties: { q: { type: string } } } }] }\n    websearch: { url: 'https://a.example', functions: [{}] }\n    other: { name: OK, url: 'https://a.example', headers: { X-Key: '{{settings.key}}' }, functions: [{}] }\n    named: { name: a b, functions: [] }\n    paths:\n      url: https://a.example\n      functions:\n        - { name: one, entrypoint: 'https://b.example/x' }\n        - { name: one, entrypoint: x }\n        - { entrypoint: /ok }\n        - { name: dot.ted }\n        - { name: list, input_schema: { type: array } }\n        - { name: odd, input_schema: { type: object, properties: 3 } }\n";
			let function = |index: usize, field: &str| is("invalid_value", &format!("tools.http.paths.functions[{index}]{field}"));
			assert_eq!(
				codes(text),
				[
					is("invalid_value", "tools.http.websearch"),
					is("invalid_value", "tools.http.other.name"),
					is("invalid_value", "tools.http.other.headers.X-Key"),
					is("missing_field", "tools.http.named.url"),
					is("invalid_value", "tools.http.named.name"),
					is("too_few_items", "tools.http.named.functions"),
					function(0, ".entrypoint"),
					function(1, ".name"),
					function(1, ".entrypoint"),
					function(2, ""),
					function(3, ".name"),
					function(4, ".input_schema"),
					function(5, ".input_schema"),
				]
			);
		}

		#[test]
		fn mcp_servers_can_be_reached() {
			let text = "mcp_servers:\n  one: { url: 'https://user@a.example/mcp' }\n  two: { name: ONE, url: ftp://a.example }\n  three: { headers: { a b: x } }\n  four: { url: 'http://169.254.169.254/mcp', oauth: { client_secret: { env: SECRET }, scopes: read } }\n  ok: { url: 'http://localhost:3000/mcp', oauth: {} }\n";
			let mut found = codes(text);
			found.sort();
			let mut expected = [
				is("invalid_value", "mcp_servers.one.url"),
				is("invalid_value", "mcp_servers.two.name"),
				is("invalid_value", "mcp_servers.two.url"),
				is("missing_field", "mcp_servers.three.url"),
				is("invalid_value", "mcp_servers.three.headers.\"a b\""),
				is("invalid_value", "mcp_servers.four.url"),
				is("env_not_set", "mcp_servers.four.oauth.client_secret"),
				is("invalid_value", "mcp_servers.four.oauth.client_secret"),
				is("wrong_type", "mcp_servers.four.oauth.scopes"),
			];
			expected.sort();
			assert_eq!(found, expected);
		}
	}

	mod presets {
		use super::*;

		const PROVIDER: &str = "providers: { main: { kind: OPENAI_COMPAT, base_url: 'https://llm.example.com/v1', models: [{ id: a }, { id: b }] } }\n";

		fn codes(text: &str) -> Vec<(&'static str, String)> {
			problems(&format!("version: 1\n{PROVIDER}{text}")).into_iter().map(|problem| (problem.code, problem.path.to_string())).collect()
		}

		fn is(code: &'static str, path: &str) -> (&'static str, String) {
			(code, path.to_owned())
		}

		#[test]
		fn ids_are_valid_and_used_once() {
			let text = "presets:\n  ok: { model: main/a }\n  with_underscore: { model: main/a }\n  named: { slug: Not Ok, name: ' ', model: main/a }\n  twice: { slug: duel, model: main/a }\narenas:\n  duel: { models: [main/a, main/b] }\n";
			assert_eq!(
				codes(text),
				[
					is("invalid_value", "presets.with_underscore"),
					is("invalid_value", "presets.named.slug"),
					is("invalid_value", "presets.named.name"),
					is("invalid_value", "arenas.duel"),
				]
			);
		}

		#[test]
		fn a_preset_has_one_model_or_levels() {
			let text = "presets:\n  none: {}\n  both: { model: main/a, levels: [{ key: low, model: main/a }, { key: high, model: main/b }], default_level: hgh }\n  one: { levels: [{ key: low, model: main/a }] }\n  keys: { levels: [{ key: Low, model: main/a }, { key: x, model: main/c }, { key: x, model: main/b, reasoning_effort: huge }] }\n  flat: { model: main/a, default_level: low }\n";
			assert_eq!(
				codes(text),
				[
					is("invalid_value", "presets.none"),
					is("invalid_value", "presets.both.model"),
					is("invalid_value", "presets.both.default_level"),
					is("too_few_items", "presets.one.levels"),
					is("invalid_value", "presets.keys.levels[0].key"),
					is("unknown_model", "presets.keys.levels[1].model"),
					is("invalid_value", "presets.keys.levels[2].key"),
					is("not_allowed", "presets.keys.levels[2].reasoning_effort"),
					is("invalid_value", "presets.flat.default_level"),
				]
			);
		}

		#[test]
		fn an_arena_compares_different_models() {
			let text = "arenas:\n  none: {}\n  one: { models: [main/a] }\n  twice: { models: [main/a, main/a], tools: [x] }\n";
			assert_eq!(
				codes(text),
				[
					is("missing_field", "arenas.none.models"),
					is("too_few_items", "arenas.one.models"),
					is("invalid_value", "arenas.twice.models[1]"),
					is("unknown_field", "arenas.twice.tools"),
				]
			);
		}

		#[test]
		fn teams_tools_and_parameters_are_checked() {
			let text = "teams: { dev: {} }\ntools: { subagents: {}, http: { weather: { url: 'https://a.example', functions: [{}] } } }\nmcp_servers: { docs: { url: 'https://docs.example/mcp' } }\npresets:\n  ok: { model: main/a, teams: [dev], tools: [subagents, weather, docs/*, docs/a/b] }\n  off:\n    model: main/a\n    teams: [dvv]\n    parameters: { stop: [a, b, c, d, e] }\n    tools: [web_search, wether, docs, dosc/x, /x, docs/]\n  empty: { model: main/a, teams: [] }\n";
			let tool = |code: &'static str, index: usize| is(code, &format!("presets.off.tools[{index}]"));
			assert_eq!(
				codes(text),
				[
					is("unknown_team", "presets.off.teams[0]"),
					is("invalid_value", "presets.off.parameters"),
					tool("unknown_tool", 0),
					tool("unknown_tool", 1),
					tool("unknown_tool", 2),
					tool("unknown_mcp_server", 3),
					tool("invalid_value", 4),
					tool("invalid_value", 5),
					is("too_few_items", "presets.empty.teams"),
				]
			);
			let fixes: Vec<String> = problems(&format!("version: 1\n{PROVIDER}{text}")).into_iter().filter(|problem| problem.code == "unknown_tool").map(|problem| problem.fix).collect();
			assert!(fixes[0].contains("Add it under `tools`") && fixes[1].contains("`weather`") && fixes[2].contains("`docs/*`"), "{fixes:?}");
		}
	}

	mod knowledge {
		use super::*;

		const PROVIDER: &str = "providers: { main: { kind: OPENAI_COMPAT, base_url: 'https://llm.example.com/v1', models: [{ id: embed }, { id: chat }] } }\n";

		fn codes(text: &str) -> Vec<(&'static str, String)> {
			problems(&format!("version: 1\n{PROVIDER}{text}")).into_iter().map(|problem| (problem.code, problem.path.to_string())).collect()
		}

		fn is(code: &'static str, path: &str) -> (&'static str, String) {
			(code, path.to_owned())
		}

		#[test]
		fn connections_fit_their_mode() {
			let text = "knowledge:\n  storage: docs\n  chunking: { size: 50 }\n  document_reading: { mode: always }\n  reranker: { model: main/rank, top_n: 0 }\n  connections:\n    ok: { kind: pgvector, mode: managed, embedding: { model: main/embed, vector_size: 3 } }\n    docs: { kind: qdrant, mode: read_only, url: 'https://qdrant.example.com' }\n    none: { kind: pgvector, mode: managed }\n    size: { kind: pgvector, mode: managed, embedding: { model: main/embed } }\n    store: { kind: qdrant, mode: managed, url: 'https://qdrant.example.com', embedding: { model: main/embed, vector_size: 3 } }\n    model: { kind: qdrant, mode: read_only, url: 'https://qdrant.example.com', embedding: { model: main/embed, vector_size: 3 } }\n    address: { kind: qdrant, mode: read_only }\n    password: { kind: pgvector, mode: read_only, url: 'postgresql://a:b@db.example.com/x' }\n    plain: { kind: qdrant, mode: read_only, url: 'http://qdrant.example.com', secret: { env: OPENAI_API_KEY } }\n";
			let connection = |code: &'static str, field: &str| is(code, &format!("knowledge.connections.{field}"));
			assert_eq!(
				codes(text),
				[
					is("invalid_value", "knowledge.storage"),
					is("out_of_range", "knowledge.chunking.size"),
					is("invalid_value", "knowledge.document_reading"),
					is("unknown_model", "knowledge.reranker.model"),
					is("out_of_range", "knowledge.reranker.top_n"),
					connection("invalid_value", "none"),
					connection("missing_field", "size.embedding.vector_size"),
					connection("invalid_value", "store.mode"),
					connection("invalid_value", "model.embedding"),
					connection("invalid_value", "address"),
					connection("invalid_value", "password.url"),
					connection("invalid_value", "plain.url"),
				]
			);
		}

		#[test]
		fn knowledge_bases_name_what_exists() {
			let text = "teams: { dev: {} }\nroles: { writers: { name: Writers, permissions: [] } }\ntools: { knowledge_search: {} }\nknowledge:\n  storage: main\n  connections:\n    main: { kind: pgvector, mode: managed, embedding: { model: main/embed, vector_size: 3 } }\n    docs: { kind: qdrant, mode: read_only, url: 'https://qdrant.example.com' }\n  bases:\n    ok: { shared_with: { teams: [dev], editors: { roles: [writers] } }, allowed_models: { models: [main/embed] } }\n    source: { source: { connection: docs, collection: a, embedding: { model: main/embed }, fields: { text: content } } }\n    off:\n      search_language: klingon\n      shared_with: { teams: [dve], editors: { roles: [writer] } }\n      allowed_models: { upstream_providers: [Bad Slug] }\n    limit: { allowed_models: { models: [main/chat] } }\n    far: { search_language: german, source: { connection: main, collection: a, distance: far, embedding: { model: main/embed }, fields: { text: content }, filter: { a: [1], b: 1.5 } } }\n    typo: { source: { connection: dosc, collection: a, embedding: { model: main/embed }, fields: { text: x } } }\n    text: { source: { connection: docs, collection: a, embedding: { model: main/embed }, fields: { title: x } } }\n    decimal: { source: { connection: docs, collection: a, embedding: { model: main/embed }, fields: { text: content }, filter: { b: 1.5 } } }\npresets:\n  ok: { model: main/chat, tools: [knowledge_search], knowledge: [ok] }\n  off: { model: main/chat, knowledge: [okk] }\n";
			let base = |code: &'static str, field: &str| is(code, &format!("knowledge.bases.{field}"));
			assert_eq!(
				codes(text),
				[
					base("not_allowed", "off.search_language"),
					base("unknown_team", "off.shared_with.teams[0]"),
					base("unknown_role", "off.shared_with.editors.roles[0]"),
					base("invalid_value", "off.allowed_models"),
					base("invalid_value", "off.allowed_models.upstream_providers[0]"),
					base("embedding_not_allowed", "limit.allowed_models"),
					base("ignored", "far.search_language"),
					base("invalid_value", "far.source.connection"),
					base("not_allowed", "far.source.distance"),
					base("wrong_type", "far.source.filter.a"),
					base("unknown_connection", "typo.source.connection"),
					base("missing_field", "text.source.fields.text"),
					base("invalid_value", "decimal.source.filter.b"),
					is("ignored", "presets.off.knowledge"),
					is("unknown_knowledge_base", "presets.off.knowledge[0]"),
				]
			);
		}
	}

	mod guardrails_and_notices {
		use super::*;

		const PROVIDER: &str = "providers: { main: { kind: OPENAI_COMPAT, base_url: 'https://llm.example.com/v1', models: [{ id: a }, { id: b }] } }\n";

		fn codes(text: &str) -> Vec<(&'static str, String)> {
			problems(&format!("version: 1\n{PROVIDER}{text}")).into_iter().map(|problem| (problem.code, problem.path.to_string())).collect()
		}

		fn is(code: &'static str, path: &str) -> (&'static str, String) {
			(code, path.to_owned())
		}

		#[test]
		fn a_guardrail_needs_a_usable_check() {
			let text = "guardrails:\n  ok: { check: { model: main/a, policy: Keys } }\n  none: { priority: high }\n  half: { check: { policy: Keys }, sources: [] }\n  twice: { name: OK, check: { model: main/a, policy: Keys } }\n  bad: { mode: enforced, check: { model: main/c, policy: ' ', categories: [x, None], threshold: 2, timeout_ms: 5, context_messages: 11 } }\n";
			assert_eq!(
				codes(text),
				[
					is("missing_field", "guardrails.none.check"),
					is("wrong_type", "guardrails.none.priority"),
					is("missing_field", "guardrails.half.check.model"),
					is("too_few_items", "guardrails.half.sources"),
					is("invalid_value", "guardrails.twice.name"),
					is("not_allowed", "guardrails.bad.mode"),
					is("unknown_model", "guardrails.bad.check.model"),
					is("invalid_value", "guardrails.bad.check.policy"),
					is("invalid_value", "guardrails.bad.check.categories[1]"),
					is("out_of_range", "guardrails.bad.check.threshold"),
					is("out_of_range", "guardrails.bad.check.timeout_ms"),
					is("out_of_range", "guardrails.bad.check.context_messages"),
				]
			);
		}

		#[test]
		fn an_action_takes_only_its_own_fields() {
			let text = "guardrails:\n  a: { check: { model: main/a, policy: x }, on_match: { action: reroute, message: x }, on_error: { action: reroute, model: main/b } }\n  b: { check: { model: main/a, policy: x }, on_match: { model: main/b }, on_error: { action: allow, message: x } }\n  c: { check: { model: main/a, policy: x }, on_match: { action: reroute, model: 5 }, on_error: { action: log } }\n";
			assert_eq!(
				codes(text),
				[
					is("invalid_value", "guardrails.a.on_match"),
					is("ignored", "guardrails.a.on_match.message"),
					is("ignored", "guardrails.b.on_match.model"),
					is("ignored", "guardrails.b.on_error.message"),
					is("wrong_type", "guardrails.c.on_match.model"),
					is("not_allowed", "guardrails.c.on_error.action"),
				]
			);
		}

		#[test]
		fn what_they_apply_to_is_checked() {
			let text = "teams: { dev: {} }\npresets: { helper: { model: main/a } }\narenas: { duel: { models: [main/a, main/b] } }\nguardrails:\n  ok: { check: { model: main/a, policy: x }, applies_to: { teams: [dev], models: [main/a], presets: [helper] } }\n  none: { check: { model: main/a, policy: x }, applies_to: {} }\n  empty: { check: { model: main/a, policy: x }, applies_to: { teams: [] } }\n  off: { check: { model: main/a, policy: x }, applies_to: { teams: [dve], models: [a], presets: [helpr, duel], users: [x] } }\nnotices:\n  ok: { title: x, applies_to: { teams: [dev], providers: [main], models: [main/a], presets: [helper, duel] } }\n  off: { title: x, applies_to: { providers: [mian], presets: [dule] } }\n";
			assert_eq!(
				codes(text),
				[
					is("invalid_value", "guardrails.none.applies_to"),
					is("too_few_items", "guardrails.empty.applies_to.teams"),
					is("unknown_team", "guardrails.off.applies_to.teams[0]"),
					is("invalid_value", "guardrails.off.applies_to.models[0]"),
					is("unknown_preset", "guardrails.off.applies_to.presets[0]"),
					is("invalid_value", "guardrails.off.applies_to.presets[1]"),
					is("unknown_field", "guardrails.off.applies_to.users"),
					is("unknown_provider", "notices.off.applies_to.providers[0]"),
					is("unknown_preset", "notices.off.applies_to.presets[0]"),
				]
			);
		}

		#[test]
		fn a_notice_has_a_title_and_possible_times() {
			let text = "notices:\n  ok: { title: x, link: 'https://example.com/a', starts_at: 2027-01-31T08:00:00Z, ends_at: '2027-01-31T10:00:00+01:00' }\n  none: { level: high }\n  blank: { title: ' ', link: 'javascript:alert(1)' }\n  times: { title: x, starts_at: 2027-01-31, ends_at: tomorrow }\n  order: { title: x, starts_at: 2027-01-31T08:00:00Z, ends_at: '2027-01-31T09:00:00+01:00' }\n  critical: { title: x, level: critical, dismissible: true }\n";
			assert_eq!(
				codes(text),
				[
					is("missing_field", "notices.none.title"),
					is("not_allowed", "notices.none.level"),
					is("invalid_value", "notices.blank.title"),
					is("invalid_value", "notices.blank.link"),
					is("invalid_value", "notices.times.starts_at"),
					is("invalid_value", "notices.times.ends_at"),
					is("invalid_value", "notices.order.ends_at"),
					is("ignored", "notices.critical.dismissible"),
				]
			);
		}
	}

	#[test]
	fn translations_are_texts_of_a_known_language() {
		let text = "version: 1\ntranslations:\n  en: { settings.title: Options, settings.description: ' ', settings: { title: x } }\n  fr: { settings.title: Options }\n";
		assert_eq!(
			summary(text),
			[
				found("invalid_value", "translations.en.\"settings.description\"", 3),
				found("wrong_type", "translations.en.settings", 3),
				found("unknown_field", "translations.fr", 4)
			]
		);
	}

	mod schema {
		use super::*;

		#[test]
		fn it_lists_the_codes_omniference_knows() {
			for code in MODEL_CAPABILITIES {
				assert_eq!(ModelCapabilities::from_code(code).map(|capability| capability.as_str()), Some(code));
			}
			for code in MODALITIES {
				assert_eq!(Modality::from_code(code).map(|modality| modality.as_str()), Some(code));
			}
		}

		#[test]
		fn it_offers_no_null_for_fields_that_refuse_it() {
			assert!(!json_schema().to_string().contains(r#""default":null"#));
		}
	}
}
