use crate::config::Config;
use crate::i18n::{I18n, Language};
use crate::utils::encryption::hex_encode;
use crate::utils::response::ErrorCode;
use quick_xml::escape::escape;
use sha2::{Digest, Sha256};

pub mod tools;

pub use tools::{OfficeApp, OfficeToolsQuery, document_text};

const DEFAULT_NAME: &str = "OxideChat";

/// The add-in's ID. Microsoft 365 treats a manifest with the same ID as an update, so it only depends on the address.
fn manifest_id(address: &str) -> String {
	let mut hash = Sha256::digest(format!("office-add-in:{address}").as_bytes());
	hash[6] = (hash[6] & 0x0f) | 0x50;
	hash[8] = (hash[8] & 0x3f) | 0x80;
	let hex = hex_encode(&hash[..16]);
	format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..])
}

/// The manifest that installs the add-in of the instance at `address` in Microsoft 365.
#[must_use]
pub fn render_manifest(address: &str, name: &str, description: &str, language: Language) -> String {
	let address = address.trim_end_matches('/');
	format!(
		include_str!("office_manifest.xml"),
		id = manifest_id(address),
		address = escape(address),
		name = escape(name),
		description = escape(description),
		locale = match language {
			Language::En => "en-US",
			Language::De => "de-DE",
		},
	)
}

/// The manifest of this instance, in the installation's language because every user sees the same one.
///
/// # Errors
///
/// Returns `BaseUrlMissing` when `BASE_URL` is not set: the manifest must name the public address.
pub async fn instance_manifest() -> Result<String, ErrorCode> {
	let address = std::env::var("BASE_URL").map_err(|_| ErrorCode::BaseUrlMissing)?;
	let config = Config::get();
	let language = config.language();
	let description = language.scope(async { I18n::get().translate("office.manifest.description", &None) }).await;
	let name = config.instance_name();
	Ok(render_manifest(&address, name.as_deref().unwrap_or(DEFAULT_NAME), &description, language))
}
