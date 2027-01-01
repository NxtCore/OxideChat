//! Handler error type shared by all routes.

use crate::types::chat::ChatImportError;
use crate::types::files::FileError;
use crate::types::gateway_models::GatewayModelError;
use crate::types::guard::GuardError;
use crate::types::models::PriceSheetError;
use crate::types::rag::RagError;
use crate::types::tools::McpAuthError;
use crate::types::{ImageRunError, ArenaError, BudgetChangeError, ChatShareError, GatewayAdminError, GatewayKeyError, PresetError, RequestLogScopeError, RoleError, TeamError};
use crate::utils::response::{ErrorBuilder, ErrorCode};
use crate::utils::response::{ResponseBody, ResponseBuilder};
use axum::response::{IntoResponse, Response};
use serde::Serialize;

// Internal Types

/// Error returned by handlers; renders the standard JSON error body.
#[derive(Debug, thiserror::Error)]
pub enum AppError {
	/// A client-facing error code.
	#[error("{0:?}")]
	Code(ErrorCode),
	/// A database failure, rendered as an internal error.
	#[error(transparent)]
	Database(#[from] sqlx::Error),
	/// A database failure rendered as a database error.
	#[error(transparent)]
	DatabaseCode(sqlx::Error),
	/// A gateway key management failure.
	#[error(transparent)]
	GatewayKey(#[from] GatewayKeyError),
	/// A gateway administration failure.
	#[error(transparent)]
	GatewayAdmin(#[from] GatewayAdminError),
	/// A preset could not be saved or found.
	#[error(transparent)]
	Preset(#[from] PresetError),
	/// A role could not be saved, deleted or found.
	#[error(transparent)]
	Role(#[from] RoleError),
	/// A team change was refused.
	#[error(transparent)]
	Team(#[from] TeamError),
	/// A budget change was refused.
	#[error(transparent)]
	Budget(#[from] BudgetChangeError),
	/// An arena round could not be found or picked.
	#[error(transparent)]
	Arena(#[from] ArenaError),
	/// A model price could not be saved.
	#[error(transparent)]
	Pricing(#[from] PriceSheetError),
	/// Knowledge settings or a connection could not be saved.
	#[error(transparent)]
	Rag(#[from] RagError),
	/// A file could not be stored.
	#[error(transparent)]
	File(#[from] FileError),
	/// A guard rule could not be saved, found or tested.
	#[error(transparent)]
	Guard(#[from] GuardError),
	/// A gateway model could not be saved or found.
	#[error(transparent)]
	GatewayModel(#[from] GatewayModelError),
	/// A sign-in to an MCP server could not be started, finished or used.
	#[error(transparent)]
	McpAuth(#[from] McpAuthError),
	/// An image run could not be started, found or saved.
	#[error(transparent)]
	ImageRun(#[from] ImageRunError),
	/// A chat share could not be created, updated, revoked, or viewed.
	#[error(transparent)]
	ChatShare(#[from] ChatShareError),
	/// A chat import payload was invalid or could not be persisted.
	#[error(transparent)]
	ChatImport(#[from] ChatImportError),
}

/// Returns true when the database rejected a statement because of a unique constraint.
#[must_use]
pub fn is_unique_violation(error: &sqlx::Error) -> bool {
	error.as_database_error().is_some_and(sqlx::error::DatabaseError::is_unique_violation)
}

/// Wraps a body in a 200 JSON response.
///
/// # Errors
///
/// Never fails; the `Result` lets handlers return it directly.
pub fn json_ok<T: Serialize>(body: T) -> Result<Response, AppError> {
	Ok(ResponseBuilder::new(ResponseBody::Json(body)).build())
}

impl AppError {
	/// Maps a unique violation to `code`, any other database failure to an internal error.
	#[must_use]
	pub fn unique_or(error: sqlx::Error, code: ErrorCode) -> Self {
		if is_unique_violation(&error) { Self::Code(code) } else { Self::Database(error) }
	}

	/// Maps a foreign key violation (a referenced row does not exist) to `code`, any other database failure to an internal error.
	#[must_use]
	pub fn foreign_key_or(error: sqlx::Error, code: ErrorCode) -> Self {
		let missing = error.as_database_error().is_some_and(sqlx::error::DatabaseError::is_foreign_key_violation);
		if missing { Self::Code(code) } else { Self::Database(error) }
	}

	/// Wraps a database failure so it renders `DatabaseError` and is logged.
	#[must_use]
	pub fn database(error: sqlx::Error) -> Self {
		Self::DatabaseCode(error)
	}

	/// The error code rendered to the client.
	#[must_use]
	pub fn code(&self) -> ErrorCode {
		match self {
			Self::Code(code) => *code,
			Self::Database(_) => ErrorCode::InternalError,
			Self::DatabaseCode(_) => ErrorCode::DatabaseError,
			Self::GatewayKey(error) => key_error_code(error),
			Self::GatewayAdmin(error) => admin_error_code(error),
			Self::Preset(error) => preset_error_code(error),
			Self::Role(error) => role_error_code(error),
			Self::Team(TeamError::Managed) => ErrorCode::TeamManagedByScim,
			Self::Team(TeamError::ManagedByConfigFile) => ErrorCode::ManagedByConfigFile,
			Self::Team(TeamError::Database(_)) => ErrorCode::DatabaseError,
			Self::Budget(BudgetChangeError::ManagedByConfigFile) => ErrorCode::ManagedByConfigFile,
			Self::Budget(BudgetChangeError::Database(_)) => ErrorCode::DatabaseError,
			Self::Arena(ArenaError::NotFound) => ErrorCode::NotFound,
			Self::Arena(ArenaError::Decided) => ErrorCode::ArenaRoundDecided,
			Self::Arena(ArenaError::Database(_)) => ErrorCode::InternalError,
			Self::Pricing(PriceSheetError::NotFound) => ErrorCode::NotFound,
			Self::Pricing(PriceSheetError::ManagedByConfigFile) => ErrorCode::ManagedByConfigFile,
			Self::Pricing(PriceSheetError::Database(_)) => ErrorCode::InternalError,
			Self::Pricing(_) => ErrorCode::ValidationFailed,
			Self::Rag(RagError::NotFound) => ErrorCode::NotFound,
			Self::Rag(RagError::ManagedByConfigFile) => ErrorCode::ManagedByConfigFile,
			Self::Rag(RagError::Forbidden) => ErrorCode::InsufficientPermissions,
			Self::Rag(RagError::RateLimited) => ErrorCode::TooManyRequests,
			Self::Rag(RagError::SecretRequiredForNewHost) => ErrorCode::SecretRequiredForNewHost,
			Self::Rag(RagError::Database(error)) if is_unique_violation(error) => ErrorCode::AlreadyExists,
			Self::Rag(RagError::Database(_)) => ErrorCode::InternalError,
			Self::Rag(_) => ErrorCode::ValidationFailed,
			Self::File(error) | Self::ImageRun(ImageRunError::File(error)) => file_error_code(error),
			Self::ImageRun(ImageRunError::NotFound) => ErrorCode::NotFound,
			Self::ImageRun(ImageRunError::Database(_)) => ErrorCode::InternalError,
			Self::ImageRun(_) => ErrorCode::ValidationFailed,
			Self::Guard(GuardError::ManagedByConfigFile) => ErrorCode::ManagedByConfigFile,
			Self::Guard(GuardError::NotFound) => ErrorCode::NotFound,
			Self::Guard(GuardError::Conflict) => ErrorCode::GuardRuleChanged,
			Self::Guard(GuardError::RateLimited) => ErrorCode::TooManyRequests,
			Self::Guard(GuardError::Database(_)) => ErrorCode::InternalError,
			Self::Guard(_) => ErrorCode::ValidationFailed,
			Self::GatewayModel(GatewayModelError::NotFound) => ErrorCode::NotFound,
			Self::GatewayModel(GatewayModelError::Database(_)) => ErrorCode::InternalError,
			Self::GatewayModel(GatewayModelError::ManagedByConfigFile) => ErrorCode::ManagedByConfigFile,
			Self::GatewayModel(_) => ErrorCode::ValidationFailed,
			Self::McpAuth(McpAuthError::NotFound) => ErrorCode::NotFound,
			Self::McpAuth(McpAuthError::Database(_) | McpAuthError::Encryption(_)) => ErrorCode::InternalError,
			Self::McpAuth(_) => ErrorCode::ValidationFailed,
			Self::ChatShare(ChatShareError::NotFound) => ErrorCode::NotFound,
			Self::ChatShare(ChatShareError::NotAuthenticated) => ErrorCode::NotAuthenticated,
			Self::ChatShare(ChatShareError::Database(_)) => ErrorCode::InternalError,
			Self::ChatShare(_) => ErrorCode::ValidationFailed,
			Self::ChatImport(ChatImportError::WorkspaceNotFound) => ErrorCode::NotFound,
			Self::ChatImport(ChatImportError::Database(_)) => ErrorCode::InternalError,
			Self::ChatImport(_) => ErrorCode::ValidationFailed,
		}
	}
}

impl From<ErrorCode> for AppError {
	fn from(code: ErrorCode) -> Self {
		Self::Code(code)
	}
}

impl From<RequestLogScopeError> for AppError {
	fn from(error: RequestLogScopeError) -> Self {
		match error {
			RequestLogScopeError::Forbidden => Self::Code(ErrorCode::ApiKeyTeamForbidden),
			RequestLogScopeError::AdminRequired => Self::Code(ErrorCode::ApiKeyTeamAdminRequired),
			RequestLogScopeError::Database(error) => Self::GatewayAdmin(GatewayAdminError::Database(error)),
		}
	}
}

impl IntoResponse for AppError {
	fn into_response(self) -> Response {
		let code = self.code();
		if code.status().is_server_error() {
			tracing::error!(error = %self, "request failed");
		}
		if let Self::Rag(RagError::ConnectionModelConflict(names)) = &self {
			return ErrorBuilder::new(code)
				.details(serde_json::json!({ "reason": "connection_model_conflict", "knowledge_bases": names }))
				.build();
		}
		match self.reason(code) {
			Some(reason) => ErrorBuilder::new(code).details(serde_json::json!({ "reason": reason })).build(),
			None => ErrorBuilder::new(code).build(),
		}
	}
}

impl AppError {
	/// The `details.reason` the client translates, for the errors that carry one.
	fn reason(&self, code: ErrorCode) -> Option<&'static str> {
		match self {
			Self::Pricing(error) if code == ErrorCode::ValidationFailed => Some(error.reason()),
			Self::Rag(error) if matches!(code, ErrorCode::ValidationFailed | ErrorCode::TooManyRequests) => Some(error.reason()),
			Self::GatewayModel(error) if code == ErrorCode::ValidationFailed => Some(error.reason()),
			Self::Guard(error) if error.has_reason() => Some(error.reason()),
			Self::ImageRun(ImageRunError::File(error)) if code != ErrorCode::InternalError => Some(error.reason()),
			Self::ImageRun(error) if code == ErrorCode::ValidationFailed => Some(error.reason()),
			Self::File(error) if code != ErrorCode::InternalError => Some(error.reason()),
			Self::McpAuth(error) if code == ErrorCode::ValidationFailed => Some(error.reason()),
			Self::ChatImport(error) if code == ErrorCode::ValidationFailed => Some(error.reason()),
			_ => None,
		}
	}
}

const fn file_error_code(error: &FileError) -> ErrorCode {
	match error {
		FileError::Database(_) | FileError::Storage(_) => ErrorCode::InternalError,
		FileError::Busy | FileError::QuotaExceeded | FileError::RateLimited => ErrorCode::TooManyRequests,
		_ => ErrorCode::ValidationFailed,
	}
}

fn key_error_code(error: &GatewayKeyError) -> ErrorCode {
	match error {
		GatewayKeyError::NotFound => ErrorCode::ApiKeyNotFound,
		GatewayKeyError::Revoked => ErrorCode::ApiKeyRevoked,
		GatewayKeyError::AdminDisabled => ErrorCode::ApiKeyAdminDisabled,
		GatewayKeyError::TeamForbidden => ErrorCode::ApiKeyTeamForbidden,
		GatewayKeyError::ServiceAccountForbidden => ErrorCode::ApiKeyServiceAccountForbidden,
		GatewayKeyError::InvalidName => ErrorCode::ApiKeyNameInvalid,
		GatewayKeyError::InvalidScopes => ErrorCode::ApiKeyScopesInvalid,
		GatewayKeyError::InvalidExpiry => ErrorCode::ApiKeyExpiryInvalid,
		GatewayKeyError::InvalidConcurrency => ErrorCode::ApiKeyConcurrencyInvalid,
		GatewayKeyError::InvalidOverlap => ErrorCode::ApiKeyOverlapInvalid,
		GatewayKeyError::InvalidRule => ErrorCode::ApiKeyRuleInvalid,
		GatewayKeyError::InvalidBudget => ErrorCode::ApiKeyBudgetInvalid,
		GatewayKeyError::DuplicateRule => ErrorCode::ApiKeyRuleDuplicate,
		GatewayKeyError::Database(_) => ErrorCode::InternalError,
	}
}

fn admin_error_code(error: &GatewayAdminError) -> ErrorCode {
	match error {
		GatewayAdminError::KeyNotFound => ErrorCode::ApiKeyNotFound,
		GatewayAdminError::KeyRevoked => ErrorCode::ApiKeyRevoked,
		GatewayAdminError::TeamNotFound => ErrorCode::NotFound,
		GatewayAdminError::ReasonInvalid => ErrorCode::GatewayAdminReasonInvalid,
		GatewayAdminError::InvalidRule => ErrorCode::ApiKeyRuleInvalid,
		GatewayAdminError::DuplicateRule => ErrorCode::ApiKeyRuleDuplicate,
		GatewayAdminError::InvalidConcurrency => ErrorCode::ApiKeyConcurrencyInvalid,
		GatewayAdminError::ManagedByConfigFile => ErrorCode::ManagedByConfigFile,
		GatewayAdminError::InvalidQuery => ErrorCode::ValidationFailed,
		GatewayAdminError::Database(_) => ErrorCode::DatabaseError,
	}
}

fn preset_error_code(error: &PresetError) -> ErrorCode {
	match error {
		PresetError::InvalidSlug => ErrorCode::PresetSlugInvalid,
		PresetError::SlugTaken => ErrorCode::PresetSlugTaken,
		PresetError::Invalid => ErrorCode::PresetInvalid,
		PresetError::BaseModelNotAllowed => ErrorCode::PresetBaseModelInvalid,
		PresetError::ToolsNotAllowed => ErrorCode::PresetToolsInvalid,
		PresetError::ArenaInvalid => ErrorCode::PresetArenaInvalid,
		PresetError::NotFound => ErrorCode::NotFound,
		PresetError::Forbidden => ErrorCode::InsufficientPermissions,
		PresetError::ManagedByConfigFile => ErrorCode::ManagedByConfigFile,
		PresetError::Database(_) => ErrorCode::InternalError,
	}
}

fn role_error_code(error: &RoleError) -> ErrorCode {
	match error {
		RoleError::InvalidName => ErrorCode::RoleNameInvalid,
		RoleError::NameTaken => ErrorCode::RoleNameTaken,
		RoleError::UnknownPermission => ErrorCode::RolePermissionUnknown,
		RoleError::Protected => ErrorCode::RoleProtected,
		RoleError::PermissionNotHeld => ErrorCode::RolePermissionNotHeld,
		RoleError::Outranked => ErrorCode::InsufficientPermissions,
		RoleError::OwnRoles => ErrorCode::Forbidden,
		RoleError::LockOut => ErrorCode::RoleLockOut,
		RoleError::NotFound => ErrorCode::NotFound,
		RoleError::TeamManaged => ErrorCode::TeamManagedByScim,
		RoleError::ManagedByConfigFile => ErrorCode::ManagedByConfigFile,
		RoleError::Database(_) => ErrorCode::InternalError,
	}
}
