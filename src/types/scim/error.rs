use super::ERROR_SCHEMA;
use crate::i18n::I18n;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::json;

/// A refusal in the SCIM error schema; `detail` is translated from `scim.error.<reason>`.
#[derive(Debug)]
pub struct ScimError {
	pub status: StatusCode,
	pub scim_type: Option<&'static str>,
	pub reason: &'static str,
}

impl ScimError {
	const fn new(status: StatusCode, scim_type: Option<&'static str>, reason: &'static str) -> Self {
		Self { status, scim_type, reason }
	}

	#[must_use]
	pub const fn invalid_syntax(reason: &'static str) -> Self {
		Self::new(StatusCode::BAD_REQUEST, Some("invalidSyntax"), reason)
	}

	#[must_use]
	pub const fn invalid_value(reason: &'static str) -> Self {
		Self::new(StatusCode::BAD_REQUEST, Some("invalidValue"), reason)
	}

	#[must_use]
	pub const fn invalid_filter() -> Self {
		Self::new(StatusCode::BAD_REQUEST, Some("invalidFilter"), "invalid_filter")
	}

	#[must_use]
	pub const fn no_target() -> Self {
		Self::new(StatusCode::BAD_REQUEST, Some("noTarget"), "no_target")
	}

	#[must_use]
	pub const fn mutability(reason: &'static str) -> Self {
		Self::new(StatusCode::BAD_REQUEST, Some("mutability"), reason)
	}

	#[must_use]
	pub const fn uniqueness(reason: &'static str) -> Self {
		Self::new(StatusCode::CONFLICT, Some("uniqueness"), reason)
	}

	#[must_use]
	pub const fn not_found() -> Self {
		Self::new(StatusCode::NOT_FOUND, None, "not_found")
	}

	#[must_use]
	pub const fn unauthorized() -> Self {
		Self::new(StatusCode::UNAUTHORIZED, None, "unauthorized")
	}

	#[must_use]
	pub const fn rate_limited() -> Self {
		Self::new(StatusCode::TOO_MANY_REQUESTS, None, "rate_limited")
	}

	#[must_use]
	pub const fn internal() -> Self {
		Self::new(StatusCode::INTERNAL_SERVER_ERROR, None, "internal")
	}
}

impl From<sqlx::Error> for ScimError {
	fn from(error: sqlx::Error) -> Self {
		if crate::types::is_unique_violation(&error) {
			return Self::uniqueness("user_exists");
		}
		tracing::error!(%error, "SCIM request failed");
		Self::internal()
	}
}

impl From<crate::types::RoleError> for ScimError {
	fn from(error: crate::types::RoleError) -> Self {
		match error {
			crate::types::RoleError::LockOut => Self::mutability("lock_out"),
			crate::types::RoleError::Database(error) => error.into(),
			other => {
				tracing::error!(error = ?other, "SCIM request failed");
				Self::internal()
			}
		}
	}
}

impl IntoResponse for ScimError {
	fn into_response(self) -> Response {
		let mut body = json!({
			"schemas": [ERROR_SCHEMA],
			"status": self.status.as_u16().to_string(),
			"detail": I18n::get().translate(&format!("scim.error.{}", self.reason), &None),
		});
		if let Some(scim_type) = self.scim_type {
			body["scimType"] = json!(scim_type);
		}
		scim_json(self.status, &body)
	}
}

/// A SCIM response body with the `application/scim+json` content type.
#[must_use]
pub fn scim_json(status: StatusCode, body: &serde_json::Value) -> Response {
	let mut response = (status, axum::Json(body)).into_response();
	response.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/scim+json"));
	response
}
