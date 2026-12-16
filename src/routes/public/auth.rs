use crate::logging::{AuditLog, EntityType, LogEvent};
use crate::types::providers::ProviderKind;
use crate::types::{AppError, AuthResponse, ChatProviderSelectorResponse, EffectiveProviderRouting, JobState, LoginRequest, RegisterRequest, SetupRequest, User, is_unique_violation};
use crate::utils::auth::{SESSION_COOKIE_NAME, create_session, hash_password_async, validate_email, validate_password, validate_username, verify_login_password_async};
use crate::utils::response::{ErrorCode, ResponseBody, ResponseBuilder};
use axum::{
	Json,
	extract::{ConnectInfo, State},
	http::{HeaderMap, StatusCode},
	response::Response,
};
use std::net::SocketAddr;
use std::sync::Arc;
use tower_cookies::{Cookie, Cookies};
use uuid::Uuid;

fn registration_error(error: sqlx::Error) -> AppError {
	if !is_unique_violation(&error) {
		return AppError::database(error);
	}
	match error.as_database_error().and_then(|database_error| database_error.constraint()) {
		Some("users_email_key" | "users_email_lower_key") => ErrorCode::EmailTaken.into(),
		Some("users_username_key") => ErrorCode::UsernameTaken.into(),
		_ => ErrorCode::EmailOrUsernameTaken.into(),
	}
}

fn validate_credentials(email: &str, username: &str, password: &str) -> Result<(), ErrorCode> {
	if !validate_email(email) {
		return Err(ErrorCode::InvalidEmail);
	}
	validate_username(username)?;
	validate_password(password)
}

async fn hash_new_password(password: &str) -> Result<String, ErrorCode> {
	hash_password_async(password.to_owned()).await
}

async fn finish_signup(state: &JobState, cookies: &Cookies, user: &User) -> Result<(), AppError> {
	user.initialize_defaults(&mut *state.db.acquire().await?).await.map_err(AppError::database)?;
	create_session(&state.db, cookies, &user.id).await.map_err(AppError::database)?;
	Ok(())
}

async fn chat_provider_selector(state: &JobState, user_id: &Uuid) -> Result<ChatProviderSelectorResponse, AppError> {
	let enabled = EffectiveProviderRouting::for_user(&state.db, user_id).await.map_err(AppError::database)?.selector_enabled;
	Ok(ChatProviderSelectorResponse {
		enabled,
		provider_kinds: ProviderKind::UPSTREAM_ROUTING.to_vec(),
	})
}

fn created(user_response: crate::types::UserResponse, chat_provider_selector: ChatProviderSelectorResponse) -> Response {
	ResponseBuilder::new(ResponseBody::Json(AuthResponse {
		user: user_response,
		chat_provider_selector,
	}))
	.status(StatusCode::CREATED)
	.build()
}

/// POST /api/v1/auth/setup
pub async fn setup(State(state): State<Arc<JobState>>, cookies: Cookies, Json(payload): Json<SetupRequest>) -> Result<Response, AppError> {
	if User::any_exist(&state.db).await.map_err(AppError::database)? {
		return Err(ErrorCode::SetupCompleted.into());
	}

	validate_credentials(&payload.email, &payload.username, &payload.password)?;
	let password_hash = hash_new_password(&payload.password).await?;

	let user = User::create_first_admin(&state.db, &payload.email, &payload.username, &password_hash)
		.await
		.map_err(AppError::database)?
		.ok_or(ErrorCode::SetupCompleted)?;

	finish_signup(&state, &cookies, &user).await?;

	AuditLog::log(&state.db, LogEvent::AdminSetup, Some(user.id), Some(EntityType::User), Some(user.id));

	let selector = chat_provider_selector(&state, &user.id).await?;
	Ok(created(user.to_response(&state.db).await?, selector))
}

