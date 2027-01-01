#[cfg(test)]
mod tests {
	use crate::config::Config;
	use crate::tests::support::{TestResult, config_variable, create_user, start_with_file as start};
	use crate::types::config_file::{load, refresh_references};
	use crate::types::models::Model;
	use crate::types::oauth::{OAuthProvider, SaveOAuthProviderRequest};
	use crate::types::{AppError, ImagesPageAccess, Role, RoleActor, RoleError, RoleResponse, SaveRoleRequest, SaveTeamRequest, Team, TeamError, TeamProviderRouting, UpdateTeamRequest};
	use crate::utils::response::ErrorCode;
	use sqlx::PgPool;
	use uuid::Uuid;

	fn refused<T>(result: Result<T, AppError>) -> bool {
		matches!(result, Err(AppError::Code(ErrorCode::ManagedByConfigFile)))
	}

	async fn audit_rows(pool: &PgPool) -> Result<i64, sqlx::Error> {
		sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'config_updated'").fetch_one(pool).await
	}

	async fn release(pool: &PgPool) -> TestResult {
		Ok(load(pool, None, &config_variable).await.map(|_| ())?)
	}

	mod sign_in {
		use super::*;

		const GOOGLE: &str = "sign_in:\n  google: { client_id: app, client_secret: { env: KEY } }\n";
		const COMPANY: &str = "sign_in:\n  company: { endpoints: { issuer_url: 'http://127.0.0.1:9' }, client_id: app, client_secret: { env: NEW_KEY }, enabled: true }\n";

		async fn only(pool: &PgPool) -> TestResult<OAuthProvider> {
			let mut providers = OAuthProvider::list(pool).await?;
			assert_eq!(providers.len(), 1);
			Ok(providers.pop().ok_or("provider missing")?)
		}

		async fn insert_company(pool: &PgPool, issuer: &str) -> Result<(), sqlx::Error> {
			sqlx::query("INSERT INTO oauth_providers (slug, name, issuer_url, authorization_url, token_url, userinfo_url, client_id, client_secret, scopes, claim_mapping) VALUES ('company', 'Old', $1, 'https://id.example/a', 'https://id.example/t', 'https://id.example/u', 'old', 'old', '{openid}', '{}')")
				.bind(issuer)
				.execute(pool)
				.await?;
			Ok(())
		}

		#[sqlx::test]
		async fn a_preset_only_needs_credentials(pool: PgPool) -> TestResult {
			start(&pool, GOOGLE).await?;
			let google = only(&pool).await?;
			assert_eq!((google.slug.as_str(), google.name.as_str(), google.icon.as_deref()), ("google", "Google", Some("google")));
			assert_eq!(google.token_url, "https://oauth2.googleapis.com/token");
			assert_eq!(google.plain_client_secret()?, "sk-first");
			assert_eq!(audit_rows(&pool).await?, 1);
			let updated_at = "SELECT updated_at::text FROM oauth_providers";
			let before: String = sqlx::query_scalar(updated_at).fetch_one(&pool).await?;
			start(&pool, GOOGLE).await?;
			assert_eq!(sqlx::query_scalar::<_, String>(updated_at).fetch_one(&pool).await?, before);
			assert_eq!(audit_rows(&pool).await?, 1);

			start(&pool, &GOOGLE.replace("env: KEY", "env: NEW_KEY").replace("client_id: app", "client_id: other, trust_email: true")).await?;
			let changed = only(&pool).await?;
			assert_eq!((changed.id, changed.client_id.as_str(), changed.trust_email), (google.id, "other", true));
			assert_eq!(changed.plain_client_secret()?, "sk-second");
			Ok(())
		}

		#[sqlx::test]
		async fn it_is_locked_until_it_leaves_the_file(pool: PgPool) -> TestResult {
			start(&pool, GOOGLE).await?;
			let google = only(&pool).await?;
			assert!(OAuthProvider::list_responses(&pool).await?[0].managed_by_config_file);
			let request = SaveOAuthProviderRequest {
				slug: "google".to_owned(),
				name: "Mine".to_owned(),
				icon: None,
				endpoints: Default::default(),
				client_id: "mine".to_owned(),
				client_secret: None,
				scopes: Vec::new(),
				claim_mapping: Default::default(),
				trust_email: false,
				allow_registration: true,
				enabled: true,
			};
			assert!(refused(OAuthProvider::update(&pool, google.id, &request, &google.endpoints()).await));
			assert!(refused(OAuthProvider::delete(&pool, google.id).await));
			assert_eq!(only(&pool).await?.name, "Google");

			start(&pool, "settings: {}\n").await?;
			assert!(!only(&pool).await?.enabled);
			assert!(OAuthProvider::update(&pool, google.id, &request, &google.endpoints()).await?.is_some());
			start(&pool, "settings: {}\n").await?;
			assert!(only(&pool).await?.enabled, "a released provider is not disabled again");
			assert!(OAuthProvider::delete(&pool, google.id).await?);
			Ok(())
		}

