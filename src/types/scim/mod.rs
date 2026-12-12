//! SCIM 2.0 provisioning (HEN-135, HEN-136): identity providers create, update and disable users, and push groups that become
//! teams, with an admin-made token.

mod discovery;
mod error;
mod group_resource;
mod groups;
mod patch;
mod repository;
mod requests;
mod resource;
mod responses;
mod rows;
mod tokens;

pub use discovery::*;
pub use error::*;
pub use group_resource::*;
pub use requests::*;
pub use resource::*;
pub use responses::*;
pub use rows::*;
pub use tokens::*;

pub const USER_SCHEMA: &str = "urn:ietf:params:scim:schemas:core:2.0:User";
pub const GROUP_SCHEMA: &str = "urn:ietf:params:scim:schemas:core:2.0:Group";
pub const LIST_SCHEMA: &str = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
pub const ERROR_SCHEMA: &str = "urn:ietf:params:scim:api:messages:2.0:Error";

/// Most resources one list request returns.
pub const MAX_PAGE_SIZE: i64 = 200;

/// Requests one token may send per minute.
pub const REQUESTS_PER_MINUTE: u64 = 600;

/// Largest SCIM request body.
pub const MAX_BODY_BYTES: usize = 256 * 1024;

/// The token a SCIM request was authenticated with, and the sign-in provider whose users it manages.
#[derive(Debug, Clone)]
pub struct ScimContext {
	pub token_id: uuid::Uuid,
	pub token_name: String,
	pub provider: String,
}
