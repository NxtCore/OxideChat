#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, config_variable, insert_user, start_with_file as start};
	use crate::types::config_file::load;
	use crate::types::{AppError, CreateScimTokenRequest, ScimToken, ScimTokenResponse, Translation};
	use crate::utils::response::ErrorCode;
	use sqlx::PgPool;

	const FIRST: &str = "first-0123456789-0123456789-0123456789";
	const SECOND: &str = "second-0123456789-0123456789-0123456789";

	fn refused<T>(result: Result<T, AppError>) -> bool {
		matches!(result, Err(AppError::Code(ErrorCode::ManagedByConfigFile)))
	}

	async fn audit_rows(pool: &PgPool) -> Result<i64, sqlx::Error> {
		sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'config_updated'").fetch_one(pool).await
	}

	mod translations {
		use super::*;

		const KEY: &str = "settings.tabs.budgets";

		async fn text(pool: &PgPool, language: &str) -> TestResult<Translation> {
			let texts = Translation::list_all(pool).await?;
			Ok(texts.into_iter().find(|text| text.language == language && text.key_path == KEY).ok_or("no such text")?)
		}

		#[sqlx::test]
		async fn the_file_replaces_texts_and_locks_them(pool: PgPool) -> TestResult {
			let german = text(&pool, "de").await?;
			let file = format!("translations:\n  en: {{ {KEY}: Spending, no.such.text: x }}\n");
			start(&pool, &file).await?;
			let changed = text(&pool, "en").await?;
			assert_eq!((changed.value.as_str(), changed.is_override, changed.managed_by_config_file), ("Spending", true, true));
			assert_eq!(text(&pool, "de").await?.value, german.value);
			let unknown: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM i18n_translations WHERE key_path = 'no.such.text'").fetch_one(&pool).await?;
			assert_eq!(unknown, 0);

			assert!(refused(Translation::upsert(&pool, "en", KEY, "Mine", true).await));
			assert!(refused(Translation::delete(&pool, &changed.id).await));
			assert_eq!(text(&pool, "en").await?.value, "Spending");
			Translation::upsert(&pool, "de", KEY, "Ausgaben", true).await?;
			assert_eq!(text(&pool, "de").await?.value, "Ausgaben");

			assert_eq!(audit_rows(&pool).await?, 1);
			start(&pool, &file).await?;
			assert_eq!(text(&pool, "en").await?.updated_at, changed.updated_at);
			assert_eq!(audit_rows(&pool).await?, 1);
			Ok(())
		}

		#[sqlx::test]
		async fn a_text_that_leaves_the_file_stays_and_can_be_changed(pool: PgPool) -> TestResult {
			start(&pool, &format!("translations: {{ en: {{ {KEY}: Spending }} }}\n")).await?;
			start(&pool, "").await?;
			let left = text(&pool, "en").await?;
			assert_eq!((left.value.as_str(), left.is_override, left.managed_by_config_file), ("Spending", true, false));
			Translation::upsert(&pool, "en", KEY, "Budgets", false).await?;
			assert_eq!(text(&pool, "en").await?.value, "Budgets");
			Ok(())
		}
	}

	mod scim {
		use super::*;

		fn file(tokens: &[(&str, &str)]) -> String {
			let providers = tokens.iter().map(|(slug, scim)| {
				let endpoints = "{ authorization_url: 'https://id.example/a', token_url: 'https://id.example/t', userinfo_url: 'https://id.example/u' }";
				format!("  {slug}: {{ endpoints: {endpoints}, client_id: app, client_secret: {{ env: KEY }}{scim} }}\n")
			});
			format!("sign_in:\n{}", providers.collect::<String>())
		}

		fn scim(token: &str) -> String {
			format!(", scim: {{ token: '{token}' }}")
		}

		async fn active(pool: &PgPool) -> TestResult<Vec<ScimTokenResponse>> {
			let tokens = ScimToken::list(pool).await?.tokens;
			Ok(tokens.into_iter().filter(|token| token.revoked_at.is_none()).collect())
		}

		async fn provider_of(pool: &PgPool, token: &str) -> TestResult<Option<String>> {
			Ok(ScimToken::authenticate(pool, token).await?.map(|context| context.provider))
		}

		#[sqlx::test]
		async fn a_token_of_the_file_authenticates_and_cannot_be_revoked(pool: PgPool) -> TestResult {
			let admin = insert_user(&pool, "admin").await?;
			let config = file(&[("company", &scim(FIRST))]);
			start(&pool, &config).await?;
			assert_eq!(provider_of(&pool, FIRST).await?.as_deref(), Some("company"));
			assert_eq!(provider_of(&pool, SECOND).await?, None);
			let tokens = active(&pool).await?;
			assert_eq!(tokens.len(), 1);
			assert_eq!((tokens[0].name.as_str(), tokens[0].last_four.as_str(), tokens[0].managed_by_config_file), ("company", "6789", true));
			assert!(refused(ScimToken::revoke(&pool, &admin, &tokens[0].id).await));
			assert_eq!(provider_of(&pool, FIRST).await?.as_deref(), Some("company"));

			assert_eq!(audit_rows(&pool).await?, 1);
			start(&pool, &config).await?;
			assert_eq!(active(&pool).await?[0].id, tokens[0].id);
			assert_eq!(audit_rows(&pool).await?, 1);
			let secrets: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE metadata::text LIKE '%0123456789%'").fetch_one(&pool).await?;
			assert_eq!(secrets, 0);
			Ok(())
		}

		#[sqlx::test]
		async fn a_replaced_or_removed_token_stops_working(pool: PgPool) -> TestResult {
			start(&pool, &file(&[("company", &scim(FIRST))])).await?;
			start(&pool, &file(&[("company", &scim(SECOND))])).await?;
			assert_eq!(provider_of(&pool, FIRST).await?, None);
			assert_eq!(provider_of(&pool, SECOND).await?.as_deref(), Some("company"));

			start(&pool, &file(&[("company", "")])).await?;
			assert_eq!(provider_of(&pool, SECOND).await?, None);
			start(&pool, &file(&[("company", &scim(SECOND))])).await?;
			assert_eq!(provider_of(&pool, SECOND).await?.as_deref(), Some("company"));
			start(&pool, "").await?;
			assert_eq!(provider_of(&pool, SECOND).await?, None);
			Ok(())
		}

		#[sqlx::test]
		async fn providers_can_swap_their_tokens(pool: PgPool) -> TestResult {
			start(&pool, &file(&[("one", &scim(FIRST)), ("two", &scim(SECOND))])).await?;
			start(&pool, &file(&[("one", &scim(SECOND)), ("two", &scim(FIRST))])).await?;
			assert_eq!(provider_of(&pool, FIRST).await?.as_deref(), Some("two"));
			assert_eq!(provider_of(&pool, SECOND).await?.as_deref(), Some("one"));
			assert_eq!(active(&pool).await?.len(), 2);
			Ok(())
		}

		#[sqlx::test]
		async fn a_token_of_the_settings_pages_can_move_to_the_file(pool: PgPool) -> TestResult {
			let admin = insert_user(&pool, "admin").await?;
			start(&pool, &file(&[("company", "")])).await?;
			let provider_id = ScimToken::list(&pool).await?.providers[0].id;
			let request = CreateScimTokenRequest {
				name: "Entra".to_owned(),
				provider_id,
			};
			let made = ScimToken::create(&pool, &admin, &request).await?.ok_or("token")?;
			let other = ScimToken::create(&pool, &admin, &request).await?.ok_or("token")?;
			start(&pool, &file(&[("company", &scim(&made.secret))])).await?;
			let tokens = active(&pool).await?;
			assert_eq!(tokens.len(), 2);
			assert!(tokens.iter().all(|token| token.managed_by_config_file == (token.id == made.token.id)));
			assert_eq!(provider_of(&pool, &made.secret).await?.as_deref(), Some("company"));
			assert!(ScimToken::revoke(&pool, &admin, &other.token.id).await?);
			Ok(())
		}

		#[sqlx::test]
		async fn without_a_file_the_token_keeps_working_and_can_be_revoked(pool: PgPool) -> TestResult {
			let admin = insert_user(&pool, "admin").await?;
			start(&pool, &file(&[("company", &scim(FIRST))])).await?;
			load(&pool, None, &config_variable).await?;
			assert_eq!(provider_of(&pool, FIRST).await?.as_deref(), Some("company"));
			let id = active(&pool).await?[0].id;
			assert!(ScimToken::revoke(&pool, &admin, &id).await?);
			assert_eq!(provider_of(&pool, FIRST).await?, None);
			Ok(())
		}
	}
}
