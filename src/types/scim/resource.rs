use super::{LIST_SCHEMA, ScimError, ScimUserRow, USER_SCHEMA};
use crate::utils::auth::validate_email;
use serde_json::{Map, Value, json};

const USER_URN_PREFIX: &str = "urn:ietf:params:scim:schemas:core:2.0:User:";
const MAX_VALUE_LENGTH: usize = 255;

/// What a SCIM request changes on a user. `None` leaves a field as it is; `external_id: Some(None)` clears it.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct UserChange {
	pub user_name: Option<String>,
	pub external_id: Option<Option<String>>,
	pub email: Option<String>,
	pub active: Option<bool>,
}

/// A supported `filter` query: `userName eq "…"` or `externalId eq "…"`.
#[derive(Debug, PartialEq, Eq)]
pub enum UserFilter {
	UserName(String),
	ExternalId(String),
}

#[derive(Debug, PartialEq, Eq)]
enum Attribute {
	UserName,
	ExternalId,
	Active,
	Emails,
	Email,
	OtherEmail,
	Ignored,
}

/// Reads an attribute path case-insensitively, with or without the core User schema prefix. Attributes `OxideChat` does not
/// keep (names, titles, phone numbers, extension schemas, ...) are `Ignored`, so identity providers can send their full profile.
fn attribute(path: &str) -> Attribute {
	let path = path.trim();
	let path = match path.get(..USER_URN_PREFIX.len()) {
		Some(prefix) if prefix.eq_ignore_ascii_case(USER_URN_PREFIX) => &path[USER_URN_PREFIX.len()..],
		_ => path,
	};
	let lower = path.split_whitespace().collect::<Vec<_>>().join(" ").to_ascii_lowercase();
	match lower.as_str() {
		"username" => Attribute::UserName,
		"externalid" => Attribute::ExternalId,
		"active" => Attribute::Active,
		"emails" => Attribute::Emails,
		_ => match lower.strip_prefix("emails[").and_then(|rest| rest.strip_suffix("].value")) {
			Some(filter) if filter.split(" and ").all(|predicate| matches!(predicate, "primary eq true" | "type eq \"work\"")) => Attribute::Email,
			Some(_) => Attribute::OtherEmail,
			None => Attribute::Ignored,
		},
	}
}

fn string(value: &Value, reason: &'static str) -> Result<String, ScimError> {
	value
		.as_str()
		.map(str::trim)
		.filter(|value| !value.is_empty() && value.chars().count() <= MAX_VALUE_LENGTH)
		.map(str::to_owned)
		.ok_or(ScimError::invalid_value(reason))
}

fn email(value: &Value) -> Result<String, ScimError> {
	let email = string(value, "invalid_email")?;
	if validate_email(&email) { Ok(email) } else { Err(ScimError::invalid_value("invalid_email")) }
}

/// `active` as a boolean, or as the strings `"True"` and `"False"` that Entra ID sends.
fn boolean(value: &Value) -> Result<bool, ScimError> {
	match value {
		Value::Bool(value) => Ok(*value),
		Value::String(text) if text.eq_ignore_ascii_case("true") => Ok(true),
		Value::String(text) if text.eq_ignore_ascii_case("false") => Ok(false),
		_ => Err(ScimError::invalid_value("invalid_active")),
	}
}

/// The primary email of an `emails` list, else its work email, else its first one.
fn primary_email(value: &Value) -> Result<Option<String>, ScimError> {
	let entries = value.as_array().ok_or(ScimError::invalid_value("invalid_email"))?;
	let pick = entries
		.iter()
		.find(|entry| entry.get("primary").is_some_and(|primary| boolean(primary).unwrap_or(false)))
		.or_else(|| entries.iter().find(|entry| entry.get("type").and_then(Value::as_str).is_some_and(|kind| kind.eq_ignore_ascii_case("work"))))
		.or_else(|| entries.first());
	pick.map(|entry| email(entry.get("value").unwrap_or(&Value::Null))).transpose()
}

fn field<'a>(object: &'a Map<String, Value>, name: &str) -> Option<&'a Value> {
	object.iter().find(|(key, _)| key.eq_ignore_ascii_case(name)).map(|(_, value)| value)
}

impl UserChange {
	/// Reads a whole User resource (create and replace). `userName` is required; the email is the primary of `emails`, else
	/// `userName` when it is an email address. `externalId` left out stays as it is.
	///
	/// # Errors
	/// Returns the SCIM error for a body that is not an object, a missing or invalid `userName`, email or `active`.
	pub fn from_resource(body: &Value) -> Result<Self, ScimError> {
		let object = body.as_object().ok_or(ScimError::invalid_syntax("invalid_json"))?;
		let mut change = Self::default();
		for (key, value) in object {
			change.set(key, value)?;
		}
		let user_name = change.user_name.as_deref().ok_or(ScimError::invalid_value("user_name_required"))?;
		if change.email.is_none() {
			change.email = Some(validate_email(user_name).then(|| user_name.to_owned()).ok_or(ScimError::invalid_value("email_required"))?);
		}
		Ok(change)
	}

