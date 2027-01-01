#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, create_user};
	use crate::types::user::office::{CHAT_ROUTES, READ_ROUTES};
	use crate::types::{SessionClient, User};
	use axum::Router;
	use axum::body::{Body, to_bytes};
	use axum::http::{Method, Request, StatusCode, header};
	use chrono::{Duration, Utc};
	use serde_json::Value;
	use sqlx::PgPool;
	use tower::ServiceExt;
	use uuid::Uuid;

	async fn router(pool: &PgPool) -> TestResult<Router> {
		crate::config::Config::init(pool).await?;
		crate::i18n::I18n::init(pool).await;
		Ok(crate::routes::build_router(crate::tests::gateway::support::job_state(pool.clone())))
	}

	async fn admin(pool: &PgPool) -> TestResult<User> {
		let id = create_user(pool).await?;
		sqlx::query("INSERT INTO user_roles (user_id, role_id) SELECT $1, id FROM roles WHERE name = 'admin'")
			.bind(id)
			.execute(pool)
			.await?;
		Ok(User::find_by_id(pool, &id).await?.ok_or("user")?)
	}

	async fn cookie(pool: &PgPool, user: &User) -> TestResult<String> {
		let session = Uuid::new_v4();
		User::insert_session(pool, session, &user.id, Utc::now() + Duration::days(1)).await?;
		Ok(format!("{}={session}", crate::utils::auth::SESSION_COOKIE_NAME))
	}

	async fn token(pool: &PgPool, user: &User) -> TestResult<String> {
		Ok(format!("Bearer {}", user.create_office_session(pool).await?.ok_or("disabled")?.token))
	}

	async fn call(router: &Router, method: Method, path: &str, headers: &[(header::HeaderName, &str)]) -> TestResult<(StatusCode, Value, bool)> {
		let mut request = Request::builder().method(method).uri(path).header(header::CONTENT_TYPE, "application/json");
		for (name, value) in headers {
			request = request.header(name, *value);
		}
		let response = router.clone().oneshot(request.body(Body::from("{}"))?).await?;
		let status = response.status();
		let sets_cookie = response.headers().contains_key(header::SET_COOKIE);
		let body = to_bytes(response.into_body(), 1 << 20).await?;
		Ok((status, serde_json::from_slice(&body).unwrap_or_default(), sets_cookie))
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_signed_in_browser_gets_a_token_that_signs_the_same_user_in(pool: PgPool) -> TestResult {
		let router = router(&pool).await?;
		let user = admin(&pool).await?;
		let cookie = cookie(&pool, &user).await?;

		let (status, created, _) = call(&router, Method::POST, "/api/v1/office/sessions", &[(header::COOKIE, &cookie)]).await?;
		assert_eq!(status, StatusCode::CREATED);
		let token = created["token"].as_str().ok_or("token")?;
		let stored: String = sqlx::query_scalar("SELECT token_hash FROM sessions WHERE client = 'office'").fetch_one(&pool).await?;
		assert_ne!(stored, token);

		let (status, me, _) = call(&router, Method::GET, "/api/v1/users/@me", &[(header::AUTHORIZATION, &format!("Bearer {token}"))]).await?;
		assert_eq!(status, StatusCode::OK);
		assert_eq!(me["id"], user.id.to_string());

		let (status, ..) = call(&router, Method::POST, "/api/v1/office/sessions", &[]).await?;
		assert_eq!(status, StatusCode::UNAUTHORIZED);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_admins_token_works_for_the_chat_only(pool: PgPool) -> TestResult {
		let router = router(&pool).await?;
		let user = admin(&pool).await?;
		let token = token(&pool, &user).await?;
		let sent = [(header::AUTHORIZATION, token.as_str())];

		for path in ["/api/v1/base", "/api/v1/chats", "/api/v1/models", "/api/v1/tools"] {
			assert_eq!(call(&router, Method::GET, path, &sent).await?.0, StatusCode::OK, "{path}");
		}
		for (method, path) in [
			(Method::GET, "/api/v1/admin/users"),
			(Method::GET, "/api/v1/admin/providers"),
			(Method::GET, "/api/v1/developer/keys"),
			(Method::POST, "/api/v1/developer/keys"),
			(Method::POST, "/api/v1/office/sessions"),
			(Method::GET, "/api/v1/users/@me/sessions"),
			(Method::POST, "/api/v1/mcp-servers"),
			(Method::POST, "/api/v1/workspaces"),
			(Method::POST, "/api/v1/chats/import"),
			(Method::POST, "/api/v1/chats/00000000-0000-0000-0000-000000000000/share"),
		] {
			let (status, body, _) = call(&router, method, path, &sent).await?;
			assert_eq!(status, StatusCode::FORBIDDEN, "{path}");
			assert_eq!(body["errors"][0]["code"], "insufficient_permissions", "{path}: {body}");
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn every_route_of_the_add_in_exists(pool: PgPool) -> TestResult {
		let router = router(&pool).await?;
		let user = admin(&pool).await?;
		let token = token(&pool, &user).await?;
		let cookie = cookie(&pool, &user).await?;
		for route in READ_ROUTES.iter().chain(&CHAT_ROUTES) {
			let path: Vec<String> = route
				.split('/')
				.map(|part| match part {
					"{locale}" => "en".to_owned(),
					part if part.starts_with('{') => Uuid::new_v4().to_string(),
					part => part.to_owned(),
				})
				.collect();
			let path = path.join("/");
			let (in_office, ..) = call(&router, Method::GET, &path, &[(header::AUTHORIZATION, &token)]).await?;
			let (in_browser, ..) = call(&router, Method::GET, &path, &[(header::COOKIE, &cookie)]).await?;
			assert_eq!(in_office, in_browser, "{route} is not a route of the router any more");
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn a_token_counts_before_the_cookie_and_never_falls_back_to_it(pool: PgPool) -> TestResult {
		let router = router(&pool).await?;
		let user = admin(&pool).await?;
		let cookie = cookie(&pool, &user).await?;
		let token = token(&pool, &user).await?;

		let both = [(header::COOKIE, cookie.as_str()), (header::AUTHORIZATION, token.as_str())];
		assert_eq!(call(&router, Method::GET, "/api/v1/admin/users", &both).await?.0, StatusCode::FORBIDDEN);

		let unknown = [(header::COOKIE, cookie.as_str()), (header::AUTHORIZATION, "Bearer oxo_unknown")];
		assert_eq!(call(&router, Method::GET, "/api/v1/users/@me", &unknown).await?.0, StatusCode::UNAUTHORIZED);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn signing_out_of_the_add_in_keeps_the_browser_signed_in(pool: PgPool) -> TestResult {
		let router = router(&pool).await?;
		let user = admin(&pool).await?;
		let cookie = cookie(&pool, &user).await?;
		let token = token(&pool, &user).await?;
		let both = [(header::COOKIE, cookie.as_str()), (header::AUTHORIZATION, token.as_str())];

		for expected in [StatusCode::OK, StatusCode::UNAUTHORIZED] {
			let (status, _, sets_cookie) = call(&router, Method::POST, "/api/v1/auth/logout", &both).await?;
			assert_eq!((status, sets_cookie), (expected, false));
		}
		assert_eq!(call(&router, Method::GET, "/api/v1/users/@me", &[(header::COOKIE, &cookie)]).await?.0, StatusCode::OK);

		let (status, _, sets_cookie) = call(&router, Method::POST, "/api/v1/auth/logout", &[(header::COOKIE, &cookie)]).await?;
		assert_eq!((status, sets_cookie), (StatusCode::OK, true));
		assert_eq!(
			call(&router, Method::GET, "/api/v1/users/@me", &[(header::COOKIE, &cookie)]).await?.0,
			StatusCode::UNAUTHORIZED
		);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn the_id_of_an_office_session_is_no_login_cookie(pool: PgPool) -> TestResult {
		let router = router(&pool).await?;
		let user = admin(&pool).await?;
		token(&pool, &user).await?;
		let id: Uuid = sqlx::query_scalar("SELECT id FROM sessions WHERE client = 'office'").fetch_one(&pool).await?;

		let cookie = format!("{}={id}", crate::utils::auth::SESSION_COOKIE_NAME);
		assert_eq!(
			call(&router, Method::GET, "/api/v1/users/@me", &[(header::COOKIE, &cookie)]).await?.0,
			StatusCode::UNAUTHORIZED
		);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn an_office_session_is_listed_and_can_be_revoked(pool: PgPool) -> TestResult {
		let router = router(&pool).await?;
		let user = admin(&pool).await?;
		let token = token(&pool, &user).await?;

		let sessions = User::list_sessions(&pool, &user.id, None).await?;
		assert_eq!(sessions.iter().map(|session| session.client).collect::<Vec<_>>(), [SessionClient::Office]);

		assert!(User::revoke_session(&pool, &user.id, &sessions[0].id).await?);
		assert_eq!(
			call(&router, Method::GET, "/api/v1/users/@me", &[(header::AUTHORIZATION, &token)]).await?.0,
			StatusCode::UNAUTHORIZED
		);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn expired_tokens_and_disabled_users_are_refused(pool: PgPool) -> TestResult {
		let router = router(&pool).await?;
		let user = admin(&pool).await?;
		let token = token(&pool, &user).await?;
		sqlx::query("UPDATE sessions SET expires_at = NOW() - INTERVAL '1 minute'").execute(&pool).await?;
		assert_eq!(
			call(&router, Method::GET, "/api/v1/users/@me", &[(header::AUTHORIZATION, &token)]).await?.0,
			StatusCode::UNAUTHORIZED
		);

		sqlx::query("UPDATE sessions SET expires_at = NOW() + INTERVAL '1 day'").execute(&pool).await?;
		sqlx::query("UPDATE users SET disabled_at = NOW() WHERE id = $1").bind(user.id).execute(&pool).await?;
		assert_eq!(
			call(&router, Method::GET, "/api/v1/users/@me", &[(header::AUTHORIZATION, &token)]).await?.0,
			StatusCode::UNAUTHORIZED
		);
		assert!(user.create_office_session(&pool).await?.is_none());
		Ok(())
	}
}
