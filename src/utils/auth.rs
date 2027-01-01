use argon2::{
	Algorithm, Argon2, Params, Version,
	password_hash::{PasswordHasher, PasswordVerifier, phc::PasswordHash},
};
use axum::http::HeaderMap;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use chrono::{Duration, Utc};
use rand::Rng;
use sha2::Digest;
use sqlx::postgres::PgPool;
use tower_cookies::{Cookie, Cookies, cookie::SameSite};
use uuid::Uuid;

use crate::{
	types::{CurrentSession, SessionClient, User, office_token},
	utils::response::ErrorCode,
};

pub const SESSION_COOKIE_NAME: &str = "oxidechat_session";
pub const SESSION_DURATION_DAYS: i64 = 7;
pub const MIN_PASSWORD_LENGTH: usize = 8;
pub const MAX_PASSWORD_LENGTH: usize = 128;
pub const MAX_USERNAME_LENGTH: usize = 32;
pub const MIN_USERNAME_LENGTH: usize = 3;

const ARGON2_MEMORY_KIB: u32 = 65536;
const ARGON2_ITERATIONS: u32 = 3;
const ARGON2_PARALLELISM: u32 = 1;

/// `BYTES` cryptographically random bytes as a URL-safe token.
#[must_use]
pub fn random_token<const BYTES: usize>() -> String {
	let mut bytes = [0u8; BYTES];
	rand::rng().fill_bytes(&mut bytes);
	URL_SAFE_NO_PAD.encode(bytes)
}

/// Whether a redirect to `path` stays on this installation.
#[must_use]
pub fn is_site_path(path: &str) -> bool {
	path.starts_with('/') && !path.starts_with("//") && !path.contains('\\') && !path.chars().any(char::is_control)
}

/// Argon2id with explicitly pinned parameters.
fn argon2() -> Argon2<'static> {
	let params = Params::new(ARGON2_MEMORY_KIB, ARGON2_ITERATIONS, ARGON2_PARALLELISM, None).unwrap_or_default();
	Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

/// Hash a password using Argon2id.
pub fn hash_password(password: &str) -> Result<String, argon2::password_hash::Error> {
	let hash = argon2().hash_password(password.as_bytes())?;
	Ok(hash.to_string())
}

/// Hash a gateway API key secret. Secrets are long random strings, so a fast hash is as safe as Argon2 here and keeps
/// every request from spending 64 MiB and a core on it.
#[must_use]
pub fn hash_api_secret(secret: &str) -> String {
	crate::utils::encryption::hex_encode(&sha2::Sha256::digest(secret.as_bytes()))
}

/// Verify a password against a hash.
pub fn verify_password(password: &str, hash: &str) -> Result<bool, argon2::password_hash::Error> {
	let parsed_hash = PasswordHash::new(hash)?;
	Ok(argon2().verify_password(password.as_bytes(), &parsed_hash).is_ok())
}

static DUMMY_PASSWORD_HASH: std::sync::LazyLock<String> = std::sync::LazyLock::new(|| hash_password("oxide-login-no-such-account").unwrap_or_default());

const PASSWORD_HASH_ACQUIRE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

fn password_hash_concurrency() -> usize {
	let cores = std::thread::available_parallelism().map(std::num::NonZeroUsize::get).unwrap_or(2);
	cores.saturating_sub(2).clamp(1, 8)
}

static PASSWORD_HASH_SLOTS: std::sync::LazyLock<std::sync::Arc<tokio::sync::Semaphore>> =
	std::sync::LazyLock::new(|| std::sync::Arc::new(tokio::sync::Semaphore::new(password_hash_concurrency())));

/// Pre-computes `DUMMY_PASSWORD_HASH` on a blocking thread during server startup so the first
/// unknown-email login does not execute two Argon2id operations.
pub async fn warm_dummy_password_hash() {
	if let Err(error) = tokio::task::spawn_blocking(|| {
		let _ = DUMMY_PASSWORD_HASH.as_str();
	})
	.await
	{
		tracing::warn!(%error, "failed to warm dummy password hash");
	}
}

