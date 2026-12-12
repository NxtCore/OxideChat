use super::{LIST_SCHEMA, USER_SCHEMA};
use serde_json::{Value, json};

const SERVICE_PROVIDER_CONFIG_SCHEMA: &str = "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig";
const RESOURCE_TYPE_SCHEMA: &str = "urn:ietf:params:scim:schemas:core:2.0:ResourceType";
const SCHEMA_SCHEMA: &str = "urn:ietf:params:scim:schemas:core:2.0:Schema";

/// What this SCIM server supports: PATCH and `eq` filters, no bulk, sorting, `ETags` or password changes.
#[must_use]
pub fn service_provider_config() -> Value {
	json!({
		"schemas": [SERVICE_PROVIDER_CONFIG_SCHEMA],
		"patch": {"supported": true},
		"bulk": {"supported": false, "maxOperations": 0, "maxPayloadSize": 0},
		"filter": {"supported": true, "maxResults": super::MAX_PAGE_SIZE},
		"changePassword": {"supported": false},
		"sort": {"supported": false},
		"etag": {"supported": false},
		"authenticationSchemes": [{
			"type": "oauthbearertoken",
			"name": "OAuth Bearer Token",
			"description": "A SCIM token created in OxideChat's settings",
			"primary": true,
		}],
		"meta": {"resourceType": "ServiceProviderConfig"},
	})
}

fn user_resource_type() -> Value {
	json!({
		"schemas": [RESOURCE_TYPE_SCHEMA],
		"id": "User",
		"name": "User",
		"endpoint": "/Users",
		"schema": USER_SCHEMA,
		"meta": {"resourceType": "ResourceType"},
	})
}

fn attribute(name: &str, kind: &str, required: bool, uniqueness: &str) -> Value {
	json!({
		"name": name,
		"type": kind,
		"multiValued": false,
		"required": required,
		"caseExact": false,
		"mutability": "readWrite",
		"returned": "default",
		"uniqueness": uniqueness,
	})
}

fn user_schema() -> Value {
	let mut external_id = attribute("externalId", "string", false, "server");
	external_id["caseExact"] = json!(true);
	let mut display_name = attribute("displayName", "string", false, "none");
	display_name["mutability"] = json!("readOnly");
	json!({
		"schemas": [SCHEMA_SCHEMA],
		"id": USER_SCHEMA,
		"name": "User",
		"description": "User account",
		"attributes": [
			attribute("userName", "string", true, "server"),
			external_id,
			display_name,
			attribute("active", "boolean", false, "none"),
			{
				"name": "emails",
				"type": "complex",
				"multiValued": true,
				"required": false,
				"mutability": "readWrite",
				"returned": "default",
				"subAttributes": [
					attribute("value", "string", false, "none"),
					attribute("type", "string", false, "none"),
					attribute("primary", "boolean", false, "none"),
				],
			},
		],
		"meta": {"resourceType": "Schema"},
	})
}

/// `GET /ResourceTypes` (`one`: `None`) or `GET /ResourceTypes/User`.
#[must_use]
pub fn resource_types(one: Option<&str>) -> Option<Value> {
	match one {
		None => Some(json!({"schemas": [LIST_SCHEMA], "totalResults": 1, "startIndex": 1, "itemsPerPage": 1, "Resources": [user_resource_type()]})),
		Some("User") => Some(user_resource_type()),
		Some(_) => None,
	}
}

/// `GET /Schemas` (`one`: `None`) or `GET /Schemas/{id}`.
#[must_use]
pub fn schemas(one: Option<&str>) -> Option<Value> {
	match one {
		None => Some(json!({"schemas": [LIST_SCHEMA], "totalResults": 1, "startIndex": 1, "itemsPerPage": 1, "Resources": [user_schema()]})),
		Some(USER_SCHEMA) => Some(user_schema()),
		Some(_) => None,
	}
}
