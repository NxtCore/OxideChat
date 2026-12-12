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
	fn values_longer_than_the_database_keeps_are_refused() {
		let long = "x".repeat(256);
		assert_eq!(UserChange::from_resource(&json!({"userName": "sam@example.com", "externalId": long})).unwrap_err().reason, "invalid_external_id");
		assert_eq!(UserChange::from_resource(&json!({"userName": format!("{long}@example.com")})).unwrap_err().reason, "invalid_user_name");
	}

	#[test]
	fn only_the_plain_work_and_primary_email_paths_change_the_email() {
		let patch = |path: &str| UserChange::from_patch(&json!({"Operations": [{"op": "replace", "path": path, "value": "new@example.com"}]}));
		let email = |path: &str| patch(path).unwrap().email;

		assert_eq!(email(r#"Emails[type  EQ "Work"].value"#).as_deref(), Some("new@example.com"));
		assert_eq!(email("emails[primary eq true].value").as_deref(), Some("new@example.com"));
		assert_eq!(email(r#"emails[type eq "work" and primary eq true].value"#).as_deref(), Some("new@example.com"));
		assert_eq!(patch(r#"emails[type eq "work" and primary eq false].value"#).unwrap_err().scim_type, Some("noTarget"));
		assert_eq!(patch(r#"emails[type eq "home"].value"#).unwrap_err().scim_type, Some("noTarget"));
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
pub(crate) mod provisioning {
	use crate::tests::support::{TestResult, insert_user};
	use crate::types::oauth::{OAuthEndpoints, OAuthProvider, OAuthUserInfo, ResolvedEndpoints, SaveOAuthProviderRequest, SignInKind};
	use crate::types::{CreateScimTokenRequest, ScimContext, ScimError, ScimToken, ScimUserRow, User, UserChange, UserFilter};
	use serde_json::json;
	use sqlx::PgPool;
	use uuid::Uuid;

	fn ok<T>(result: Result<T, ScimError>) -> TestResult<T> {
		result.map_err(|error| format!("{error:?}").into())
	}

	pub(super) async fn provider(pool: &PgPool) -> TestResult<OAuthProvider> {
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

	pub(super) fn context(provider: &OAuthProvider) -> ScimContext {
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

	pub(super) fn user(name: &str, external_id: &str) -> UserChange {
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

	async fn sso(pool: &PgPool, provider: &OAuthProvider, subject: &str, email: &str) -> TestResult<User> {
		Ok(provider.sign_in(pool, &info(provider, subject, email)).await.map_err(|e| format!("{e:?}"))?.0)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_external_id_never_moves_an_account_that_already_signs_in(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let admin = sso(&pool, &provider, "sub-admin", "admin@example.com").await?;
		let retarget = ok(UserChange::from_patch(&json!({"Operations": [{"op": "replace", "path": "externalId", "value": "sub-attacker"}]})))?;
		ok(context.update(&pool, &admin.id, &retarget, "scim_user_updated").await)?;

		let mut attacker = info(&provider, "sub-attacker", "attacker@example.com");
		attacker.email_verified = Some(false);
		let refused = provider.sign_in(&pool, &attacker).await;
		assert!(refused.is_err());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn lookups_that_name_different_accounts_are_refused(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		sso(&pool, &provider, "sub-sam", "sam@example.com").await?;
		sso(&pool, &provider, "sub-dana", "dana@example.com").await?;

		let refused = context.create(&pool, &user("sam@example.com", "sub-dana")).await.unwrap_err();
		assert_eq!(refused.reason, "conflicting_match");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_removed_external_id_no_longer_matches_the_subject(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let sam = sso(&pool, &provider, "sub-sam", "sam@example.com").await?;
		let subject = UserFilter::ExternalId("sub-sam".to_owned());

		assert_eq!(context.list(&pool, Some(&subject), 1, 100).await?.users.first().and_then(|user| user.external_id.clone()).as_deref(), Some("sub-sam"));
		let remove = ok(UserChange::from_patch(&json!({"Operations": [{"op": "remove", "path": "externalId"}]})))?;
		let updated = ok(context.update(&pool, &sam.id, &remove, "scim_user_updated").await)?;
		assert_eq!(updated.external_id, None);
		assert_eq!(context.list(&pool, Some(&subject), 1, 100).await?.total, 0);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn the_first_scim_write_keeps_the_subject_as_external_id(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let sam = sso(&pool, &provider, "sub-sam", "sam@example.com").await?;
		let deactivate = ok(UserChange::from_patch(&json!({"Operations": [{"op": "replace", "path": "active", "value": false}]})))?;

		let updated = ok(context.update(&pool, &sam.id, &deactivate, "scim_user_updated").await)?;
		assert_eq!(updated.external_id.as_deref(), Some("sub-sam"));
		let found = context.list(&pool, Some(&UserFilter::ExternalId("sub-sam".to_owned())), 1, 100).await?;
		assert_eq!(found.users.first().map(|user| user.id), Some(sam.id));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_subject_another_account_holds_does_not_block_the_first_write(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let (dana, _) = ok(context.create(&pool, &user("dana@example.com", "sub-dana")).await)?;
		let sam = sso(&pool, &provider, "sub-sam", "sam@example.com").await?;
		let claim = ok(UserChange::from_patch(&json!({"Operations": [{"op": "replace", "path": "externalId", "value": "sub-sam"}]})))?;
		ok(context.update(&pool, &dana.id, &claim, "scim_user_updated").await)?;
		let deactivate = |external_id: Option<&str>| {
			let mut operations = vec![json!({"op": "replace", "path": "active", "value": false})];
			if let Some(external_id) = external_id {
				operations.push(json!({"op": "replace", "path": "externalId", "value": external_id}));
			}
			UserChange::from_patch(&json!({"Operations": operations})).unwrap()
		};

		let updated = ok(context.update(&pool, &sam.id, &deactivate(None), "scim_user_updated").await)?;
		assert!(updated.disabled_at.is_some());
		assert_eq!(updated.external_id, None);
		let replaced = ok(context.update(&pool, &sam.id, &deactivate(Some("sub-456")), "scim_user_updated").await)?;
		assert_eq!(replaced.external_id.as_deref(), Some("sub-456"));
		let taken = context.update(&pool, &sam.id, &deactivate(Some("sub-sam")), "scim_user_updated").await.unwrap_err();
		assert_eq!(taken.reason, "user_exists");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_new_link_takes_the_requested_external_id(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let (dana, _) = ok(context.create(&pool, &user("dana@example.com", "sub-dana")).await)?;
		let sam = sso(&pool, &provider, "sub-sam", "sam@example.com").await?;
		let claim = ok(UserChange::from_patch(&json!({"Operations": [{"op": "replace", "path": "externalId", "value": "sub-sam"}]})))?;
		ok(context.update(&pool, &dana.id, &claim, "scim_user_updated").await)?;
		let change = ok(UserChange::from_patch(&json!({"Operations": [
			{"op": "replace", "path": "active", "value": false},
			{"op": "replace", "path": "externalId", "value": "sub-456"}
		]})))?;

		let updated = ok(context.update(&pool, &sam.id, &change, "scim_user_updated").await)?;
		assert!(updated.disabled_at.is_some());
		assert_eq!(updated.external_id.as_deref(), Some("sub-456"));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_refused_sso_sign_in_keeps_a_disabled_accounts_password(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let local = insert_user(&pool, "alex").await?;
		sqlx::query("UPDATE users SET disabled_at = NOW() WHERE id = $1").bind(local).execute(&pool).await?;
		let email = User::find_by_id(&pool, &local).await?.ok_or("user")?.email;

		let refused = provider.sign_in(&pool, &info(&provider, "sub-alex", &email)).await;
		assert!(matches!(refused, Err(crate::types::oauth::SignInError::AccountDisabled)));
		let after = User::find_by_id(&pool, &local).await?.ok_or("user")?;
		assert!(after.password_hash.is_some());
		assert!(User::find_by_identity(&pool, &provider.slug, "sub-alex").await?.is_none());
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

#[cfg(test)]
mod group_parsing {
	use crate::types::{GroupChange, GroupFilter, MemberOperation, MemberRef};
	use serde_json::json;

	fn user(id: &str) -> MemberRef {
		MemberRef { value: id.to_owned(), group: false }
	}

	#[test]
	fn a_group_needs_a_display_name_and_keeps_members_when_they_are_left_out() {
		let change = GroupChange::from_resource(&json!({"displayName": " Engineering ", "externalId": "g1", "members": [{"value": "a"}]})).unwrap();

		assert_eq!(change.display_name.as_deref(), Some("Engineering"));
		assert_eq!(change.external_id, Some(Some("g1".to_owned())));
		assert_eq!(change.members, vec![MemberOperation::Replace(vec![user("a")])]);
		assert!(GroupChange::from_resource(&json!({"displayName": "Renamed"})).unwrap().members.is_empty());
		assert_eq!(GroupChange::from_resource(&json!({"members": []})).unwrap_err().reason, "display_name_required");
		assert_eq!(GroupChange::from_resource(&json!({"displayName": "x".repeat(101)})).unwrap_err().reason, "display_name_required");
	}

	#[test]
	fn patch_reads_entra_and_okta_member_operations_in_order() {
		let body = json!({"schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], "Operations": [
			{"op": "Add", "path": "members", "value": [{"value": "a"}, {"value": "b"}]},
			{"op": "Remove", "path": "members", "value": [{"value": "b"}]},
			{"op": "remove", "path": "members[value eq \"c\"]"},
			{"op": "replace", "path": "members", "value": [{"value": "d"}]},
			{"op": "Replace", "value": {"id": "ignored", "displayName": "New name"}},
			{"op": "remove", "path": "members"}
		]});
		let change = GroupChange::from_patch(&body).unwrap();

		assert_eq!(change.display_name.as_deref(), Some("New name"));
		assert_eq!(
			change.members,
			vec![
				MemberOperation::Add(vec![user("a"), user("b")]),
				MemberOperation::Remove(vec![user("b")]),
				MemberOperation::Remove(vec![user("c")]),
				MemberOperation::Replace(vec![user("d")]),
				MemberOperation::Clear,
			]
		);
	}

	#[test]
	fn a_member_typed_as_group_is_marked_and_bad_operations_refuse_the_patch() {
		let typed = GroupChange::from_patch(&json!({"Operations": [{"op": "add", "path": "members", "value": [{"value": "g", "type": "Group"}]}]})).unwrap();
		assert_eq!(typed.members, vec![MemberOperation::Add(vec![MemberRef { value: "g".to_owned(), group: true }])]);

		let refused = |operation: serde_json::Value| GroupChange::from_patch(&json!({"Operations": [{"op": "add", "path": "members", "value": [{"value": "a"}]}, operation]})).unwrap_err();
		assert_eq!(refused(json!({"op": "remove", "path": "displayName"})).scim_type, Some("mutability"));
		assert_eq!(refused(json!({"op": "add", "path": "members", "value": [{"display": "no value"}]})).reason, "invalid_members");
		assert_eq!(refused(json!({"op": "add", "path": "members", "value": "a"})).reason, "invalid_members");
		assert_eq!(refused(json!({"op": "remove"})).scim_type, Some("noTarget"));
	}

	#[test]
	fn group_filters_read_display_name_and_external_id_only() {
		assert_eq!(GroupFilter::parse(r#"displayName eq "Sales Team""#).unwrap(), GroupFilter::DisplayName("Sales Team".to_owned()));
		assert_eq!(GroupFilter::parse(r#"externalId eq "g1""#).unwrap(), GroupFilter::ExternalId("g1".to_owned()));
		assert_eq!(GroupFilter::parse(r#"userName eq "x""#).unwrap_err().reason, "invalid_group_filter");
	}
}

#[cfg(test)]
mod groups {
	use super::provisioning::{context, provider, user};
	use crate::tests::support::{TestResult, insert_user};
	use crate::types::{
		AssignmentKind, AssignmentRef, CreateAdminUserRequest, CreateTeamRequest, GroupChange, GroupFilter, ReplaceAssignmentsRequest, RoleActor, RoleError, SaveTeamRequest, ScimContext, ScimError, ScimGroupRow, Team, TeamError,
		TeamMemberInput, TeamRole, UpdateTeamRequest, User,
	};
	use serde_json::{Value, json};
	use sqlx::PgPool;
	use uuid::Uuid;

	fn ok<T>(result: Result<T, ScimError>) -> TestResult<T> {
		result.map_err(|error| format!("{error:?}").into())
	}

	async fn scim_user(pool: &PgPool, context: &ScimContext, name: &str) -> TestResult<Uuid> {
		Ok(ok(context.create(pool, &user(&format!("{name}@example.com"), name)).await)?.0.id)
	}

	fn resource(name: &str, members: &[Uuid]) -> GroupChange {
		let members: Vec<Value> = members.iter().map(|id| json!({"value": id})).collect();
		GroupChange::from_resource(&json!({"displayName": name, "externalId": format!("ext-{name}"), "members": members})).unwrap()
	}

	fn patch(operations: Value) -> GroupChange {
		GroupChange::from_patch(&json!({"Operations": operations})).unwrap()
	}

	async fn member_ids(pool: &PgPool, team_id: &Uuid) -> TestResult<Vec<Uuid>> {
		Ok(sqlx::query_scalar("SELECT user_id FROM team_members WHERE team_id = $1 ORDER BY user_id").bind(team_id).fetch_all(pool).await?)
	}

	fn sorted(mut ids: Vec<Uuid>) -> Vec<Uuid> {
		ids.sort_unstable();
		ids
	}

	async fn created(pool: &PgPool, context: &ScimContext, name: &str, members: &[Uuid]) -> TestResult<ScimGroupRow> {
		ok(context.create_group(pool, &resource(name, members)).await)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_pushed_group_creates_a_managed_team_found_by_name_and_external_id(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let sam = scim_user(&pool, &context, "sam").await?;
		let group = created(&pool, &context, "Engineering", &[sam]).await?;

		assert_eq!(member_ids(&pool, &group.id).await?, vec![sam]);
		let team = Team::find_by_id(&pool, &group.id).await?.ok_or("team")?;
		assert_eq!(team.name, "Engineering");
		assert_eq!(Team::manager(&pool, &team.id).await?.map(|manager| manager.provider), Some("entra".to_owned()));
		let by_name = context.list_groups(&pool, Some(&GroupFilter::DisplayName("engineering".to_owned())), 1, 100).await?;
		let by_external = context.list_groups(&pool, Some(&GroupFilter::ExternalId("ext-Engineering".to_owned())), 1, 100).await?;
		assert_eq!(by_name.groups.first().map(|group| group.id), Some(group.id));
		assert_eq!(by_external.groups.first().map(|group| group.id), Some(group.id));
		assert_eq!(context.create_group(&pool, &resource("engineering", &[])).await.unwrap_err().reason, "group_exists");
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_name_of_a_team_scim_does_not_manage_is_refused_and_the_default_team_is_untouched(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let default_name: String = sqlx::query_scalar("SELECT name FROM teams WHERE is_default").fetch_one(&pool).await?;
		let before = context.list_groups(&pool, None, 1, 100).await?.total;
		sqlx::query("INSERT INTO teams (name) VALUES ('Sales')").execute(&pool).await?;

		assert_eq!(context.create_group(&pool, &resource("SALES", &[])).await.unwrap_err().reason, "team_exists");
		assert_eq!(context.create_group(&pool, &resource(&default_name, &[])).await.unwrap_err().reason, "team_exists");
		let other = created(&pool, &context, "Support", &[]).await?;
		let rename = GroupChange { display_name: Some("Sales".to_owned()), ..GroupChange::default() };
		assert_eq!(context.update_group(&pool, &other.id, &rename, "scim_group_updated").await.unwrap_err().reason, "team_exists");
		assert_eq!(context.list_groups(&pool, None, 1, 100).await?.total, before + 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_request_with_an_unknown_member_or_a_group_changes_nothing(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let sam = scim_user(&pool, &context, "sam").await?;
		let local = insert_user(&pool, "local").await?;
		let group = created(&pool, &context, "Engineering", &[sam]).await?;
		let other = created(&pool, &context, "Design", &[]).await?;

		let cases = [
			(json!([{"op": "replace", "path": "displayName", "value": "Renamed"}, {"op": "add", "path": "members", "value": [{"value": local}]}]), "unknown_member"),
			(
				json!([{"op": "replace", "path": "displayName", "value": "Renamed"}, {"op": "add", "path": "members", "value": [{"value": local}]}, {"op": "remove", "path": format!("members[value eq \"{local}\"]")}]),
				"unknown_member",
			),
			(json!([{"op": "add", "path": "members", "value": [{"value": other.id}]}, {"op": "remove", "path": "members", "value": [{"value": other.id}]}]), "nested_group"),
			(json!([{"op": "remove", "path": "members"}, {"op": "add", "path": "members", "value": [{"value": Uuid::new_v4()}]}]), "unknown_member"),
			(json!([{"op": "add", "path": "members", "value": [{"value": "not-a-uuid"}]}]), "unknown_member"),
			(json!([{"op": "add", "path": "members", "value": [{"value": other.id}]}]), "nested_group"),
			(json!([{"op": "add", "path": "members", "value": [{"value": sam, "type": "Group"}]}]), "nested_group"),
		];
		for (operations, reason) in cases {
			let refused = context.update_group(&pool, &group.id, &patch(operations), "scim_group_updated").await.unwrap_err();
			assert_eq!(refused.reason, reason);
		}
		assert!(context.create_group(&pool, &resource("Ops", &[sam, local])).await.is_err());
		assert_eq!(member_ids(&pool, &group.id).await?, vec![sam]);
		assert_eq!(context.find_group(&pool, &group.id).await?.ok_or("group")?.name, "Engineering");
		assert!(context.list_groups(&pool, Some(&GroupFilter::DisplayName("Ops".to_owned())), 1, 100).await?.groups.is_empty());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn members_follow_the_identity_provider_and_keep_their_team_role(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let sam = scim_user(&pool, &context, "sam").await?;
		let kim = scim_user(&pool, &context, "kim").await?;
		let lee = scim_user(&pool, &context, "lee").await?;
		let group = created(&pool, &context, "Engineering", &[sam, kim]).await?;
		let team = Team::find_by_id(&pool, &group.id).await?.ok_or("team")?;
		let admin = insert_user(&pool, "admin").await?;
		assert!(team.set_member_role(&pool, &admin, &sam, TeamRole::Admin).await?);

		let operations = json!([{"op": "remove", "path": format!("members[value eq \"{kim}\"]")}, {"op": "add", "path": "members", "value": [{"value": lee}]}]);
		let updated = ok(context.update_group(&pool, &group.id, &patch(operations), "scim_group_updated").await)?;

		assert_eq!(member_ids(&pool, &group.id).await?, sorted(vec![sam, lee]));
		assert!(updated.updated_at > group.updated_at);
		assert!(Team::is_admin(&pool, &group.id, &sam).await?);
		let nobody = json!([{"op": "remove", "path": "members", "value": []}]);
		ok(context.update_group(&pool, &group.id, &patch(nobody), "scim_group_updated").await)?;
		assert_eq!(member_ids(&pool, &group.id).await?, sorted(vec![sam, lee]));
		let replaced = ok(context.update_group(&pool, &group.id, &resource("Engineering", &[sam]), "scim_group_updated").await)?;
		assert_eq!(member_ids(&pool, &replaced.id).await?, vec![sam]);
		assert!(Team::is_admin(&pool, &group.id, &sam).await?);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn deleting_the_group_unlinks_the_team_and_keeps_it(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let sam = scim_user(&pool, &context, "sam").await?;
		let group = created(&pool, &context, "Engineering", &[sam]).await?;

		ok(context.delete_group(&pool, &group.id).await)?;

		let team = Team::find_by_id(&pool, &group.id).await?.ok_or("team kept")?;
		assert_eq!(Team::manager(&pool, &team.id).await?, None);
		assert_eq!(team.members(&pool).await?.len(), 1);
		assert!(context.find_group(&pool, &group.id).await?.is_none());
		assert_eq!(context.delete_group(&pool, &group.id).await.unwrap_err().reason, "not_found");
		team.set_members(&pool, &[]).await?;
		let events: Vec<String> = sqlx::query_scalar("SELECT event FROM audit_logs WHERE target_id = $1 ORDER BY created_at").bind(group.id).fetch_all(&pool).await?;
		assert_eq!(events, vec!["scim_group_created", "scim_group_deleted"]);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn admins_cannot_change_who_belongs_to_a_managed_team_but_keep_other_settings(pool: PgPool) -> TestResult {
		let provider = provider(&pool).await?;
		let context = context(&provider);
		let sam = scim_user(&pool, &context, "sam").await?;
		let kim = scim_user(&pool, &context, "kim").await?;
		let group = created(&pool, &context, "Engineering", &[sam]).await?;
		let team = Team::find_by_id(&pool, &group.id).await?.ok_or("team")?;
		let admin_id = insert_user(&pool, "admin").await?;
		let save = |name: &str, members: Vec<TeamMemberInput>| SaveTeamRequest {
			name: name.to_owned(),
			description: Some("Owned by IT".to_owned()),
			allow_all_models: true,
			default_model_id: None,
			members,
			provider_ids: Vec::new(),
			model_ids: Vec::new(),
			provider_routing: Default::default(),
		};
		let sam_admin = || vec![TeamMemberInput { user_id: sam, role: TeamRole::Admin }];

		assert!(matches!(team.set_members(&pool, &[sam, kim]).await, Err(TeamError::Managed)));
		let added = vec![TeamMemberInput { user_id: sam, role: TeamRole::Member }, TeamMemberInput { user_id: kim, role: TeamRole::Member }];
		assert!(matches!(team.save(&pool, &admin_id, &save("Engineering", added)).await, Err(TeamError::Managed)));
		assert!(matches!(team.save(&pool, &admin_id, &save("Renamed", sam_admin())).await, Err(TeamError::Managed)));
		let saved = team.save(&pool, &admin_id, &save("Engineering", sam_admin())).await?;
		assert!(saved.allow_all_models);
		assert!(Team::is_admin(&pool, &team.id, &sam).await?);

		let kim_user = User::find_by_id(&pool, &kim).await?.ok_or("kim")?;
		let permissions = vec!["*".to_owned()];
		let actor = RoleActor { id: &admin_id, permissions: &permissions };
		let join = ReplaceAssignmentsRequest { targets: vec![AssignmentRef { kind: AssignmentKind::Team, id: Some(team.id), role: None }] };
		let user_role: Uuid = sqlx::query_scalar("SELECT role_id FROM user_roles WHERE user_id = $1").bind(kim).fetch_one(&pool).await?;
		let join = ReplaceAssignmentsRequest { targets: [join.targets, vec![AssignmentRef { kind: AssignmentKind::Role, id: Some(user_role), role: None }]].concat() };
		assert!(matches!(kim_user.replace_assignments(&pool, &actor, &join).await, Err(RoleError::TeamManaged)));
		assert_eq!(member_ids(&pool, &team.id).await?, vec![sam]);
		let sam_user = User::find_by_id(&pool, &sam).await?.ok_or("sam")?;
		let assignments = sam_user.assignments(&pool, &actor).await?;
		assert!(assignments.targets.iter().any(|target| target.id == Some(team.id) && target.inherited));
		let local_team = Team::create(&pool, &CreateTeamRequest { name: "On-call".to_owned(), description: None, allow_all_models: None, member_ids: None, provider_ids: None, model_ids: None }).await?;
		let sam_role: Uuid = sqlx::query_scalar("SELECT role_id FROM user_roles WHERE user_id = $1").bind(sam).fetch_one(&pool).await?;
		let local_join = ReplaceAssignmentsRequest {
			targets: vec![
				AssignmentRef { kind: AssignmentKind::Role, id: Some(sam_role), role: None },
				AssignmentRef { kind: AssignmentKind::Team, id: Some(local_team.id), role: None },
			],
		};
		sam_user.replace_assignments(&pool, &actor, &local_join).await?;
		assert_eq!(member_ids(&pool, &team.id).await?, vec![sam]);
		assert_eq!(member_ids(&pool, &local_team.id).await?, vec![sam]);

		let rename = UpdateTeamRequest { name: Some("Renamed".to_owned()), description: None, allow_all_models: None, default_model_id: None };
		assert!(matches!(team.update(&pool, &rename).await, Err(TeamError::Managed)));
		let describe = UpdateTeamRequest { name: Some("Engineering".to_owned()), description: Some(Some("Platform".to_owned())), allow_all_models: None, default_model_id: None };
		assert_eq!(team.update(&pool, &describe).await?.description.as_deref(), Some("Platform"));

		let create = CreateAdminUserRequest {
			email: "dana@example.com".to_owned(),
			username: "dana".to_owned(),
			password: "unused".to_owned(),
			roles: Vec::new(),
			team_ids: Some(vec![team.id]),
		};
		assert!(matches!(User::create_with_assignments(&pool, &create, "hash").await, Err(RoleError::TeamManaged)));
		assert!(User::find_by_email(&pool, "dana@example.com").await?.is_none());
		Ok(())
	}
}
