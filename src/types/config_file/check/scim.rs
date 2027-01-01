use super::Checker;
use crate::types::config_file::access::{ScimSection, SignInSection};
use crate::types::config_file::problem::FieldPath;
use std::collections::{BTreeMap, HashMap};

/// Nobody chooses a random token this short, and a guessed one could create users.
const MIN_TOKEN_LEN: usize = 32;
const MAX_TOKEN_LEN: usize = 512;

impl Checker<'_> {
	/// The SCIM tokens by the key of their sign-in provider.
	pub(super) fn scim_tokens(&mut self, path: &FieldPath, providers: &BTreeMap<String, SignInSection>) -> BTreeMap<String, String> {
		let mut tokens = BTreeMap::new();
		let mut owners = HashMap::new();
		for (slug, provider) in providers {
			let Some(scim) = &provider.scim else {
				continue;
			};
			let path = path.join(slug.as_str()).join("scim").join("token");
			let Some(token) = self.scim_token(&path, scim) else {
				continue;
			};
			if let Some(owner) = owners.insert(token.clone(), slug) {
				let message = format!("`sign_in.{owner}` has the same token.");
				self.error(&path, message, "Use another token for each sign-in provider, since the token tells them apart.");
			}
			tokens.insert(slug.clone(), token);
		}
		tokens
	}

	fn scim_token(&mut self, path: &FieldPath, scim: &ScimSection) -> Option<String> {
		let token = self.secret(path, Some(&scim.token))?;
		let is_allowed = (MIN_TOKEN_LEN..=MAX_TOKEN_LEN).contains(&token.len()) && token.bytes().all(|byte| byte.is_ascii_graphic());
		if !is_allowed {
			self.error(
				path,
				"The token is not allowed.",
				format!("Use {MIN_TOKEN_LEN} to {MAX_TOKEN_LEN} random characters without spaces, such as the output of `openssl rand -hex 32`."),
			);
			return None;
		}
		Some(token)
	}
}
