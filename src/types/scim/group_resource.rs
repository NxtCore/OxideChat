use super::{GROUP_SCHEMA, ScimError, ScimGroupMember, ScimGroupRow};
use serde_json::{Map, Value, json};

const GROUP_URN_PREFIX: &str = "urn:ietf:params:scim:schemas:core:2.0:Group:";

/// Longest team name (`teams.name`).
pub const MAX_GROUP_NAME_CHARS: usize = 100;

/// A member a SCIM request names: its `value` and whether it says it is a group (`type` or `$ref`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MemberRef {
	pub value: String,
	pub group: bool,
}

/// One change to a group's members, applied in the order the request lists them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MemberOperation {
	Replace(Vec<MemberRef>),
	Add(Vec<MemberRef>),
	Remove(Vec<MemberRef>),
	Clear,
}

/// What a SCIM request changes on a group. `None` leaves a field as it is; `external_id: Some(None)` clears it.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct GroupChange {
	pub display_name: Option<String>,
	pub external_id: Option<Option<String>>,
	pub members: Vec<MemberOperation>,
}

/// A supported `filter` query on groups: `displayName eq "…"` or `externalId eq "…"`.
#[derive(Debug, PartialEq, Eq)]
pub enum GroupFilter {
	DisplayName(String),
	ExternalId(String),
}

#[derive(Debug, PartialEq, Eq)]
enum Attribute {
	DisplayName,
	ExternalId,
	Members,
	Member(String),
	Ignored,
}

/// Reads an attribute path case-insensitively, with or without the core Group schema prefix; `members[value eq "…"]` names one
/// member. Attributes `OxideChat` does not keep are `Ignored`.
fn attribute(path: &str) -> Attribute {
	let path = path.trim();
	let path = match path.get(..GROUP_URN_PREFIX.len()) {
		Some(prefix) if prefix.eq_ignore_ascii_case(GROUP_URN_PREFIX) => &path[GROUP_URN_PREFIX.len()..],
		_ => path,
	};
	let lower = path.to_ascii_lowercase();
	match lower.as_str() {
		"displayname" => Attribute::DisplayName,
		"externalid" => Attribute::ExternalId,
		"members" => Attribute::Members,
		_ if lower.starts_with("members[") && lower.ends_with(']') => {
			member_filter(&path["members[".len()..path.len() - 1]).map_or(Attribute::Ignored, Attribute::Member)
		}
		_ => Attribute::Ignored,
	}
}

/// The value of a `value eq "…"` member filter.
fn member_filter(filter: &str) -> Option<String> {
	let (name, rest) = filter.trim().split_once(char::is_whitespace)?;
	let (op, value) = rest.trim_start().split_once(char::is_whitespace)?;
	(name.eq_ignore_ascii_case("value") && op.eq_ignore_ascii_case("eq")).then_some(())?;
	serde_json::from_str(value.trim()).ok()
}

fn field<'a>(object: &'a Map<String, Value>, name: &str) -> Option<&'a Value> {
	object.iter().find(|(key, _)| key.eq_ignore_ascii_case(name)).map(|(_, value)| value)
}

fn display_name(value: &Value) -> Result<String, ScimError> {
	value
		.as_str()
		.map(str::trim)
		.filter(|name| !name.is_empty() && name.chars().count() <= MAX_GROUP_NAME_CHARS)
		.map(str::to_owned)
		.ok_or(ScimError::invalid_value("display_name_required"))
}

fn member(entry: &Value) -> Result<MemberRef, ScimError> {
	let object = entry.as_object().ok_or(ScimError::invalid_value("invalid_members"))?;
	let value = field(object, "value").and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty());
	let value = value.ok_or(ScimError::invalid_value("invalid_members"))?.to_owned();
	let typed_group = field(object, "type").and_then(Value::as_str).is_some_and(|kind| kind.eq_ignore_ascii_case("group"));
	let ref_group = field(object, "$ref")
		.and_then(Value::as_str)
		.is_some_and(|reference| reference.to_ascii_lowercase().contains("/groups/"));
	Ok(MemberRef {
		value,
		group: typed_group || ref_group,
	})
}

/// A `members` value: a list of member objects, or one object as some identity providers send it.
fn members(value: &Value) -> Result<Vec<MemberRef>, ScimError> {
	match value {
		Value::Array(entries) => entries.iter().map(member).collect(),
		Value::Object(_) => Ok(vec![member(value)?]),
		Value::Null => Ok(Vec::new()),
		_ => Err(ScimError::invalid_value("invalid_members")),
	}
}

impl GroupChange {
	/// Reads a whole Group resource (create and replace). `displayName` is required; `members` left out keeps the members as they
	/// are, so a replace that only renames never empties a team.
	///
	/// # Errors
	/// Returns the SCIM error for a body that is not an object, a missing or invalid `displayName`, or invalid `members`.
	pub fn from_resource(body: &Value) -> Result<Self, ScimError> {
		let object = body.as_object().ok_or(ScimError::invalid_syntax("invalid_json"))?;
		let mut change = Self::default();
		for (key, value) in object {
			change.set(key, value, false)?;
		}
		if change.display_name.is_none() {
			return Err(ScimError::invalid_value("display_name_required"));
		}
		Ok(change)
	}

