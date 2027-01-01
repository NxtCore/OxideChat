//! Internationalization (i18n) module for `OxideChat`.
//!
//! Provides a global translation service that:
//! - Loads translations from database once at startup
//! - Can be accessed globally via `I18n::get()`
//! - Supports reloading translations at runtime
//! - Template variable interpolation

use arc_swap::ArcSwap;
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};

use crate::config::Config;

/// Global i18n instance
static I18N: OnceLock<I18n> = OnceLock::new();

tokio::task_local! {
	static REQUEST_LANGUAGE: Language;
}

/// Supported languages
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[derive(Default, serde::Deserialize, serde::Serialize, schemars::JsonSchema)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum Language {
	#[default]
 En,
	De,
}

impl Language {
	/// Convert from string, defaulting to English if unknown
	#[must_use]
	pub fn from_str(s: &str) -> Self {
		match s.to_lowercase().as_str() {
			"de" | "german" | "deutsch" => Self::De,
			_ => Self::En,
		}
	}

	/// The language of the current request: the signed-in user's choice, else the installation default.
	#[must_use]
	pub fn current() -> Self {
		REQUEST_LANGUAGE.try_with(|language| *language).unwrap_or_else(|_| Config::get().language())
	}

	/// Runs `future` with `language` as the current request language.
	pub async fn scope<F: std::future::Future>(self, future: F) -> F::Output {
		REQUEST_LANGUAGE.scope(self, future).await
	}

	/// Get the language code as a string
	#[must_use]
	pub const fn as_str(&self) -> &'static str {
		match self {
			Self::En => "en",
			Self::De => "de",
		}
	}
}


/// Row from `i18n_translations` table
#[derive(sqlx::FromRow)]
struct TranslationRow {
	language: String,
	key_path: String,
	value: String,
}

struct I18nSnapshot {
	translations: Arc<Value>,
	en: Arc<Value>,
	de: Arc<Value>,
	en_etag: String,
	de_etag: String,
	version: String,
}

impl I18nSnapshot {
	fn from_value(translations: Value) -> Self {
		let en = Arc::new(translations.get("en").cloned().unwrap_or_else(|| serde_json::json!({})));
		let de = Arc::new(translations.get("de").cloned().unwrap_or_else(|| serde_json::json!({})));
		let en_bytes = serde_json::to_vec(en.as_ref()).unwrap_or_default();
		let de_bytes = serde_json::to_vec(de.as_ref()).unwrap_or_default();
		let en_hash = hex_sha256_short(&en_bytes);
		let de_hash = hex_sha256_short(&de_bytes);
		let mut all_hasher = Sha256::new();
		all_hasher.update(en_hash.as_bytes());
		all_hasher.update(b":");
		all_hasher.update(de_hash.as_bytes());
		let version = crate::utils::encryption::hex_encode(&all_hasher.finalize()[..8]);
		Self {
			translations: Arc::new(translations),
			en,
			de,
			en_etag: format!("\"{en_hash}\""),
			de_etag: format!("\"{de_hash}\""),
			version,
		}
	}
}

fn hex_sha256_short(bytes: &[u8]) -> String {
	let digest = Sha256::digest(bytes);
	crate::utils::encryption::hex_encode(&digest[..12])
}

/// Global translation service.
///
/// Initialize once at startup with `I18n::init()`, then access via `I18n::get()`.
pub struct I18n {
	snapshot: ArcSwap<I18nSnapshot>,
}

impl std::fmt::Debug for I18n {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("I18n").finish()
	}
}

impl I18n {
	/// Initialize the global i18n instance.
	///
	/// Call this once at startup after database connection is established.
	/// Later calls are ignored; the first initialization wins.
	pub async fn init(pool: &PgPool) {
		let translations = Self::load_from_db(pool).await;
		let instance = Self {
			snapshot: ArcSwap::new(Arc::new(I18nSnapshot::from_value(translations))),
		};
		let _ = I18N.set(instance);
	}

