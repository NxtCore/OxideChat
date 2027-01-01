#[cfg(test)]
mod tests {
	use crate::config::Config;
	use crate::tests::support::{TestResult, create_user};
	use crate::types::config_file::{ConfigFileEntries, load, refresh_references};
	use crate::types::providers::{Provider, ProviderPatch, ProviderResponse};
	use crate::types::{AppError, AssignmentKind, AssignmentRef, ReplaceAssignmentsRequest, UpdateGlobalConfigRequest};
	use crate::utils::encryption::decrypt_api_key;
	use crate::utils::response::ErrorCode;
	use sqlx::PgPool;
	use std::collections::BTreeMap;
	use uuid::Uuid;

	const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
	const PROVIDER: &str = "providers:\n  main: { kind: OPENAI, name: OpenAI, base_url: 'https://api.openai.com/v1', api_key: { env: KEY } }\n";

	fn variable(name: &str) -> Option<String> {
		match name {
			"KEY" => Some("sk-first".to_owned()),
			"NEW_KEY" => Some("sk-second".to_owned()),
			"PASSWORD" => Some("Str0ng-password".to_owned()),
			_ => None,
		}
	}

	/// Starts the server's configuration with a file that has this content after its version.
	async fn start(pool: &PgPool, content: &str) -> TestResult {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		let path = std::env::temp_dir().join(format!("oxidechat-startup-{}.yaml", Uuid::new_v4()));
		std::fs::write(&path, format!("version: 1\n{content}"))?;
		let result = load(pool, path.to_str(), &variable).await;
		std::fs::remove_file(&path)?;
		Ok(result?)
	}

	async fn settings(pool: &PgPool) -> TestResult<BTreeMap<String, String>> {
		let rows: Vec<(String, String)> = sqlx::query_as("SELECT key, value FROM app_config").fetch_all(pool).await?;
		Ok(rows.into_iter().collect())
	}

	async fn only_provider(pool: &PgPool) -> TestResult<Provider> {
		let mut providers = Provider::list_for_admin(pool).await?;
		assert_eq!(providers.len(), 1);
		Ok(providers.pop().ok_or("provider missing")?)
	}

