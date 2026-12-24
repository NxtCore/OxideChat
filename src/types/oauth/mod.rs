use serde::{Deserialize, Serialize};

mod claims;
mod provider;
mod requests;
mod sign_in;

pub use claims::*;
pub use provider::*;
pub use requests::*;
pub use sign_in::*;

#[derive(Debug, Serialize, Deserialize)]
pub struct OAuthState {
	pub csrf_token: String,
	pub pkce_verifier: String,
	pub provider_slug: String,
	/// The page to open after signing in, checked by [`OAuthInitParams::return_path`].
	pub redirect: Option<String>,
}

impl OAuthState {
	/// The page that explains why sign-in failed; it keeps the page to return to for the next try. Of the characters
	/// `return_path` accepts, only `%` and `&` have a meaning inside a query value.
	#[must_use]
	pub fn error_page(&self, code: &str) -> String {
		match &self.redirect {
			Some(path) => format!("/auth/error?code={code}&redirect={}", path.replace('%', "%25").replace('&', "%26")),
			None => format!("/auth/error?code={code}"),
		}
	}
}

#[derive(Debug, Clone)]
pub struct OAuthUserInfo {
	pub provider: String,
	pub provider_user_id: String,
	pub email: Option<String>,
	pub email_verified: Option<bool>,
	pub username: Option<String>,
	pub raw_data: serde_json::Value,
}
