//! Audit log: fire-and-forget events and rows written inside a caller's transaction.

use serde_json::{Map, Value};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

/// Marker that replaces a redacted value.
pub const REDACTED_MARKER: &str = "[redacted]";

const SENSITIVE_KEY_PARTS: [&str; 9] = ["secret", "password", "hash", "authorization", "credential", "prompt", "content", "bearer", "cookie"];

// ============================================================================
// Entity Types
// ============================================================================

/// Entity types that can be referenced in audit logs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntityType {
	User,
	Session,
	Translation,
}

impl EntityType {
	/// Get the entity type as a static string.
	#[must_use]
	pub const fn as_str(&self) -> &'static str {
		match self {
			Self::User => "user",
			Self::Session => "session",
			Self::Translation => "translation",
		}
	}
}

// ============================================================================
// Log Events
// ============================================================================

/// Event types that can be logged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogEvent {
	// Authentication
	UserRegistered,
	UserLogin,
	UserLoginFailed,
	UserLogout,
	OfficeSessionCreated,

	// User Management
	UserUpdated,
	UserDeleted,

	// Admin Actions
	AdminSetup,
	TranslationUpdated,
	TranslationDeleted,
	ConfigUpdated,

	// Security
	PasswordChanged,
	SessionRevoked,

	// OAuth
	OAuthLoginSuccess,
	OAuthLoginFailed,
	OAuthAccountCreated,
	OAuthAccountLinked,
	OAuthProviderCreated,
	OAuthProviderUpdated,
	OAuthProviderDeleted,
}

impl LogEvent {
	/// Get the event code as a static string.
	#[must_use]
	pub const fn as_str(&self) -> &'static str {
		match self {
			Self::UserRegistered => "user_registered",
			Self::UserLogin => "user_login",
			Self::UserLoginFailed => "user_login_failed",
			Self::UserLogout => "user_logout",
			Self::OfficeSessionCreated => "office_session_created",
			Self::UserUpdated => "user_updated",
			Self::UserDeleted => "user_deleted",
			Self::AdminSetup => "admin_setup",
			Self::TranslationUpdated => "translation_updated",
			Self::TranslationDeleted => "translation_deleted",
			Self::ConfigUpdated => "config_updated",
			Self::PasswordChanged => "password_changed",
			Self::SessionRevoked => "session_revoked",
			Self::OAuthLoginSuccess => "oauth_login_success",
			Self::OAuthLoginFailed => "oauth_login_failed",
			Self::OAuthAccountCreated => "oauth_account_created",
			Self::OAuthAccountLinked => "oauth_account_linked",
			Self::OAuthProviderCreated => "oauth_provider_created",
			Self::OAuthProviderUpdated => "oauth_provider_updated",
			Self::OAuthProviderDeleted => "oauth_provider_deleted",
		}
	}
}

// ============================================================================
// Audit Logger
// ============================================================================

/// Audit logger for tracking application events.
///
/// All logging methods are fire-and-forget - they spawn a tokio task
/// and return immediately to avoid blocking request handlers.
pub struct AuditLog;

impl AuditLog {
	/// Log an event with actor and optional target entity.
	///
	/// This is the most common logging pattern for simple events like login/logout.
	pub fn log(pool: &PgPool, event: LogEvent, actor_id: Option<Uuid>, target_type: Option<EntityType>, target_id: Option<Uuid>) {
		Self::log_internal(pool.clone(), event, actor_id, target_type, target_id, None, None, None);
	}

	/// Internal logging implementation that spawns a fire-and-forget task.
	#[allow(clippy::too_many_arguments)]
	fn log_internal(
		pool: PgPool,
		event: LogEvent,
		actor_id: Option<Uuid>,
		target_type: Option<EntityType>,
		target_id: Option<Uuid>,
		resource_type: Option<EntityType>,
		resource_id: Option<Uuid>,
		metadata: Option<Value>,
	) {
		let event_str = event.as_str();
		let target_type_str = target_type.map(|t| t.as_str().to_string());
		let resource_type_str = resource_type.map(|t| t.as_str().to_string());

		tokio::spawn(async move {
			let result = sqlx::query(
				r#"
				INSERT INTO audit_logs (event, actor_id, target_type, target_id, resource_type, resource_id, metadata)
				VALUES ($1, $2, $3, $4, $5, $6, $7)
				"#,
			)
			.bind(event_str)
			.bind(actor_id)
			.bind(target_type_str)
			.bind(target_id)
			.bind(resource_type_str)
			.bind(resource_id)
			.bind(metadata)
			.execute(&pool)
			.await;

			if let Err(e) = result {
				tracing::error!("[AUDIT] Failed to log event '{}': {}", event_str, e);
			}
		});
	}
}