		#[sqlx::test]
		async fn a_silent_issuer_keeps_the_known_addresses(pool: PgPool) -> TestResult {
			start(&pool, COMPANY).await?;
			assert!(OAuthProvider::list(&pool).await?.is_empty(), "without addresses nothing is created");
			insert_company(&pool, "http://127.0.0.1:9").await?;
			start(&pool, COMPANY).await?;
			let company = only(&pool).await?;
			assert_eq!((company.name.as_str(), company.token_url.as_str()), ("company", "https://id.example/t"));
			assert_eq!(company.plain_client_secret()?, "sk-second");
			Ok(())
		}

		#[sqlx::test]
		async fn a_new_silent_issuer_never_gets_mixed_with_the_old_one(pool: PgPool) -> TestResult {
			insert_company(&pool, "https://other.example").await?;
			start(&pool, COMPANY).await?;
			let company = only(&pool).await?;
			assert_eq!((company.client_id.as_str(), company.enabled), ("old", true));
			start(&pool, &COMPANY.replace("enabled: true", "enabled: false")).await?;
			let company = only(&pool).await?;
			assert_eq!((company.client_id.as_str(), company.enabled), ("old", false), "the file can always turn it off");
			Ok(())
		}
	}

	mod roles {
		use super::*;

		const HELP: &str = "roles:\n  help: { name: Help desk, permissions: [admin.users.view, admin.users.view] }\n";

		async fn find(pool: &PgPool, name: &str) -> TestResult<RoleResponse> {
			Ok(Role::list_detailed(pool).await?.into_iter().find(|role| role.name == name).ok_or("role missing")?)
		}

		#[sqlx::test]
		async fn they_are_created_changed_and_released(pool: PgPool) -> TestResult {
			start(&pool, HELP).await?;
			let role = find(&pool, "Help desk").await?;
			assert_eq!((role.permissions.as_slice(), role.managed_by_config_file), (["admin.users.view".to_owned()].as_slice(), true));
			start(&pool, HELP).await?;
			assert_eq!(audit_rows(&pool).await?, 1);
			start(&pool, "roles: { help: { permissions: [admin.teams.view] } }\n").await?;
			let renamed = find(&pool, "help").await?;
			assert_eq!((renamed.id, renamed.permissions.as_slice()), (role.id, ["admin.teams.view".to_owned()].as_slice()));

			let user = create_user(&pool).await?;
			let held = ["admin.*".to_owned()];
			let actor = RoleActor { id: &user, permissions: &held };
			let request = SaveRoleRequest { name: "Mine".to_owned(), permissions: Vec::new() };
			assert!(matches!(Role::update(&pool, &actor, &role.id, &request).await, Err(RoleError::ManagedByConfigFile)));
			assert!(matches!(Role::delete(&pool, &actor, &role.id).await, Err(RoleError::ManagedByConfigFile)));
			start(&pool, "settings: {}\n").await?;
			assert!(!find(&pool, "help").await?.managed_by_config_file);
			Role::delete(&pool, &actor, &role.id).await?;
			Ok(())
		}

		#[sqlx::test]
		async fn built_in_roles_keep_their_name_and_someone_can_manage_roles(pool: PgPool) -> TestResult {
			start(&pool, "roles: { user: { permissions: [settings.*, admin.teams.view] } }\n").await?;
			assert_eq!(find(&pool, "user").await?.permissions, ["admin.teams.view", "settings.*"]);
			assert!(start(&pool, "roles: { user: { name: Member, permissions: [settings.*] } }\n").await.is_err());
			assert!(start(&pool, "roles: { admin: { permissions: [admin.users.view] } }\n").await.is_err());
			assert_eq!(find(&pool, "user").await?.permissions, ["admin.teams.view", "settings.*"]);
			assert!(find(&pool, "admin").await?.permissions.contains(&"admin.*".to_owned()));
			Ok(())
		}
	}

