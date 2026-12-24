use serde::Deserialize;

/// Longest return path kept in the sign-in state cookie.
const MAX_RETURN_PATH_LEN: usize = 512;

/// Query of the request that starts a sign-in.
#[derive(Debug, Default, Deserialize)]
pub struct OAuthInitParams {
	pub redirect: Option<String>,
}

impl OAuthInitParams {
	/// The page of this installation to open after signing in; `None` for anything that could lead to another host or
	/// break the state cookie. `safeRedirect` in the frontend follows the same rule.
	#[must_use]
	pub fn return_path(self) -> Option<String> {
		self.redirect.filter(|path| {
			path.len() <= MAX_RETURN_PATH_LEN
				&& path.starts_with('/')
				&& !path.starts_with("//")
				&& path.chars().all(|c| c.is_ascii_alphanumeric() || "/-_.~%?=&".contains(c))
		})
	}
}

/// What the provider sends back: a code, or an error when the person declined.
#[derive(Debug, Deserialize)]
pub struct OAuthCallbackParams {
	pub code: Option<String>,
	pub state: String,
	pub error: Option<String>,
}