pub(crate) async fn run_password_hash_on<T: Send + 'static>(
	semaphore: &std::sync::Arc<tokio::sync::Semaphore>,
	timeout: std::time::Duration,
	work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, ErrorCode> {
	let permit = tokio::time::timeout(timeout, std::sync::Arc::clone(semaphore).acquire_owned())
		.await
		.map_err(|_| ErrorCode::ServiceUnavailable)?
		.map_err(|_| ErrorCode::ServiceUnavailable)?;
	tokio::task::spawn_blocking(move || {
		let _permit = permit;
		work()
	})
	.await
	.map_err(|error| {
		tracing::error!(%error, "password hashing task failed");
		ErrorCode::InternalError
	})
}

/// Hash a password with Argon2id on a bounded blocking thread pool.
///
/// # Errors
/// Returns `ErrorCode::ServiceUnavailable` if all hashing slots remain busy past the timeout, or
/// `ErrorCode::InternalError` if hashing fails.
pub async fn hash_password_async(password: String) -> Result<String, ErrorCode> {
	run_password_hash_on(&PASSWORD_HASH_SLOTS, PASSWORD_HASH_ACQUIRE_TIMEOUT, move || hash_password(&password))
		.await?
		.map_err(|error| {
			tracing::error!("Failed to hash password: {error}");
			ErrorCode::InternalError
		})
}

/// Verify a login password with Argon2id on a bounded blocking thread pool.
///
/// # Errors
/// Returns `ErrorCode::ServiceUnavailable` if all hashing slots remain busy past the timeout, or
/// `ErrorCode::InternalError` if the blocking task fails.
pub async fn verify_login_password_async(password: String, hash: Option<String>) -> Result<bool, ErrorCode> {
	run_password_hash_on(&PASSWORD_HASH_SLOTS, PASSWORD_HASH_ACQUIRE_TIMEOUT, move || verify_login_password(&password, hash.as_deref())).await
}

/// Verify a login password. Without a stored hash (unknown email, or an account that signs in
/// through a provider) the same work is spent on a dummy hash and the result is `false`, so the
/// response time does not tell which emails have an account.
#[must_use]
pub fn verify_login_password(password: &str, hash: Option<&str>) -> bool {
	let verified = verify_password(password, hash.unwrap_or(DUMMY_PASSWORD_HASH.as_str())).unwrap_or(false);
	verified && hash.is_some()
}

/// Determine whether cookies should be marked `Secure` based on `BASE_URL`.
///
/// Returns `true` when `BASE_URL` uses the `https` scheme, `false` when it uses
/// `http`. If `BASE_URL` is unset or cannot be parsed, returns `true`, since
/// that indicates production intent where `Secure` cookies are expected.
#[must_use]
pub fn cookie_secure_from_env() -> bool {
	match std::env::var("BASE_URL") {
		Ok(base_url) => cookie_secure_for_base_url(&base_url),
		Err(_) => true,
	}
}

/// Derive the cookie `Secure` flag from a base URL's scheme.
///
/// `http` yields `false`, any other scheme (or no scheme) yields `true`.
#[must_use]
pub fn cookie_secure_for_base_url(base_url: &str) -> bool {
	match base_url.split_once("://") {
		Some((scheme, _)) => !scheme.eq_ignore_ascii_case("http"),
		None => true,
	}
}