	mod teams {
		use super::*;

		const FILE: &str = "settings: { images: { allowed_teams: [dev, General] } }\nproviders:\n  main: { kind: OPENAI, base_url: 'https://api.openai.com/v1' }\nteams:\n  dev: { name: Developers, description: ' Builds ', providers: [main], models: [main/gpt-5, main/later], default_model: main/later, provider_routing: { selector_enabled: true, allowed_providers: { OPENROUTER: [DeepInfra] } } }\n";

		async fn find(pool: &PgPool, name: &str) -> Result<Team, sqlx::Error> {
			sqlx::query_as("SELECT * FROM teams WHERE name = $1").bind(name).fetch_one(pool).await
		}

		async fn insert_model(pool: &PgPool, model: &str) -> Result<Uuid, sqlx::Error> {
			sqlx::query_scalar("INSERT INTO models (provider_id, model_id, display_name, is_enabled) SELECT id, $1, $1, true FROM providers RETURNING id")
				.bind(model)
				.fetch_one(pool)
				.await
		}

		async fn save_request(team: &Team, pool: &PgPool) -> TestResult<SaveTeamRequest> {
			let access = team.model_access(pool).await?;
			Ok(SaveTeamRequest {
				name: team.name.clone(),
				description: team.description.clone(),
				allow_all_models: team.allow_all_models,
				default_model_id: team.default_model_id,
				members: Vec::new(),
				provider_ids: access.provider_ids,
				model_ids: access.model_ids,
				provider_routing: team.provider_routing(),
			})
		}

		#[sqlx::test]
		async fn models_are_granted_once_they_exist(pool: PgPool) -> TestResult {
			start(&pool, FILE).await?;
			let team = find(&pool, "Developers").await?;
			assert_eq!(team.description.as_deref(), Some("Builds"));
			assert_eq!(team.provider_routing().allowed_providers.values().next().map(Vec::as_slice), Some(["deepinfra".to_owned()].as_slice()));
			let access = team.model_access(&pool).await?;
			assert_eq!((access.provider_ids.len(), access.model_ids.len(), team.default_model_id), (1, 0, None));
			assert_eq!(audit_rows(&pool).await?, 1);
			start(&pool, FILE).await?;
			assert_eq!((find(&pool, "Developers").await?.updated_at, audit_rows(&pool).await?), (team.updated_at, 1));

			let model = insert_model(&pool, "main/later").await?;
			assert!(!refresh_references(&pool).await?, "no setting changed");
			let team = find(&pool, "Developers").await?;
			assert_eq!((team.model_access(&pool).await?.model_ids, team.default_model_id), (vec![model], Some(model)));
			assert_eq!(audit_rows(&pool).await?, 2);
			refresh_references(&pool).await?;
			assert_eq!(audit_rows(&pool).await?, 2);
			Ok(())
		}

		#[sqlx::test]
		async fn only_members_can_change_outside_the_file(pool: PgPool) -> TestResult {
			start(&pool, FILE).await?;
			let (team, admin) = (find(&pool, "Developers").await?, create_user(&pool).await?);
			assert!(team.detailed_response(&pool).await?.managed_by_config_file);
			let model = insert_model(&pool, "main/other").await?;

			let mut request = save_request(&team, &pool).await?;
			request.members = serde_json::from_value(serde_json::json!([{"user_id": admin, "role": "admin"}]))?;
			team.save(&pool, &admin, &request).await?;
			team.set_members(&pool, &[admin]).await?;
			assert!(Team::is_member(&pool, &team.id, &admin).await?);

			let managed = |result: Result<(), TeamError>| matches!(result, Err(TeamError::ManagedByConfigFile));
			request.members.clear();
			request.model_ids = vec![model];
			assert!(managed(team.save(&pool, &admin, &request).await.map(drop)));
			let mut request = save_request(&team, &pool).await?;
			request.provider_routing = TeamProviderRouting::default();
			assert!(managed(team.save(&pool, &admin, &request).await.map(drop)));
			let rename = UpdateTeamRequest { name: Some("Mine".to_owned()), description: None, allow_all_models: None, default_model_id: None };
			assert!(managed(team.update(&pool, &rename).await.map(drop)));
			assert!(managed(team.update_model_access(&pool, &admin, &[], &[]).await));
			assert!(managed(Model::replace_assignments(&pool, &admin, &model, &[team.id]).await));
			assert!(managed(team.delete(&pool).await.map(drop)));
			assert!(Team::is_member(&pool, &team.id, &admin).await?, "a refused form removes no members");

			start(&pool, "settings: {}\n").await?;
			assert!(!team.detailed_response(&pool).await?.managed_by_config_file);
			assert_eq!(team.model_access(&pool).await?.provider_ids.len(), 1, "a released team keeps its models");
			assert!(team.delete(&pool).await?);
			Ok(())
		}

