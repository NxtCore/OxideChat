#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, insert_user, paged};
	use crate::types::consts::{ADMIN_GUARD_VIEW, ADMIN_NOTICES_EDIT, ADMIN_PRESETS_VIEW, ADMIN_PROVIDERS_VIEW, ADMIN_USERS_VIEW};
	use crate::types::{AssignmentContext, AssignmentKind, AssignmentOptionsQuery};
	use sqlx::PgPool;
	use uuid::Uuid;

	fn query(context: AssignmentContext) -> AssignmentOptionsQuery {
		AssignmentOptionsQuery {
			context,
			kind: None,
			provider_id: None,
			q: None,
			include_provider_filters: true,
		}
	}

	async fn provider_with_chat(pool: &PgPool) -> TestResult<Uuid> {
		let provider = sqlx::query_scalar("INSERT INTO providers(kind,name,base_url) VALUES ('OPENAI','Demo','https://api.openai.com') RETURNING id")
			.fetch_one(pool)
			.await?;
		sqlx::query(
			r#"INSERT INTO models(provider_id,model_id,display_name,capabilities,input_modalities,output_modalities,is_enabled)
			VALUES ($1,'chat','Chat','[]','["text"]','["text"]',true)"#,
		)
		.bind(provider)
		.execute(pool)
		.await?;
		Ok(provider)
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn options_page_through_a_large_catalog_and_search_before_paging(pool: PgPool) -> TestResult {
		let demo = provider_with_chat(&pool).await?;
		let provider: Uuid = sqlx::query_scalar("INSERT INTO providers(kind,name,base_url) VALUES ('OPENAI_COMPAT','OpenCode','https://example.org') RETURNING id")
			.fetch_one(&pool)
			.await?;
		sqlx::query(
			r#"INSERT INTO models(provider_id,model_id,display_name,capabilities,input_modalities,output_modalities,is_enabled)
			SELECT $1, 'vendor/alias-' || n, 'Chat ' || lpad(n::text, 3, '0'), '[]', '["text"]', '["text"]', true
			FROM generate_series(1,634) AS n"#,
		)
		.bind(provider)
		.execute(&pool)
		.await?;

		let mut search = query(AssignmentContext::Notices);
		let permissions = [ADMIN_PROVIDERS_VIEW.to_owned()];
		search.kind = Some(AssignmentKind::Model);
		assert_eq!(search.options(&pool, &permissions, &paged(1, 50)).await?.total, 635);
		search.include_provider_filters = false;
		search.kind = Some(AssignmentKind::Provider);
		search.q = Some("opencode".into());
		let targets = search.options(&pool, &permissions, &paged(1, 50)).await?;
		assert!(targets.providers.is_none());
		assert_eq!(targets.total, 1);
		assert_eq!(targets.page.items[0].id, Some(provider));

		search.kind = Some(AssignmentKind::Model);
		search.q = None;
		search.provider_id = Some(provider);
		let mut seen = std::collections::HashSet::new();
		for page in 1..=13 {
			let result = search.options(&pool, &permissions, &paged(page, 50)).await?;
			assert!(result.providers.is_none());
			assert_eq!(result.total, 634);
			assert_eq!(result.page.has_more, page < 13);
			assert_eq!(result.page.items.len(), if page == 13 { 34 } else { 50 });
			for target in result.page.items {
				assert!(seen.insert(target.id));
			}
		}
		assert_eq!(seen.len(), 634);
		let beyond = search.options(&pool, &permissions, &paged(14, 50)).await?;
		assert!(beyond.page.items.is_empty());
		assert!(!beyond.page.has_more);
		assert_eq!(beyond.total, 634);
		search.q = Some(" VENDOR/ALIAS-634 ".into());
		let last = search.options(&pool, &permissions, &paged(1, 50)).await?;
		assert_eq!(last.total, 1);
		assert_eq!(last.page.items[0].label, "OpenCode / Chat 634");
		search.provider_id = Some(demo);
		assert_eq!(search.options(&pool, &permissions, &paged(1, 50)).await?.total, 0);
		search.provider_id = None;
		search.q = Some("opencode".into());
		assert_eq!(search.options(&pool, &permissions, &paged(1, 50)).await?.total, 634);
		search.q = Some("chat 63".into());
		let words = search.options(&pool, &permissions, &paged(1, 50)).await?;
		assert_eq!(words.total, 11);
		assert!(words.page.items[..5].iter().all(|item| item.label.contains("Chat 63")));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn notice_editors_need_directory_permissions_to_browse_targets(pool: PgPool) -> TestResult {
		let user = insert_user(&pool, "notice-editor").await?;
		let provider = provider_with_chat(&pool).await?;
		sqlx::query("INSERT INTO model_presets(scope,owner_id,slug,name) VALUES ('personal',$1,'private','Private')")
			.bind(user)
			.execute(&pool)
			.await?;
		let mut search = query(AssignmentContext::Notices);
		let page = paged(1, 50);
		let editor = [ADMIN_NOTICES_EDIT.to_owned()];
		let result = search.options(&pool, &editor, &page).await?;
		assert_eq!(result.kinds, [AssignmentKind::Everyone]);
		assert_eq!(result.total, 0);
		assert!(result.providers.is_none());
		for kind in [
			AssignmentKind::Team,
			AssignmentKind::User,
			AssignmentKind::Preset,
			AssignmentKind::Provider,
			AssignmentKind::Model,
		] {
			search.kind = Some(kind);
			assert!(search.options(&pool, &editor, &page).await.is_err());
		}
		search.kind = None;
		search.provider_id = Some(provider);
		assert!(search.options(&pool, &editor, &page).await.is_err());
		search.provider_id = None;
		let result = search.options(&pool, &[ADMIN_USERS_VIEW.to_owned()], &page).await?;
		assert_eq!(result.kinds, [AssignmentKind::Everyone, AssignmentKind::User]);
		assert!(result.page.items.iter().any(|target| target.id == Some(user)));
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn budgets_only_offer_permitted_people_even_without_a_kind_filter(pool: PgPool) -> TestResult {
		let user = insert_user(&pool, "budget-picker").await?;
		sqlx::query("INSERT INTO users (username,email,password_hash) SELECT 'staff-' || n, 'staff-' || n || '@example.org','hash' FROM generate_series(1,151) n")
			.execute(&pool)
			.await?;
		provider_with_chat(&pool).await?;
		let mut search = query(AssignmentContext::Budgets);
		let page = paged(1, 50);
		let users = [ADMIN_USERS_VIEW.to_owned()];
		let result = search.options(&pool, &users, &page).await?;
		assert_eq!(result.kinds, [AssignmentKind::User]);
		assert!(result.providers.is_none());
		assert!(result.page.items.iter().any(|target| target.id == Some(user)));
		assert!(result.page.items.iter().all(|target| target.kind == AssignmentKind::User));
		assert!(search.options(&pool, &[], &page).await?.page.items.is_empty());
		search.q = Some("staff-".into());
		let last = search.options(&pool, &users, &paged(4, 50)).await?;
		assert_eq!(last.total, 151);
		assert_eq!(last.page.items.len(), 1);
		assert!(!last.page.has_more);
		search.kind = Some(AssignmentKind::Team);
		assert!(search.options(&pool, &users, &page).await.is_err());
		search.kind = Some(AssignmentKind::Model);
		assert!(search.options(&pool, &["*".into()], &page).await.is_err());
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn guardrails_only_offer_enabled_chat_models_and_standard_presets(pool: PgPool) -> TestResult {
		let provider = provider_with_chat(&pool).await?;
		sqlx::query("INSERT INTO model_presets(scope,slug,name,mode) VALUES ('installation','arena','Arena','arena'),('installation','test','Test','standard')")
			.execute(&pool)
			.await?;
		let mut search = query(AssignmentContext::Guardrails);
		let permissions = [ADMIN_GUARD_VIEW.to_owned(), ADMIN_PRESETS_VIEW.to_owned()];
		let page = paged(1, 50);
		let result = search.options(&pool, &permissions, &page).await?;
		assert_eq!(result.kinds, [AssignmentKind::Everyone, AssignmentKind::Model, AssignmentKind::Preset]);
		assert_eq!(result.providers.ok_or("no provider filters")?[0].id, provider);
		assert_eq!(result.total, 2);
		sqlx::query("UPDATE providers SET is_enabled=false WHERE id=$1").bind(provider).execute(&pool).await?;
		let result = search.options(&pool, &permissions, &page).await?;
		assert!(result.providers.ok_or("no provider filters")?.is_empty());
		assert_eq!(result.total, 1);
		assert_eq!(result.page.items[0].label, "Test / test");
		search.kind = Some(AssignmentKind::Preset);
		assert!(search.options(&pool, &[ADMIN_GUARD_VIEW.to_owned()], &page).await.is_err());
		search.kind = Some(AssignmentKind::Provider);
		assert!(search.options(&pool, &["*".into()], &page).await.is_err());
		Ok(())
	}
}