/// Create a session for a user and set the session cookie.
///
/// Note: Multiple concurrent sessions per user are allowed by design.
/// This enables users to be logged in on multiple devices simultaneously.
/// Expired sessions are automatically cleaned up by the background job scheduler.
/// A "logout all devices" feature can be added later if needed.
/// Returns `false` without setting a cookie when the user was disabled in the meantime.
pub async fn create_session(pool: &PgPool, cookies: &Cookies, user_id: &Uuid) -> Result<bool, sqlx::Error> {
	let session_id = Uuid::new_v4();
	let expires_at = Utc::now() + Duration::days(SESSION_DURATION_DAYS);

	if !User::insert_session(pool, session_id, user_id, expires_at).await? {
		return Ok(false);
	}

	let mut cookie = Cookie::new(SESSION_COOKIE_NAME, session_id.to_string());
	cookie.set_path("/");
	cookie.set_http_only(true);
	cookie.set_same_site(SameSite::Lax);
	cookie.set_secure(cookie_secure_from_env());
	cookie.set_max_age(tower_cookies::cookie::time::Duration::days(SESSION_DURATION_DAYS));

	cookies.add(cookie);
	Ok(true)
}

/// Validate email format using a simple regex pattern.
pub fn validate_email(email: &str) -> bool {
	// Basic email validation: contains @ and has content before and after
	let parts: Vec<&str> = email.split('@').collect();
	if parts.len() != 2 {
		return false;
	}
	let (local, domain) = (parts[0], parts[1]);

	// Check basic requirements
	!local.is_empty() && !domain.is_empty() && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.') && email.len() <= 254
}

/// Validate username format.
pub fn validate_username(username: &str) -> Result<(), ErrorCode> {
	if username.len() < MIN_USERNAME_LENGTH {
		return Err(ErrorCode::UsernameTooShort);
	}
	if username.len() > MAX_USERNAME_LENGTH {
		return Err(ErrorCode::UsernameTooLong);
	}
	// Allow alphanumeric, underscores, and hyphens
	if !username.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '-') {
		return Err(ErrorCode::UsernameInvalid);
	}
	Ok(())
}

/// Validate password strength following NIST guidelines.
///
/// Requirements:
/// - Minimum 8 characters
/// - Maximum 128 characters
/// - At least one uppercase letter
/// - At least one lowercase letter
/// - At least one digit
/// - At least one special character
pub fn validate_password(password: &str) -> Result<(), ErrorCode> {
	if password.len() < MIN_PASSWORD_LENGTH {
		return Err(ErrorCode::PasswordTooShort);
	}
	if password.len() > MAX_PASSWORD_LENGTH {
		return Err(ErrorCode::PasswordTooLong);
	}
	if !password.chars().any(char::is_uppercase) {
		return Err(ErrorCode::PasswordNoUppercase);
	}
	if !password.chars().any(char::is_lowercase) {
		return Err(ErrorCode::PasswordNoLowercase);
	}
	if !password.chars().any(|c| c.is_ascii_digit()) {
		return Err(ErrorCode::PasswordNoDigit);
	}
	if !password.chars().any(|c| !c.is_alphanumeric()) {
		return Err(ErrorCode::PasswordNoSpecial);
	}
	Ok(())
}

/// The session a request names: an Office token before the login cookie, which a desktop add-in may send as well.
async fn named_session(pool: &PgPool, headers: &HeaderMap, cookies: &Cookies) -> Option<CurrentSession> {
	if let Some(token) = office_token(headers) {
		let id = User::office_session_id(pool, token).await.ok()??;
		return Some(CurrentSession { id, client: SessionClient::Office });
	}
	let id = Uuid::parse_str(cookies.get(SESSION_COOKIE_NAME)?.value()).ok()?;
	Some(CurrentSession { id, client: SessionClient::Browser })
}

/// Finds the session of a request with its user and their preferred language.
pub async fn find_session(pool: &PgPool, headers: &HeaderMap, cookies: &Cookies) -> Option<(CurrentSession, User, Option<crate::i18n::Language>)> {
	let session = named_session(pool, headers, cookies).await?;
	let (user, language) = User::find_by_session_with_language(pool, &session).await.ok()??;
	Some((session, user, language))
}
