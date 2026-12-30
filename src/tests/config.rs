#[cfg(test)]
mod tests {
	use crate::config::ConfigValues;
	use crate::i18n::Language;
	use crate::types::UpdateGlobalConfigRequest;

	#[test]
	fn test_config_values_default() {
		let values = ConfigValues::default();
		assert_eq!(values.language, Language::En);
	}

	#[test]
	fn update_request_reads_language_and_rejects_unknown_ones() {
		let request: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"language":"de"}"#).unwrap();
		assert_eq!(request.language, Some(Language::De));
		assert!(serde_json::from_str::<UpdateGlobalConfigRequest>(r#"{"language":"fr"}"#).is_err());
	}

	#[test]
	fn branding_update_tells_omitted_from_null() {
		let request: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"instance":{"name":"Acme Chat","icon_id":null}}"#).unwrap();
		let instance = request.instance.unwrap();
		assert_eq!(instance.name, Some(Some("Acme Chat".to_string())));
		assert_eq!(instance.icon_id, Some(None));

		let request: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"instance":{}}"#).unwrap();
		let instance = request.instance.unwrap();
		assert_eq!(instance.name, None);
		assert_eq!(instance.icon_id, None);
		assert!(serde_json::from_str::<UpdateGlobalConfigRequest>("{}").unwrap().instance.is_none());
	}

	#[test]
	fn title_generation_update_is_read_whole() {
		let request: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"title_generation":{"enabled":true,"model_id":null}}"#).unwrap();
		let title = request.title_generation.unwrap();
		assert!(title.enabled);
		assert_eq!(title.model_id, None);
		assert!(serde_json::from_str::<UpdateGlobalConfigRequest>("{}").unwrap().title_generation.is_none());
		assert!(!ConfigValues::default().title_generation.enabled);
	}

	#[test]
	fn registration_update_is_optional_and_off_by_default() {
		let request: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"registration":{"enabled":true}}"#).unwrap();
		assert!(request.registration.unwrap().enabled);
		assert!(serde_json::from_str::<UpdateGlobalConfigRequest>("{}").unwrap().registration.is_none());
		assert!(!ConfigValues::default().registration.enabled);
	}

	#[test]
	fn default_starters_update_tells_omitted_null_and_list_apart() {
		assert!(serde_json::from_str::<UpdateGlobalConfigRequest>("{}").unwrap().default_starters.is_none());
		assert_eq!(
			serde_json::from_str::<UpdateGlobalConfigRequest>(r#"{"default_starters":null}"#)
				.unwrap()
				.default_starters,
			Some(None)
		);
		assert_eq!(
			serde_json::from_str::<UpdateGlobalConfigRequest>(r#"{"default_starters":[]}"#)
				.unwrap()
				.default_starters,
			Some(Some(vec![]))
		);
		assert_eq!(
			serde_json::from_str::<UpdateGlobalConfigRequest>(r#"{"default_starters":["Hello"]}"#)
				.unwrap()
				.default_starters,
			Some(Some(vec!["Hello".to_string()]))
		);
		assert_eq!(ConfigValues::default().default_starters, Some(vec![]));
	}

	#[test]
	fn normalize_starters_trims_and_enforces_limits() {
		use crate::types::{MAX_STARTER_LEN, MAX_STARTERS, normalize_starters};

		assert_eq!(
			normalize_starters(&["  Ask a question  ".to_string(), "   ".to_string(), "Write code".to_string()]),
			Some(vec!["Ask a question".to_string(), "Write code".to_string()])
		);
		assert_eq!(normalize_starters(&[]), Some(vec![]));
		let too_many: Vec<String> = (0..MAX_STARTERS + 1).map(|i| format!("Prompt {i}")).collect();
		assert_eq!(normalize_starters(&too_many), None);
		let too_long = vec!["a".repeat(MAX_STARTER_LEN + 1)];
		assert_eq!(normalize_starters(&too_long), None);
		let exact = vec!["a".repeat(MAX_STARTER_LEN)];
		assert_eq!(normalize_starters(&exact), Some(exact));
	}

	#[sqlx::test]
	async fn default_starters_persist_clear_and_reload(pool: sqlx::PgPool) -> crate::tests::support::TestResult {
		crate::config::Config::init(&pool).await?;
		let admin = crate::tests::support::create_user(&pool).await?;
		let config = crate::config::Config::get();
		assert_eq!(config.default_starters(), Some(vec![]));

		let set_req: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"default_starters":["Prompt A","Prompt B"]}"#).unwrap();
		config.apply_update(&pool, &admin, &set_req).await?;
		assert_eq!(config.default_starters(), Some(vec!["Prompt A".to_string(), "Prompt B".to_string()]));

		let disable_req: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"default_starters":[]}"#).unwrap();
		config.apply_update(&pool, &admin, &disable_req).await?;
		assert_eq!(config.default_starters(), Some(vec![]));

		let restore_req: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"default_starters":null}"#).unwrap();
		config.apply_update(&pool, &admin, &restore_req).await?;
		assert_eq!(config.default_starters(), None);

		assert!(config.images().enabled, "the Images page is on until an admin turns it off");
		let images: UpdateGlobalConfigRequest = serde_json::from_str(r#"{"images":{"enabled":false}}"#)?;
		config.apply_update(&pool, &admin, &images).await?;
		assert!(!config.images().enabled);
		let audited: Vec<serde_json::Value> = sqlx::query_scalar("SELECT metadata FROM audit_logs WHERE event = 'config_updated' AND actor_id = $1 ORDER BY xmin::text::bigint")
			.bind(admin)
			.fetch_all(&pool)
			.await?;
		assert_eq!(audited.len(), 4);
		assert_eq!(audited[1]["before"], serde_json::json!({"default_starters": "[\"Prompt A\",\"Prompt B\"]"}), "only what changed");
		assert_eq!(audited[3]["after"], serde_json::json!({"images_enabled": "false"}));
		Ok(())
	}

	mod branding_icon {
		use crate::types::{get_icon_image, is_safe_stored_image, store_image};
		use sqlx::PgPool;
		use uuid::Uuid;

		const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

		#[sqlx::test]
		async fn only_stored_images_of_an_allowed_type_qualify(pool: PgPool) -> Result<(), crate::types::ImageError> {
			let icon = store_image(&pool, PNG, "image/png", None, Some("icon")).await?;
			assert!(is_safe_stored_image(&pool, icon.id).await?);
			assert!(get_icon_image(&pool, icon.id).await?.is_some());

			let upload = store_image(&pool, PNG, "image/png", None, Some("upload")).await?;
			assert!(!is_safe_stored_image(&pool, upload.id).await?);
			assert!(get_icon_image(&pool, upload.id).await?.is_none());

			let unsourced = store_image(&pool, PNG, "image/png", None, None).await?;
			assert!(!is_safe_stored_image(&pool, unsourced.id).await?);
			assert!(get_icon_image(&pool, unsourced.id).await?.is_none());

			let svg = store_image(&pool, b"<svg xmlns=\"http://www.w3.org/2000/svg\"><script/></svg>", "image/png", None, Some("icon")).await?;
			assert!(!is_safe_stored_image(&pool, svg.id).await?);

			assert!(!is_safe_stored_image(&pool, Uuid::new_v4()).await?);
			Ok(())
		}
	}
}
