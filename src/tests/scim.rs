//! SCIM provisioning tests: request parsing, the users a token may see, linking with SSO and tokens.

#[cfg(test)]
mod parsing {
	use crate::types::{UserChange, UserFilter};
	use serde_json::json;

	#[test]
	fn an_entra_user_reads_its_primary_email_and_ignores_unknown_attributes() {
		let body = json!({
			"schemas": ["urn:ietf:params:scim:schemas:core:2.0:User", "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User"],
			"externalId": "0a1b",
			"userName": "Sam@Example.com",
			"active": "True",
			"name": {"givenName": "Sam"},
			"emails": [{"value": "other@example.com", "type": "home"}, {"value": "sam@example.com", "type": "work", "primary": true}],
			"urn:ietf:params:scim:schemas:extension:enterprise:2.0:User": {"department": "IT"}
		});
		let change = UserChange::from_resource(&body).unwrap();

		assert_eq!(change.user_name.as_deref(), Some("Sam@Example.com"));
		assert_eq!(change.external_id, Some(Some("0a1b".to_owned())));
		assert_eq!(change.email.as_deref(), Some("sam@example.com"));
		assert_eq!(change.active, Some(true));
	}

	#[test]
	fn a_user_needs_a_user_name_and_an_email() {
		assert_eq!(UserChange::from_resource(&json!({"emails": []})).unwrap_err().reason, "user_name_required");
		assert_eq!(UserChange::from_resource(&json!({"userName": "sam"})).unwrap_err().reason, "email_required");
		assert_eq!(UserChange::from_resource(&json!({"userName": "sam@example.com"})).unwrap().email.as_deref(), Some("sam@example.com"));
	}

	#[test]
	fn patch_reads_entra_operations_with_string_booleans_and_without_path() {
		let body = json!({"schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], "Operations": [
			{"op": "Replace", "path": "active", "value": "False"},
			{"op": "Add", "value": {"externalId": "x1", "displayName": "ignored"}},
			{"op": "replace", "path": "emails[type eq \"work\"].value", "value": "new@example.com"}
		]});
		let change = UserChange::from_patch(&body).unwrap();

