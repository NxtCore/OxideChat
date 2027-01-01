#[cfg(test)]
mod tests {

	mod units {
		use crate::i18n::{I18n, Language};
		use std::collections::HashMap;

		#[test]
		fn test_language_from_str() {
			assert_eq!(Language::from_str("en"), Language::En);
			assert_eq!(Language::from_str("de"), Language::De);
			assert_eq!(Language::from_str("unknown"), Language::En);
		}

		#[test]
		fn test_interpolation() {
			let mut args = HashMap::new();
			args.insert("name".to_string(), "World".to_string());

			let result = I18n::interpolate("Hello, {name}!", &args);
			assert_eq!(result, "Hello, World!");
		}

		#[test]
		fn test_set_nested_value() {
			let mut obj = serde_json::json!({});
			I18n::set_nested_value(&mut obj, "common.save", "Save");
			assert_eq!(obj["common"]["save"], "Save");
		}

		#[sqlx::test(migrations = "./migrations")]
		async fn locale_bundles_have_distinct_strong_etags_and_update_on_reload(pool: sqlx::PgPool) {
			I18n::init(&pool).await;
			let i18n = I18n::get();
			let (en, en_etag) = i18n.locale_bundle(Language::En);
			let (de, de_etag) = i18n.locale_bundle(Language::De);
			assert!(en.is_object());
			assert!(de.is_object());
			assert!(en_etag.starts_with('"') && en_etag.ends_with('"'));
			assert!(de_etag.starts_with('"') && de_etag.ends_with('"'));
			assert_ne!(en_etag, de_etag);
			let v1 = i18n.version();
			assert!(!v1.is_empty());

			sqlx::query("INSERT INTO i18n_translations (language, key_path, value, is_override) VALUES ('en', 'perf.test_key', 'Updated', true) ON CONFLICT (language, key_path) DO UPDATE SET value = EXCLUDED.value, is_override = true")
				.execute(&pool)
				.await
				.unwrap();
			i18n.reload(&pool).await;
			let (en_after, en_etag_after) = i18n.locale_bundle(Language::En);
			assert_eq!(en_after["perf"]["test_key"], "Updated");
			assert_ne!(en_etag, en_etag_after);
			assert_ne!(v1, i18n.version());
		}
	}

	mod types {
		use crate::types::{Translation, UpsertTranslationRequest};

		#[test]
		fn upsert_request_deserializes_with_defaults() {
			let json = r#"{"language": "en", "key_path": "test.key", "value": "Hello"}"#;
			let req: UpsertTranslationRequest = serde_json::from_str(json).unwrap();
			assert_eq!(req.language, "en");
			assert_eq!(req.key_path, "test.key");
			assert_eq!(req.value, "Hello");
			assert!(!req.is_override); // default
		}

		#[test]
		fn upsert_request_deserializes_with_override() {
			let json = r#"{"language": "de", "key_path": "test.key", "value": "Hallo", "is_override": true}"#;
			let req: UpsertTranslationRequest = serde_json::from_str(json).unwrap();

			assert!(req.is_override);
		}

		#[test]
		fn translation_serializes_correctly() {
			let translation = Translation {
				id: sqlx::types::Uuid::nil(),
				language: String::from("en"),
				key_path: String::from("test.key"),
				value: String::from("Hello"),
				is_override: false,
				managed_by_config_file: false,
				created_at: chrono::Utc::now(),
				updated_at: chrono::Utc::now(),
			};

			let json = serde_json::to_string(&translation).unwrap();
			assert!(json.contains("\"language\":\"en\""));
			assert!(json.contains("\"is_override\":false"));
		}
	}

	mod user_language {
		use crate::i18n::Language;
		use crate::tests::support::{TestResult, create_user};
		use crate::types::{UpdatePreferencesRequest, UserPreferences};
		use sqlx::PgPool;

		fn request(json: &str) -> serde_json::Result<UpdatePreferencesRequest> {
			serde_json::from_str(json)
		}

		#[tokio::test]
		async fn scope_sets_the_request_language() {
			assert_eq!(Language::De.scope(async { Language::current() }).await, Language::De);
		}

		#[sqlx::test]
		async fn language_is_stored_kept_and_cleared(pool: PgPool) -> TestResult {
			let user_id = create_user(&pool).await?;
			sqlx::query("INSERT INTO user_preferences (user_id) VALUES ($1)").bind(user_id).execute(&pool).await?;
			assert_eq!(UserPreferences::language_for(&pool, &user_id).await?, None);

			UserPreferences::upsert(&pool, &user_id, &request(r#"{"language": "de"}"#)?).await?;
			assert_eq!(UserPreferences::language_for(&pool, &user_id).await?, Some(Language::De));

			UserPreferences::upsert(&pool, &user_id, &request(r#"{"use_remend": false}"#)?).await?;
			assert_eq!(UserPreferences::language_for(&pool, &user_id).await?, Some(Language::De));

			UserPreferences::upsert(&pool, &user_id, &request(r#"{"language": null}"#)?).await?;
			assert_eq!(UserPreferences::language_for(&pool, &user_id).await?, None);
			Ok(())
		}

		#[test]
		fn unknown_language_is_rejected() {
			assert!(request(r#"{"language": "fr"}"#).is_err());
		}
	}
}