	/// Get the global i18n instance.
	///
	/// Panics if `init()` hasn't been called yet.
	#[must_use]
	pub fn get() -> &'static Self {
		I18N.get().expect("I18n not initialized. Call I18n::init() at startup.")
	}

	/// Reload translations from the database.
	///
	/// Use this when translations have been modified via admin endpoints.
	pub async fn reload(&self, pool: &PgPool) {
		let translations = Self::load_from_db(pool).await;
		self.snapshot.store(Arc::new(I18nSnapshot::from_value(translations)));
	}

	/// Get a translation by key path with optional variable interpolation.
	///
	/// # Arguments
	/// * `key` - Dot-separated key path (e.g., "common.save")
	/// * `args` - Template variables to interpolate (e.g., `{name}` -> value)
	///
	/// # Returns
	/// The translated string, or the key if not found.
	#[must_use]
	pub fn translate(&self, key: &str, args: &Option<HashMap<String, String>>) -> String {
		let lock = self.snapshot.load();
		let lang_key = Language::current().as_str();

		let mut current: &Value = match lock.translations.get(lang_key) {
			Some(v) => v,
			None => return key.to_string(),
		};

		for part in key.split('.') {
			match current.get(part) {
				Some(v) => current = v,
				None => return key.to_string(),
			}
		}

		match current.as_str() {
			Some(s) => match args {
				Some(args) => Self::interpolate(s, args),
				None => s.to_string(),
			},
			None => key.to_string(),
		}
	}

	/// Get a single locale's translation tree alongside its quoted strong `ETag`.
	#[must_use]
	pub fn locale_bundle(&self, language: Language) -> (Arc<Value>, String) {
		let snap = self.snapshot.load();
		match language {
			Language::En => (Arc::clone(&snap.en), snap.en_etag.clone()),
			Language::De => (Arc::clone(&snap.de), snap.de_etag.clone()),
		}
	}

	/// Content-hash version of the active translation catalog.
	#[must_use]
	pub fn version(&self) -> String {
		self.snapshot.load().version.clone()
	}

	/// Load translations from database.
	async fn load_from_db(pool: &PgPool) -> Value {
		let rows: Vec<TranslationRow> = sqlx::query_as("SELECT language, key_path, value FROM i18n_translations ORDER BY language, key_path")
			.fetch_all(pool)
			.await
			.unwrap_or_default();

		let mut translations = serde_json::json!({
			"en": {},
			"de": {}
		});

		for row in rows {
			if let Some(lang_obj) = translations.get_mut(&row.language) {
				Self::set_nested_value(lang_obj, &row.key_path, &row.value);
			}
		}

		translations
	}

	/// Interpolate template variables in a string.
	pub(crate) fn interpolate(template: &str, args: &HashMap<String, String>) -> String {
		if args.is_empty() {
			return template.to_string();
		}

		let mut result = template.to_string();
		for (key, value) in args {
			let pattern = format!("{{{key}}}");
			result = result.replace(&pattern, value);
		}
		result
	}

	/// Set a value in a nested JSON structure using dot-notation path.
	pub(crate) fn set_nested_value(obj: &mut Value, path: &str, value: &str) {
		let parts: Vec<&str> = path.split('.').collect();

		if parts.len() == 1 {
			if let Some(map) = obj.as_object_mut() {
				map.insert(parts[0].to_string(), Value::String(value.to_string()));
			}
			return;
		}

		let mut current = obj;
		for part in &parts[..parts.len() - 1] {
			if !current.get(*part).is_some_and(Value::is_object)
				&& let Some(map) = current.as_object_mut() {
					map.insert((*part).to_string(), serde_json::json!({}));
				}
			if let Some(next) = current.get_mut(*part) {
				current = next;
			} else {
				return;
			}
		}

		if let Some(map) = current.as_object_mut() {
			let last_part = parts[parts.len() - 1];
			map.insert(last_part.to_string(), Value::String(value.to_string()));
		}
	}
}