		assert_eq!(change.active, Some(false));
		assert_eq!(change.external_id, Some(Some("x1".to_owned())));
		assert_eq!(change.email.as_deref(), Some("new@example.com"));
		assert_eq!(change.user_name, None);
	}

	#[test]
	fn one_invalid_operation_refuses_the_whole_patch() {
		let operations = |second: serde_json::Value| json!({"Operations": [{"op": "replace", "path": "active", "value": false}, second]});

		assert_eq!(UserChange::from_patch(&operations(json!({"op": "remove"}))).unwrap_err().scim_type, Some("noTarget"));
		assert_eq!(UserChange::from_patch(&operations(json!({"op": "remove", "path": "userName"}))).unwrap_err().scim_type, Some("mutability"));
		assert_eq!(UserChange::from_patch(&operations(json!({"op": "replace", "path": "active", "value": "maybe"}))).unwrap_err().reason, "invalid_active");
		assert_eq!(UserChange::from_patch(&operations(json!({"op": "move", "path": "active"}))).unwrap_err().reason, "invalid_patch");
		assert_eq!(UserChange::from_patch(&json!({"op": "replace"})).unwrap_err().reason, "invalid_patch");
	}

	#[test]
	fn removing_the_external_id_clears_it() {
		let change = UserChange::from_patch(&json!({"Operations": [{"op": "remove", "path": "externalId"}]})).unwrap();

		assert_eq!(change.external_id, Some(None));
	}

	#[test]
	fn filters_read_user_name_and_external_id_only() {
		assert_eq!(UserFilter::parse(r#"userName eq "sam@example.com""#).unwrap(), UserFilter::UserName("sam@example.com".to_owned()));
		assert_eq!(UserFilter::parse(r#"externalId EQ "a b""#).unwrap(), UserFilter::ExternalId("a b".to_owned()));
		assert!(UserFilter::parse(r#"emails co "x""#).is_err());
		assert!(UserFilter::parse("userName eq sam").is_err());
		assert!(UserFilter::parse(r#"userName sw "s""#).is_err());
	}
}

#[cfg(test)]
mod provisioning {
	use crate::tests::support::{TestResult, insert_user};
	use crate::types::oauth::{OAuthEndpoints, OAuthProvider, OAuthUserInfo, ResolvedEndpoints, SaveOAuthProviderRequest, SignInKind};
	use crate::types::{CreateScimTokenRequest, ScimContext, ScimError, ScimToken, ScimUserRow, User, UserChange, UserFilter};
	use serde_json::json;
	use sqlx::PgPool;
	use uuid::Uuid;

	fn ok<T>(result: Result<T, ScimError>) -> TestResult<T> {
		result.map_err(|error| format!("{error:?}").into())
	}

	async fn provider(pool: &PgPool) -> TestResult<OAuthProvider> {
		crate::utils::encryption::init_for_test([0x42; 32])?;
		let request = SaveOAuthProviderRequest {
			slug: "entra".to_owned(),
			name: "Entra".to_owned(),
			icon: None,
			endpoints: OAuthEndpoints::default(),
			client_id: "app".to_owned(),
			client_secret: Some("s3cret".to_owned()),
			scopes: vec!["openid".to_owned()],
			claim_mapping: Default::default(),
			trust_email: false,
			allow_registration: true,
			enabled: true,
		};
		let endpoints = ResolvedEndpoints {
			issuer_url: None,
			authorization_url: "https://id.example.com/auth".to_owned(),
			token_url: "https://id.example.com/token".to_owned(),
			userinfo_url: "https://id.example.com/userinfo".to_owned(),
		};
		Ok(OAuthProvider::create(pool, &request, &endpoints).await?)
	}

	fn context(provider: &OAuthProvider) -> ScimContext {
		ScimContext { token_id: Uuid::new_v4(), token_name: "Entra".to_owned(), provider: provider.slug.clone() }
	}

	fn info(provider: &OAuthProvider, subject: &str, email: &str) -> OAuthUserInfo {
		OAuthUserInfo {
			provider: provider.slug.clone(),
			provider_user_id: subject.to_owned(),
			email: Some(email.to_owned()),
			email_verified: Some(true),
			username: Some("Sam".to_owned()),
			raw_data: json!({"sub": subject}),
		}
	}

	fn user(name: &str, external_id: &str) -> UserChange {
		UserChange::from_resource(&json!({"userName": name, "externalId": external_id})).unwrap()
	}

	async fn find(pool: &PgPool, context: &ScimContext, id: &Uuid) -> TestResult<Option<ScimUserRow>> {
		Ok(context.find(pool, id).await?)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_created_user_is_found_by_user_name_and_external_id(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let (created, new) = ok(context.create(&pool, &user("sam@example.com", "e1")).await)?;

		assert!(new);
		let by_name = context.list(&pool, Some(&UserFilter::UserName("SAM@example.com".to_owned())), 1, 100).await?;
		let by_external = context.list(&pool, Some(&UserFilter::ExternalId("e1".to_owned())), 1, 100).await?;
		assert_eq!(by_name.users.first().map(|user| user.id), Some(created.id));
		assert_eq!(by_external.users.first().map(|user| user.id), Some(created.id));
		assert_eq!(context.list(&pool, None, 1, 0).await?.total, 1);
		let again = context.create(&pool, &user("sam@example.com", "e2")).await.unwrap_err();
		assert_eq!(again.reason, "user_exists");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn password_accounts_are_invisible_and_their_email_is_not_taken_over(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let local = insert_user(&pool, "admin").await?;

		assert!(find(&pool, &context, &local).await?.is_none());
		assert_eq!(context.list(&pool, Some(&UserFilter::UserName("admin@example.com".to_owned())), 1, 100).await?.total, 0);
		let refused = context.create(&pool, &user("admin@example.com", "e1")).await.unwrap_err();
		assert_eq!(refused.reason, "email_taken");
		let deactivate = UserChange { active: Some(false), ..UserChange::default() };
		assert_eq!(context.update(&pool, &local, &deactivate, "scim_user_deactivated").await.unwrap_err().reason, "not_found");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_sso_user_is_linked_by_subject_instead_of_duplicated(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let (sso, _) = provider.sign_in(&pool, &info(&provider, "sub-1", "sam@example.com")).await.map_err(|e| format!("{e:?}"))?;
		let (linked, new) = ok(context.create(&pool, &user("sam.renamed@example.com", "sub-1")).await)?;

		assert!(!new);
		assert_eq!(linked.id, sso.id);
		assert_eq!(linked.user_name.as_deref(), Some("sam.renamed@example.com"));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_provisioned_user_signs_in_through_sso_with_a_matching_subject(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let (created, _) = ok(context.create(&pool, &user("sam@example.com", "sub-1")).await)?;
		let mut unverified = info(&provider, "sub-1", "elsewhere@example.com");
		unverified.email_verified = Some(false);
		let (user, kind) = provider.sign_in(&pool, &unverified).await.map_err(|e| format!("{e:?}"))?;

		assert_eq!(kind, SignInKind::Linked);
		assert_eq!(user.id, created.id);
		let (again, kind) = provider.sign_in(&pool, &unverified).await.map_err(|e| format!("{e:?}"))?;
		assert_eq!((again.id, kind), (created.id, SignInKind::Existing));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn deactivating_disables_the_user_and_every_write_moves_last_modified(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let (created, _) = ok(context.create(&pool, &user("sam@example.com", "e1")).await)?;
		let patch = ok(UserChange::from_patch(&json!({"Operations": [{"op": "Replace", "path": "active", "value": "False"}]})))?;
		let updated = ok(context.update(&pool, &created.id, &patch, "scim_user_updated").await)?;

		assert!(updated.disabled_at.is_some());
		assert!(updated.updated_at > created.updated_at);
		let nothing = ok(context.update(&pool, &created.id, &UserChange::default(), "scim_user_updated").await)?;
		assert!(nothing.updated_at > updated.updated_at);
		assert!(User::find_by_id(&pool, &created.id).await?.ok_or("user")?.disabled_at.is_some());
		let refused = provider.sign_in(&pool, &info(&provider, "e1", "sam@example.com")).await;
		assert!(matches!(refused, Err(crate::types::oauth::SignInError::AccountDisabled)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn tokens_authenticate_until_revoked(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let admin = insert_user(&pool, "admin").await?;
		let request = CreateScimTokenRequest { name: "Entra".to_owned(), provider_id: provider.id };
		let created = ScimToken::create(&pool, &admin, &request).await?.ok_or("token")?;

		let context = ScimToken::authenticate(&pool, &created.secret).await?.ok_or("context")?;
		assert_eq!(context.provider, "entra");
		assert!(ScimToken::authenticate(&pool, &format!("{}x", created.secret)).await?.is_none());
		assert!(ScimToken::revoke(&pool, &admin, &created.token.id).await?);
		assert!(ScimToken::authenticate(&pool, &created.secret).await?.is_none());
		let blank = CreateScimTokenRequest { name: "  ".to_owned(), provider_id: provider.id };
		assert!(ScimToken::create(&pool, &admin, &blank).await?.is_none());
		Ok(())
	}
}