	/// Reads a `PatchOp` request. Every operation is checked before anything is applied, so one invalid operation refuses the
	/// whole request. Operation names are read case-insensitively and an operation without `path` sets the attributes of its
	/// `value` object, as Entra ID sends them.
	///
	/// # Errors
	/// Returns the SCIM error for a missing `Operations` list, an unknown operation, a `remove` without path or of a required
	/// attribute, or an invalid value.
	pub fn from_patch(body: &Value) -> Result<Self, ScimError> {
		let operations = body.as_object().and_then(|object| field(object, "Operations")).and_then(Value::as_array).ok_or(ScimError::invalid_syntax("invalid_patch"))?;
		let mut change = Self::default();
		for operation in operations {
			let operation = operation.as_object().ok_or(ScimError::invalid_syntax("invalid_patch"))?;
			let op = field(operation, "op").and_then(Value::as_str).map(str::to_ascii_lowercase).ok_or(ScimError::invalid_syntax("invalid_patch"))?;
			let path = field(operation, "path").and_then(Value::as_str).filter(|path| !path.trim().is_empty());
			let value = field(operation, "value");
			match (op.as_str(), path, value) {
				("remove", Some(path), _) => change.remove(path)?,
				("remove", None, _) => return Err(ScimError::no_target()),
				("add" | "replace", Some(path), Some(value)) => change.set(path, value)?,
				("add" | "replace", None, Some(Value::Object(values))) => {
					for (key, value) in values {
						change.set(key, value)?;
					}
				}
				("add" | "replace", _, _) => return Err(ScimError::invalid_value("invalid_patch_value")),
				_ => return Err(ScimError::invalid_syntax("invalid_patch")),
			}
		}
		Ok(change)
	}

	fn set(&mut self, path: &str, value: &Value) -> Result<(), ScimError> {
		match attribute(path) {
			Attribute::UserName => self.user_name = Some(string(value, "invalid_user_name")?),
			Attribute::ExternalId => {
				self.external_id = Some(match value {
					Value::Null => None,
					value => Some(string(value, "invalid_external_id")?),
				});
			}
			Attribute::Active => self.active = Some(boolean(value)?),
			Attribute::Emails => {
				if let Some(email) = primary_email(value)? {
					self.email = Some(email);
				}
			}
			Attribute::Email => self.email = Some(email(value)?),
			Attribute::OtherEmail => return Err(ScimError::no_target()),
			Attribute::Ignored => {}
		}
		Ok(())
	}

	fn remove(&mut self, path: &str) -> Result<(), ScimError> {
		match attribute(path) {
			Attribute::ExternalId => self.external_id = Some(None),
			Attribute::UserName | Attribute::Active | Attribute::Emails | Attribute::Email => return Err(ScimError::mutability("required_attribute")),
			Attribute::OtherEmail => return Err(ScimError::no_target()),
			Attribute::Ignored => {}
		}
		Ok(())
	}
}

impl UserFilter {
	/// Reads `userName eq "…"` or `externalId eq "…"`; the value is a JSON string.
	///
	/// # Errors
	/// Returns `invalidFilter` for any other filter.
	pub fn parse(filter: &str) -> Result<Self, ScimError> {
		let (name, rest) = filter.trim().split_once(char::is_whitespace).ok_or(ScimError::invalid_filter())?;
		let (op, value) = rest.trim_start().split_once(char::is_whitespace).ok_or(ScimError::invalid_filter())?;
		if !op.eq_ignore_ascii_case("eq") {
			return Err(ScimError::invalid_filter());
		}
		let value: String = serde_json::from_str(value.trim()).map_err(|_| ScimError::invalid_filter())?;
		match attribute(name) {
			Attribute::UserName => Ok(Self::UserName(value)),
			Attribute::ExternalId => Ok(Self::ExternalId(value)),
			_ => Err(ScimError::invalid_filter()),
		}
	}
}

impl ScimUserRow {
	/// Where this user is found, for `meta.location` and the `Location` header of a create.
	#[must_use]
	pub fn location(&self, base_url: &str) -> String {
		format!("{base_url}/api/v1/scim/v2/Users/{}", self.id)
	}

	/// The SCIM User resource. A user SCIM has not linked yet shows their email as `userName` and their subject as `externalId`.
	#[must_use]
	pub fn to_resource(&self, base_url: &str) -> Value {
		json!({
			"schemas": [USER_SCHEMA],
			"id": self.id,
			"externalId": self.external_id,
			"userName": self.user_name.as_deref().unwrap_or(&self.email),
			"displayName": self.username,
			"active": self.disabled_at.is_none(),
			"emails": [{"value": self.email, "type": "work", "primary": true}],
			"meta": {
				"resourceType": "User",
				"created": self.created_at,
				"lastModified": self.updated_at,
				"location": self.location(base_url),
			},
		})
	}
}

/// A SCIM `ListResponse` page of resources.
#[must_use]
pub fn list_response(total: i64, start_index: i64, resources: Vec<Value>) -> Value {
	json!({
		"schemas": [LIST_SCHEMA],
		"totalResults": total,
		"startIndex": start_index,
		"itemsPerPage": resources.len(),
		"Resources": resources,
	})
}