	async fn insert_provider(pool: &PgPool, name: &str) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar("INSERT INTO providers (kind, name, base_url, is_enabled) VALUES ('OPENAI', $1, 'https://old.example/v1', true) RETURNING id")
			.bind(name)
			.fetch_one(pool)
			.await
	}

	async fn insert_model(pool: &PgPool, provider: &Uuid, model: &str) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar("INSERT INTO models (provider_id, model_id, display_name, is_enabled) VALUES ($1, $2, $2, true) RETURNING id")
			.bind(provider)
			.bind(model)
			.fetch_one(pool)
			.await
	}

	async fn audit_rows(pool: &PgPool) -> Result<i64, sqlx::Error> {
		sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'config_updated' AND actor_id IS NULL").fetch_one(pool).await
	}

	fn refused<T>(result: Result<T, AppError>) -> bool {
		matches!(result, Err(AppError::Code(ErrorCode::ManagedByConfigFile)))
	}

	mod apply {
		use super::*;

		#[sqlx::test]
		async fn settings_and_providers_are_stored_once(pool: PgPool) -> TestResult {
			let icon = std::env::temp_dir().join(format!("oxidechat-icon-{}.png", Uuid::new_v4()));
			std::fs::write(&icon, PNG)?;
			let text = format!(
				"settings:\n  instance: {{ name: ' Acme ', icon: {} }}\n  language: de\n  default_starters: null\n  default_theme: {{ light: {{ primary: red, background: blue }} }}\n  storage: {{ quota_mb: 5 }}\n  registration: {{ enabled: false }}\n{PROVIDER}",
				icon.display()
			);
			start(&pool, &text).await?;
			let stored = settings(&pool).await?;
			assert_eq!(stored["instance_name"], "Acme");
			assert_eq!(stored["language"], "de");
			assert_eq!(stored["default_starters"], "null");
			assert_eq!(stored["storage_quota_mb"], "5");
			assert_eq!(stored["registration_enabled"], "false");
			let icon_id: Uuid = stored["instance_icon_id"].parse()?;
			assert!(crate::types::is_safe_stored_image(&pool, icon_id).await?);
			let provider = only_provider(&pool).await?;
			assert_eq!((provider.name.as_str(), provider.is_enabled), ("OpenAI", true));
			assert_eq!(decrypt_api_key(provider.api_key.as_deref().ok_or("key missing")?)?, "sk-first");
			assert_eq!(audit_rows(&pool).await?, 1);
			let metadata: String = sqlx::query_scalar("SELECT metadata::text FROM audit_logs WHERE event = 'config_updated'").fetch_one(&pool).await?;
			assert!(metadata.contains("OpenAI") && !metadata.contains("sk-first"));

			start(&pool, &text).await?;
			std::fs::remove_file(&icon)?;
			assert_eq!(settings(&pool).await?, stored, "the same file changes nothing, not even the icon");
			assert_eq!(only_provider(&pool).await?.updated_at, provider.updated_at);
			assert_eq!(audit_rows(&pool).await?, 1);
			Ok(())
		}

		#[sqlx::test]
		async fn a_changed_provider_keeps_its_id(pool: PgPool) -> TestResult {
			start(&pool, PROVIDER).await?;
			let before = only_provider(&pool).await?;
			start(
				&pool,
				"providers:\n  main: { kind: OPENAI, name: Renamed, base_url: 'https://eu.example/v1', api_key: { env: NEW_KEY }, extra_headers: { X-Team: a }, protocols: [responses, embeddings], reported_cost: { unit: usd } }\n",
			)
			.await?;
			let after = only_provider(&pool).await?;
			assert_eq!((after.id, after.name.as_str(), after.base_url.as_str()), (before.id, "Renamed", "https://eu.example/v1"));
			assert_eq!(decrypt_api_key(after.api_key.as_deref().ok_or("key missing")?)?, "sk-second");
			assert!(after.reported_cost.is_some());
			start(&pool, "providers:\n  main: { kind: OPENAI, base_url: 'https://eu.example/v1' }\n").await?;
			let cleared = only_provider(&pool).await?;
			assert_eq!(cleared.name, "main");
			assert!(cleared.api_key.is_none() && cleared.reported_cost.is_none() && cleared.protocols.0.is_empty());
			assert_eq!(cleared.extra_headers.0, serde_json::json!({}));
			Ok(())
		}

		#[sqlx::test]
		async fn aws_credentials_can_replace_a_key(pool: PgPool) -> TestResult {
			let text = |auth: &str| format!("providers: {{ b: {{ kind: BEDROCK, base_url: 'https://bedrock-runtime.eu-central-1.amazonaws.com', {auth} }} }}\n");
			start(&pool, &text("api_key: { env: KEY }")).await?;
			start(&pool, &text("aws: { region: eu-central-1, access_key_id: { env: KEY }, secret_access_key: { env: NEW_KEY } }")).await?;
			let provider = only_provider(&pool).await?;
			assert!(provider.api_key.is_none());
			assert_eq!(provider.aws()?.map(|aws| aws.secret_access_key).as_deref(), Some("sk-second"));
			start(&pool, &text("aws: { region: eu-central-1, access_key_id: { env: KEY }, secret_access_key: { env: NEW_KEY } }")).await?;
			assert_eq!(only_provider(&pool).await?.updated_at, provider.updated_at);
			start(&pool, &text("api_key: { env: KEY }")).await?;
			let provider = only_provider(&pool).await?;
			assert!(provider.aws()?.is_none() && provider.api_key.is_some());
			Ok(())
		}

		#[sqlx::test]
		async fn a_provider_of_the_settings_pages_with_the_same_name_is_taken_over(pool: PgPool) -> TestResult {
			let id = insert_provider(&pool, "openai").await?;
			start(&pool, PROVIDER).await?;
			let provider = only_provider(&pool).await?;
			assert_eq!((provider.id, provider.base_url.as_str()), (id, "https://api.openai.com/v1"));
			assert!(ConfigFileEntries::manages_provider(&pool, &id).await?);
			start(&pool, &PROVIDER.replace("main:", "other_key:")).await?;
			let provider = only_provider(&pool).await?;
			assert_eq!((provider.id, provider.is_enabled), (id, true), "a new key with the same name goes on with the provider");
			Ok(())
		}

		#[sqlx::test]
		async fn what_leaves_the_file_is_released(pool: PgPool) -> TestResult {
			start(&pool, &format!("settings: {{ language: de }}\n{PROVIDER}")).await?;
			start(&pool, "settings: {}\n").await?;
			let provider = only_provider(&pool).await?;
			assert!(!provider.is_enabled);
			assert_eq!(settings(&pool).await?["language"], "de", "a setting keeps its value");
			assert!(ConfigFileEntries::settings(&pool).await?.is_empty());
			let enable = ProviderPatch { is_enabled: Some(true), ..Default::default() };
			assert!(Provider::patch_system(&pool, &provider.id, &enable).await?.is_some());
			start(&pool, "settings: {}\n").await?;
			assert!(only_provider(&pool).await?.is_enabled, "a released provider is not disabled again");
			Ok(())
		}

		#[sqlx::test]
		async fn without_a_file_everything_is_released_and_stays_on(pool: PgPool) -> TestResult {
			start(&pool, &format!("settings: {{ language: de }}\n{PROVIDER}")).await?;
			load(&pool, None, &variable).await?;
			let provider = only_provider(&pool).await?;
			assert!(provider.is_enabled);
			assert!(ConfigFileEntries::settings(&pool).await?.is_empty());
			assert!(Provider::delete_system(&pool, &provider.id).await?);
			Ok(())
		}
	}

	mod references {
		use super::*;

		const SETTINGS: &str = "settings:\n  default_model: main/gpt-5\n  title_generation: { model: Elsewhere/org/model }\n  interactive_ui: { providers: [main], models: [main/gpt-5, main/none] }\n";

		#[sqlx::test]
		async fn models_are_found_by_key_or_name_once_they_exist(pool: PgPool) -> TestResult {
			let other = insert_provider(&pool, "elsewhere").await?;
			let titles = insert_model(&pool, &other, "elsewhere/org/model").await?;
			start(&pool, &format!("{SETTINGS}{PROVIDER}")).await?;
			let provider = Provider::list_for_admin(&pool).await?.into_iter().find(|provider| provider.name == "OpenAI").ok_or("provider missing")?;
			let stored = settings(&pool).await?;
			assert_eq!(stored["title_model_id"], titles.to_string());
			assert_eq!(stored["interactive_ui_providers"], format!("[\"{}\"]", provider.id));
			assert_eq!(stored["interactive_ui_models"], "[]");
			assert!(!stored.contains_key("default_model_id"));

			assert!(!refresh_references(&pool).await?);
			let model = insert_model(&pool, &provider.id, "openai/gpt-5").await?;
			assert!(refresh_references(&pool).await?);
			assert!(!refresh_references(&pool).await?);
			let stored = settings(&pool).await?;
			assert_eq!(stored["default_model_id"], model.to_string());
			assert_eq!(stored["interactive_ui_models"], format!("[\"{model}\"]"));
			Ok(())
		}
	}

	mod lock {
		use super::*;

		#[sqlx::test]
		async fn settings_of_the_file_cannot_change(pool: PgPool) -> TestResult {
			start(&pool, &format!("settings: {{ language: de, title_generation: {{ enabled: true }}, interactive_ui: {{ providers: [main] }} }}\n{PROVIDER}")).await?;
			Config::init(&pool).await?;
			let (config, admin) = (Config::get(), create_user(&pool).await?);
			let update = |json: &str| serde_json::from_str::<UpdateGlobalConfigRequest>(json);
			let before = settings(&pool).await?;
			assert!(refused(config.apply_update(&pool, &admin, &update(r#"{"language":"en"}"#)?).await));
			assert!(refused(config.apply_update(&pool, &admin, &update(r#"{"registration":{"enabled":false},"title_generation":{"enabled":false,"model_id":null}}"#)?).await));
			assert_eq!(settings(&pool).await?, before, "nothing of a refused form is stored");
			config.apply_update(&pool, &admin, &update(r#"{"language":"de","storage":{"quota_mb":7}}"#)?).await?;
			assert_eq!(settings(&pool).await?["storage_quota_mb"], "7");

			let nothing = ReplaceAssignmentsRequest { targets: Vec::new() };
			assert!(refused(Config::replace_interactive_ui_assignments(&pool, &admin, &nothing).await));
			let same = ReplaceAssignmentsRequest {
				targets: vec![AssignmentRef { kind: AssignmentKind::Provider, id: Some(only_provider(&pool).await?.id), role: None }],
			};
			assert!(Config::replace_interactive_ui_assignments(&pool, &admin, &same).await.is_ok());
			Ok(())
		}

		#[sqlx::test]
		async fn providers_of_the_file_cannot_change(pool: PgPool) -> TestResult {
			start(&pool, PROVIDER).await?;
			let free = insert_provider(&pool, "Free").await?;
			let providers = ProviderResponse::list(&pool, Provider::list_for_admin(&pool).await?).await?;
			let managed: Vec<(&str, bool)> = providers.iter().map(|provider| (provider.name.as_str(), provider.managed_by_config_file)).collect();
			assert_eq!(managed, [("Free", false), ("OpenAI", true)]);
			let patch = ProviderPatch { is_enabled: Some(false), ..Default::default() };
			assert!(refused(Provider::patch_system(&pool, &providers[1].id, &patch).await));
			assert!(refused(Provider::delete_system(&pool, &providers[1].id).await));
			assert!(Provider::list_for_admin(&pool).await?.iter().all(|provider| provider.is_enabled));
			assert!(Provider::patch_system(&pool, &free, &patch).await?.is_some());
			assert!(Provider::delete_system(&pool, &free).await?);
			Ok(())
		}
	}

	mod startup {
		use super::*;

		const ADMIN: &str = "first_admin: { email: boss@example.com, username: boss, password: { env: PASSWORD } }\n";

		#[sqlx::test]
		async fn a_file_with_an_error_changes_nothing(pool: PgPool) -> TestResult {
			let before = settings(&pool).await?;
			assert!(start(&pool, &format!("settings: {{ language: de }}\n{}", PROVIDER.replace("KEY", "UNSET"))).await.is_err());
			assert!(start(&pool, "settings: { language: xx }\n").await.is_err());
			assert!(load(&pool, Some("/does/not/exist.yaml"), &variable).await.is_err());
			assert_eq!(settings(&pool).await?, before);
			assert!(Provider::list_for_admin(&pool).await?.is_empty());
			Ok(())
		}

		#[sqlx::test]
		async fn the_first_admin_is_created_once(pool: PgPool) -> TestResult {
			assert!(start(&pool, &ADMIN.replace("PASSWORD", "UNSET")).await.is_err());
			start(&pool, ADMIN).await?;
			start(&pool, &ADMIN.replace("boss", "other")).await?;
			start(&pool, &ADMIN.replace("PASSWORD", "UNSET")).await?;
			let users: Vec<(String, bool)> = sqlx::query_as(
				"SELECT u.username, EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.name = 'admin') AND EXISTS(SELECT 1 FROM workspaces w WHERE w.user_id = u.id) FROM users u",
			)
			.fetch_all(&pool)
			.await?;
			assert_eq!(users, [("boss".to_owned(), true)]);
			Ok(())
		}

		#[sqlx::test]
		async fn servers_starting_together_create_one_provider(pool: PgPool) -> TestResult {
			crate::utils::encryption::init_for_test([0x42; 32])?;
			let path = std::env::temp_dir().join(format!("oxidechat-startup-{}.yaml", Uuid::new_v4()));
			std::fs::write(&path, format!("version: 1\n{PROVIDER}"))?;
			let (first, second) = tokio::join!(load(&pool, path.to_str(), &variable), load(&pool, path.to_str(), &variable));
			std::fs::remove_file(&path)?;
			first?;
			second?;
			only_provider(&pool).await?;
			Ok(())
		}
	}
}