	/// Reads a `PatchOp` request on a group. Every operation is checked before anything is applied, so one invalid operation
	/// refuses the whole request. Members are added, removed (by `members[value eq "…"]` or a `value` list) or replaced;
	/// removing `members` without a value removes every member.
	///
	/// # Errors
	/// Returns the SCIM error for a missing `Operations` list, an unknown operation, a `remove` without path or of `displayName`,
	/// or an invalid value.
	pub fn from_patch(body: &Value) -> Result<Self, ScimError> {
		let operations = body
			.as_object()
			.and_then(|object| field(object, "Operations"))
			.and_then(Value::as_array)
			.ok_or(ScimError::invalid_syntax("invalid_patch"))?;
		let mut change = Self::default();
		for operation in operations {
			let operation = operation.as_object().ok_or(ScimError::invalid_syntax("invalid_patch"))?;
			let op = field(operation, "op")
				.and_then(Value::as_str)
				.map(str::to_ascii_lowercase)
				.ok_or(ScimError::invalid_syntax("invalid_patch"))?;
			let path = field(operation, "path").and_then(Value::as_str).filter(|path| !path.trim().is_empty());
			let value = field(operation, "value");
			match (op.as_str(), path, value) {
				("remove", Some(path), value) => change.remove(path, value)?,
				("remove", None, _) => return Err(ScimError::no_target()),
				("add" | "replace", Some(path), Some(value)) => change.set(path, value, op == "add")?,
				("add" | "replace", None, Some(Value::Object(values))) => {
					for (key, value) in values {
						change.set(key, value, op == "add")?;
					}
				}
				("add" | "replace", _, _) => return Err(ScimError::invalid_value("invalid_patch_value")),
				_ => return Err(ScimError::invalid_syntax("invalid_patch")),
			}
		}
		Ok(change)
	}

	fn set(&mut self, path: &str, value: &Value, add: bool) -> Result<(), ScimError> {
		match attribute(path) {
			Attribute::DisplayName => self.display_name = Some(display_name(value)?),
			Attribute::ExternalId => {
				self.external_id = Some(match value {
					Value::Null => None,
					value => Some(
						value
							.as_str()
							.map(str::trim)
							.filter(|id| !id.is_empty() && id.len() <= 255)
							.map(str::to_owned)
							.ok_or(ScimError::invalid_value("invalid_external_id"))?,
					),
				});
			}
			Attribute::Members => {
				let members = members(value)?;
				self.members.push(if add { MemberOperation::Add(members) } else { MemberOperation::Replace(members) });
			}
			Attribute::Member(_) => return Err(ScimError::invalid_value("invalid_patch_value")),
			Attribute::Ignored => {}
		}
		Ok(())
	}

	fn remove(&mut self, path: &str, value: Option<&Value>) -> Result<(), ScimError> {
		match attribute(path) {
			Attribute::ExternalId => self.external_id = Some(None),
			Attribute::DisplayName => return Err(ScimError::mutability("required_attribute")),
			Attribute::Members => match value.filter(|value| !value.is_null()) {
				Some(value) => self.members.push(MemberOperation::Remove(members(value)?)),
				None => self.members.push(MemberOperation::Clear),
			},
			Attribute::Member(value) => self.members.push(MemberOperation::Remove(vec![MemberRef { value, group: false }])),
			Attribute::Ignored => {}
		}
		Ok(())
	}
}

impl GroupFilter {
	/// Reads `displayName eq "…"` or `externalId eq "…"`; the value is a JSON string.
	///
	/// # Errors
	/// Returns `invalidFilter` for any other filter.
	pub fn parse(filter: &str) -> Result<Self, ScimError> {
		let (name, rest) = filter.trim().split_once(char::is_whitespace).ok_or(ScimError::invalid_group_filter())?;
		let (op, value) = rest.trim_start().split_once(char::is_whitespace).ok_or(ScimError::invalid_group_filter())?;
		if !op.eq_ignore_ascii_case("eq") {
			return Err(ScimError::invalid_group_filter());
		}
		let value: String = serde_json::from_str(value.trim()).map_err(|_| ScimError::invalid_group_filter())?;
		match attribute(name) {
			Attribute::DisplayName => Ok(Self::DisplayName(value)),
			Attribute::ExternalId => Ok(Self::ExternalId(value)),
			_ => Err(ScimError::invalid_group_filter()),
		}
	}
}

impl ScimGroupRow {
	/// The group's URL, for `meta.location` and the `Location` header.
	#[must_use]
	pub fn location(&self, base_url: &str) -> String {
		format!("{base_url}/api/v1/scim/v2/Groups/{}", self.id)
	}

	/// The SCIM Group resource; `members` is `None` when the request excluded them.
	#[must_use]
	pub fn to_resource(&self, base_url: &str, members: Option<&[ScimGroupMember]>) -> Value {
		let mut resource = json!({
			"schemas": [GROUP_SCHEMA],
			"id": self.id,
			"externalId": self.external_id,
			"displayName": self.name,
			"meta": {
				"resourceType": "Group",
				"created": self.created_at,
				"lastModified": self.updated_at,
				"location": self.location(base_url),
			},
		});
		if let Some(members) = members {
			resource["members"] = members
				.iter()
				.filter(|member| member.team_id == self.id)
				.map(|member| {
					json!({
						"value": member.user_id,
						"display": member.username,
						"type": "User",
						"$ref": format!("{base_url}/api/v1/scim/v2/Users/{}", member.user_id),
					})
				})
				.collect();
		}
		resource
	}
}