		#[sqlx::test]
		async fn a_team_of_the_settings_pages_is_taken_over(pool: PgPool) -> TestResult {
			let general = find(&pool, "General").await?;
			start(&pool, "teams: { all: { name: general, all_models: true } }\n").await?;
			let taken = find(&pool, "general").await?;
			assert_eq!((taken.id, taken.is_default), (general.id, true));
			start(&pool, "teams: { all: { name: Everyone, all_models: true }, new: { name: general } }\n").await?;
			assert_eq!(find(&pool, "Everyone").await?.id, general.id);
			sqlx::query("INSERT INTO teams (name) VALUES ('Sales')").execute(&pool).await?;
			let error = start(&pool, "teams: { all: { name: Sales } }\n").await.map_err(|error| error.to_string());
			assert!(error.is_err_and(|error| error.contains("teams.all")));
			assert_eq!(find(&pool, "Everyone").await?.id, general.id);
			Ok(())
		}

		#[sqlx::test]
		async fn a_group_of_an_identity_provider_keeps_its_name(pool: PgPool) -> TestResult {
			let id: Uuid = sqlx::query_scalar("INSERT INTO teams (name) VALUES ('Group') RETURNING id").fetch_one(&pool).await?;
			sqlx::query("INSERT INTO oauth_providers (slug, name, authorization_url, token_url, userinfo_url, client_id, client_secret, scopes, claim_mapping) VALUES ('sso', 'SSO', 'a', 't', 'u', 'c', 's', '{}', '{}')").execute(&pool).await?;
			sqlx::query("INSERT INTO scim_groups (team_id, provider) VALUES ($1, 'sso')").bind(id).execute(&pool).await?;
			start(&pool, "teams: { g: { name: group, all_models: true } }\n").await?;
			let team = find(&pool, "Group").await?;
			assert_eq!((team.id, team.allow_all_models), (id, true));
			let rows = audit_rows(&pool).await?;
			start(&pool, "teams: { g: { name: group, all_models: true } }\n").await?;
			assert_eq!(audit_rows(&pool).await?, rows);
			Ok(())
		}

		#[sqlx::test]
		async fn the_images_page_can_be_limited_to_teams(pool: PgPool) -> TestResult {
			start(&pool, FILE).await?;
			Config::init(&pool).await?;
			let (config, admin) = (Config::get(), create_user(&pool).await?);
			let stored = |pool: PgPool| async move { sqlx::query_scalar::<_, String>("SELECT value FROM app_config WHERE key = 'image_access'").fetch_optional(&pool).await };
			let access: ImagesPageAccess = serde_json::from_str(&stored(pool.clone()).await?.ok_or("access missing")?)?;
			assert_eq!((access.everyone, access.team_ids.len()), (false, 2));
			assert!(refused(config.replace_image_access(&pool, &admin, &ImagesPageAccess::default()).await));
			let mut reversed = access.clone();
			reversed.team_ids.reverse();
			config.replace_image_access(&pool, &admin, &reversed).await?;

			start(&pool, "settings: { images: { allowed_teams: [] } }\n").await?;
			let nobody: ImagesPageAccess = serde_json::from_str(&stored(pool.clone()).await?.ok_or("access missing")?)?;
			assert!(!nobody.everyone && nobody.team_ids.is_empty());
			start(&pool, "settings: { images: { allowed_teams: [unknown] } }\n").await?;
			assert!(stored(pool.clone()).await?.ok_or("access missing")?.contains("false"), "an unknown team never opens the page to everyone");
			start(&pool, "settings: { images: { allowed_teams: null } }\n").await?;
			assert!(stored(pool.clone()).await?.is_none());
			release(&pool).await?;
			config.replace_image_access(&pool, &admin, &reversed).await?;
			Ok(())
		}
	}
}