pub(crate) struct AdminAudit<'a> {
	pub event: &'a str,
	pub actor_id: &'a Uuid,
	pub target_type: &'a str,
	pub target_id: &'a Uuid,
	pub reason: Option<&'a str>,
}

fn is_sensitive_key(key: &str) -> bool {
	let key = key.to_ascii_lowercase();
	SENSITIVE_KEY_PARTS.iter().any(|part| key.contains(part)) || key == "token" || key.ends_with("_token") || key == "api_key"
}

fn is_sensitive_text(text: &str) -> bool {
	(text.starts_with("oxc_") && text.matches('_').count() >= 2) || text.to_ascii_lowercase().starts_with("bearer ")
}

#[must_use]
/// Replaces secrets, credentials and request content in audit metadata with a marker.
pub fn redact_metadata(value: &Value) -> Value {
	match value {
		Value::Object(map) => Value::Object(
			map.iter()
				.map(|(key, value)| {
					let redacted = if is_sensitive_key(key) { Value::String(REDACTED_MARKER.to_owned()) } else { redact_metadata(value) };
					(key.clone(), redacted)
				})
				.collect::<Map<String, Value>>(),
		),
		Value::Array(items) => Value::Array(items.iter().map(redact_metadata).collect()),
		Value::String(text) if is_sensitive_text(text) => Value::String(REDACTED_MARKER.to_owned()),
		other => other.clone(),
	}
}

/// One audit row written inside a caller's transaction.
pub struct AuditEntry<'a> {
	pub event: &'a str,
	pub actor_id: &'a Uuid,
	pub target_type: &'a str,
	pub target_id: &'a Uuid,
	pub metadata: Value,
}

impl AuditLog {
	/// Writes an audit row in the caller's transaction, redacting its metadata first.
	///
	/// # Errors
	///
	/// Returns an error when the row cannot be stored.
	pub async fn write(tx: &mut Transaction<'_, Postgres>, entry: AuditEntry<'_>) -> Result<(), sqlx::Error> {
		sqlx::query("INSERT INTO audit_logs (event, actor_id, target_type, target_id, metadata) VALUES ($1, $2, $3, $4, $5)")
			.bind(entry.event)
			.bind(entry.actor_id)
			.bind(entry.target_type)
			.bind(entry.target_id)
			.bind(redact_metadata(&entry.metadata))
			.execute(&mut **tx)
			.await?;
		Ok(())
	}
}

impl AuditLog {
	/// Writes a `config_updated` row for an installation setting, which has no target, in the caller's transaction.
	///
	/// # Errors
	/// Returns the database error when the insert fails.
	pub async fn write_config(tx: &mut Transaction<'_, Postgres>, actor_id: &Uuid, metadata: &Value) -> Result<(), sqlx::Error> {
		sqlx::query("INSERT INTO audit_logs (event, actor_id, target_type, metadata) VALUES ($1, $2, 'config', $3)")
			.bind(LogEvent::ConfigUpdated.as_str())
			.bind(actor_id)
			.bind(redact_metadata(metadata))
			.execute(&mut **tx)
			.await?;
		Ok(())
	}

	/// Writes an audit row without a signed-in actor (for example a SCIM token, named in `metadata`) in the caller's transaction.
	///
	/// # Errors
	/// Returns the database error when the insert fails.
	pub async fn write_without_actor(tx: &mut Transaction<'_, Postgres>, event: &str, target_type: &str, target_id: &Uuid, metadata: &Value) -> Result<(), sqlx::Error> {
		sqlx::query("INSERT INTO audit_logs (event, target_type, target_id, metadata) VALUES ($1, $2, $3, $4)")
			.bind(event)
			.bind(target_type)
			.bind(target_id)
			.bind(redact_metadata(metadata))
			.execute(&mut **tx)
			.await?;
		Ok(())
	}
}

pub(crate) async fn write_admin_audit(tx: &mut Transaction<'_, Postgres>, entry: &AdminAudit<'_>, metadata: Value) -> Result<(), sqlx::Error> {
	let mut metadata = match metadata {
		Value::Object(map) => map,
		other => Map::from_iter([("details".to_owned(), other)]),
	};
	if let Some(reason) = entry.reason {
		metadata.insert("reason".to_owned(), Value::String(reason.to_owned()));
	}
	metadata.insert("admin_action".to_owned(), Value::Bool(true));
	let audit = AuditEntry {
		event: entry.event,
		actor_id: entry.actor_id,
		target_type: entry.target_type,
		target_id: entry.target_id,
		metadata: Value::Object(metadata),
	};
	AuditLog::write(tx, audit).await
}