/// POST /api/v1/auth/register
pub async fn register(State(state): State<Arc<JobState>>, cookies: Cookies, Json(payload): Json<RegisterRequest>) -> Result<Response, AppError> {
	if !User::any_exist(&state.db).await.map_err(AppError::database)? {
		return Err(ErrorCode::SetupRequired.into());
	}
	if !crate::config::Config::get().registration().enabled {
		return Err(ErrorCode::RegistrationDisabled.into());
	}

	validate_credentials(&payload.email, &payload.username, &payload.password)?;
	let password_hash = hash_new_password(&payload.password).await?;

	let user = User::create(&state.db, &payload.email, &payload.username, &password_hash)
		.await
		.map_err(registration_error)?;

	user.assign_role(&state.db, "user").await.map_err(AppError::database)?;
	finish_signup(&state, &cookies, &user).await?;

	AuditLog::log(&state.db, LogEvent::UserRegistered, Some(user.id), Some(EntityType::User), Some(user.id));

	let selector = chat_provider_selector(&state, &user.id).await?;
	Ok(created(user.to_response(&state.db).await?, selector))
}

/// POST /api/v1/auth/login
pub async fn login(
	State(state): State<Arc<JobState>>,
	ConnectInfo(addr): ConnectInfo<SocketAddr>,
	headers: HeaderMap,
	cookies: Cookies,
	Json(payload): Json<LoginRequest>,
) -> Result<Response, AppError> {
	let ip = crate::middleware::forwarded_ip(&headers).and_then(|value| value.parse().ok()).unwrap_or_else(|| addr.ip());
	if !state.login_limiter.allow(ip, &payload.email).await {
		AuditLog::log(&state.db, LogEvent::UserLoginFailed, None, None, None);
		return Err(ErrorCode::RateLimited.into());
	}

	let found = User::find_by_email(&state.db, &payload.email).await.map_err(AppError::database)?;
	let password_hash = found.as_ref().and_then(|user| user.password_hash.clone());
	let verified = verify_login_password_async(payload.password.clone(), password_hash).await?;
	let Some(user) = found.filter(|_| verified) else {
		state.login_limiter.record_failure(ip, &payload.email);
		AuditLog::log(&state.db, LogEvent::UserLoginFailed, None, None, None);
		return Err(ErrorCode::InvalidCredentials.into());
	};
	if user.disabled_at.is_some() {
		AuditLog::log(&state.db, LogEvent::UserLoginFailed, Some(user.id), Some(EntityType::User), Some(user.id));
		return Err(ErrorCode::AccountDisabled.into());
	}

	if !create_session(&state.db, &cookies, &user.id).await.map_err(AppError::database)? {
		return Err(ErrorCode::AccountDisabled.into());
	}

	AuditLog::log(&state.db, LogEvent::UserLogin, Some(user.id), Some(EntityType::Session), None);

	let selector = chat_provider_selector(&state, &user.id).await?;
	Ok(ResponseBuilder::new(ResponseBody::Json(AuthResponse {
		user: user.to_response(&state.db).await?,
		chat_provider_selector: selector,
	}))
	.build())
}

/// POST /api/v1/auth/logout
pub async fn logout(State(state): State<Arc<JobState>>, cookies: Cookies) -> Result<Response, AppError> {
	let mut user_id: Option<Uuid> = None;
	let mut session_id_to_log: Option<Uuid> = None;

	if let Some(session_cookie) = cookies.get(SESSION_COOKIE_NAME)
		&& let Ok(session_id) = Uuid::parse_str(session_cookie.value())
	{
		session_id_to_log = Some(session_id);
		user_id = User::session_owner(&state.db, &session_id).await.map_err(AppError::database)?;
		User::delete_session(&state.db, &session_id).await.map_err(AppError::database)?;
	}

	cookies.remove(Cookie::build(SESSION_COOKIE_NAME).path("/").into());

	AuditLog::log(&state.db, LogEvent::UserLogout, user_id, Some(EntityType::Session), session_id_to_log);

	Ok(ResponseBuilder::new(ResponseBody::Json(serde_json::json!({
		"message": crate::i18n::I18n::get().translate("auth.messages.logout_success", &None)
	})))
	.build())
}
