#[cfg(test)]
mod tests {
	use crate::tests::support::{TestResult, config_variable, create_user, paged, start_with_file as start};
	use crate::types::config_file::{ModelField, load, refresh_references};
	use crate::types::models::{AdminModelPatchBody, Model, ModelPricing, PriceSheet, PriceSheetError};
	use crate::types::{AppError, Budget, BudgetChangeError};
	use serde_json::{Value, json};
	use sqlx::PgPool;
	use uuid::Uuid;

	async fn audit_rows(pool: &PgPool) -> Result<i64, sqlx::Error> {
		sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE event = 'config_updated'").fetch_one(pool).await
	}

	async fn insert_team(pool: &PgPool, name: &str) -> Result<Uuid, sqlx::Error> {
		sqlx::query_scalar("INSERT INTO teams (name) VALUES ($1) RETURNING id").bind(name).fetch_one(pool).await
	}

	mod budgets {
		use super::*;

		const FILE: &str = "teams: { dev: { name: Developers } }\nbudgets:\n  dev: { name: Development, description: ' Tools ', amount: 250.5, interval: weekly, on_exceed: warn, teams: [dev, Sales] }\n";

		async fn find(pool: &PgPool, name: &str) -> Result<Budget, sqlx::Error> {
			let id: Uuid = sqlx::query_scalar("SELECT id FROM budgets WHERE name = $1").bind(name).fetch_one(pool).await?;
			Budget::find_by_id(pool, &id).await?.ok_or(sqlx::Error::RowNotFound)
		}

		async fn insert(pool: &PgPool, name: &str) -> Result<Uuid, sqlx::Error> {
			sqlx::query_scalar("INSERT INTO budgets (name, amount, kind, interval) VALUES ($1, 5, 'pooled', 'monthly') RETURNING id").bind(name).fetch_one(pool).await
		}

		async fn teams(pool: &PgPool, budget: &Uuid) -> Result<Vec<String>, sqlx::Error> {
			sqlx::query_scalar("SELECT t.name::text FROM budget_assignments ba JOIN teams t ON t.id = ba.team_id WHERE ba.budget_id = $1 ORDER BY t.name").bind(budget).fetch_all(pool).await
		}

		async fn is_managed(pool: &PgPool, budget: &Uuid) -> TestResult<bool> {
			let page = Budget::list(pool, &paged(1, 50), None).await?;
			Ok(page.items.iter().find(|item| item.budget.id == *budget).ok_or("budget missing")?.managed_by_config_file)
		}

		fn refused<T>(result: Result<T, BudgetChangeError>) -> bool {
			matches!(result, Err(BudgetChangeError::ManagedByConfigFile))
		}

		#[sqlx::test]
		async fn they_are_created_changed_and_disabled(pool: PgPool) -> TestResult {
			start(&pool, FILE).await?;
			let budget = find(&pool, "Development").await?;
			assert_eq!((budget.amount.to_string().as_str(), budget.description.as_deref()), ("250.5000", Some("Tools")));
			assert_eq!((budget.kind.as_str(), budget.interval.as_str(), budget.reset_strategy.as_str(), budget.on_exceed.as_str()), ("pooled", "weekly", "calendar", "warn"));
			assert_eq!(teams(&pool, &budget.id).await?, ["Developers"]);
			assert!(is_managed(&pool, &budget.id).await?);
			start(&pool, FILE).await?;
			assert_eq!((find(&pool, "Development").await?.updated_at, audit_rows(&pool).await?), (budget.updated_at, 1));

			start(&pool, "budgets: { dev: { amount: 10 } }\n").await?;
			let changed = find(&pool, "dev").await?;
			assert_eq!((changed.id, changed.on_exceed.as_str(), teams(&pool, &budget.id).await?.len()), (budget.id, "block", 0));

			start(&pool, "settings: {}\n").await?;
			assert!(!find(&pool, "dev").await?.is_enabled);
			sqlx::query("UPDATE budgets SET is_enabled = true").execute(&pool).await?;
			start(&pool, "settings: {}\n").await?;
			assert!(find(&pool, "dev").await?.is_enabled, "a released budget is not disabled again");
			Ok(())
		}

		#[sqlx::test]
		async fn a_team_that_appears_later_gets_its_budget(pool: PgPool) -> TestResult {
			start(&pool, FILE).await?;
			let budget = find(&pool, "Development").await?;
			insert_team(&pool, "sales").await?;
			refresh_references(&pool).await?;
			assert_eq!(teams(&pool, &budget.id).await?, ["Developers", "sales"]);
			let rows = audit_rows(&pool).await?;
			refresh_references(&pool).await?;
			assert_eq!(audit_rows(&pool).await?, rows);
			Ok(())
		}

		#[sqlx::test]
		async fn it_replaces_the_budget_a_team_had_but_not_its_users(pool: PgPool) -> TestResult {
			let team = insert_team(&pool, "Developers").await?;
			let user = create_user(&pool).await?;
			let admin = create_user(&pool).await?;
			let (own, taken) = (insert(&pool, "Own").await?, insert(&pool, "development").await?);
			let key_budget = insert(&pool, "Development").await?;
			sqlx::query("DELETE FROM budgets WHERE id = $1").bind(key_budget).execute(&pool).await?;
			find(&pool, "Own").await?.replace_assignments(&pool, &admin, &[team], &[]).await?;
			find(&pool, "development").await?.replace_assignments(&pool, &admin, &[], &[user]).await?;
			start(&pool, FILE).await?;
			let budget = find(&pool, "Development").await?;
			assert_eq!(budget.id, taken, "the budget with the same name is taken over");
			assert_eq!((teams(&pool, &taken).await?.len(), teams(&pool, &own).await?.len()), (1, 0));
			let users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM budget_assignments WHERE budget_id = $1 AND user_id IS NOT NULL").bind(taken).fetch_one(&pool).await?;
			assert_eq!(users, 1);
			Ok(())
		}

		#[sqlx::test]
		async fn only_users_can_change_outside_the_file(pool: PgPool) -> TestResult {
			let admin = create_user(&pool).await?;
			let user = create_user(&pool).await?;
			let (other, own) = (insert_team(&pool, "Other").await?, insert(&pool, "Own").await?);
			start(&pool, FILE).await?;
			let (budget, own) = (find(&pool, "Development").await?, find_id(&pool, &own).await?);
			let dev: Uuid = sqlx::query_scalar("SELECT id FROM teams WHERE name = 'Developers'").fetch_one(&pool).await?;

			budget.replace_assignments(&pool, &admin, &[dev], &[user]).await?;
			let change = serde_json::from_value(json!({"amount": "1"}))?;
			assert!(refused(budget.update(&pool, &admin, &change).await));
			assert!(refused(budget.delete(&pool, &admin).await));
			assert!(refused(budget.replace_assignments(&pool, &admin, &[dev, other], &[user]).await));
			assert!(refused(budget.replace_assignments(&pool, &admin, &[], &[user]).await));
			assert!(refused(own.replace_assignments(&pool, &admin, &[other, dev], &[]).await), "another budget must not push it out");
			assert!(refused(Budget::replace_team_budget_from_legacy(&pool, &admin, &dev, None).await));
			assert!(refused(Budget::replace_team_budget_from_legacy(&pool, &admin, &dev, Some(own.id)).await));
			assert!(refused(Budget::replace_team_budget_from_legacy(&pool, &admin, &other, Some(budget.id)).await));
			assert_eq!((teams(&pool, &budget.id).await?, teams(&pool, &own.id).await?.len()), (vec!["Developers".to_owned()], 0));
			own.replace_assignments(&pool, &admin, &[other], &[user]).await?;

			load(&pool, None, &config_variable).await?;
			assert!(!is_managed(&pool, &budget.id).await?);
			assert!(budget.update(&pool, &admin, &change).await?.is_enabled);
			budget.delete(&pool, &admin).await?;
			Ok(())
		}

		async fn find_id(pool: &PgPool, id: &Uuid) -> Result<Budget, sqlx::Error> {
			Budget::find_by_id(pool, id).await?.ok_or(sqlx::Error::RowNotFound)
		}
	}

	mod models {
		use super::*;

		const PROVIDER: &str = "providers:\n  main: { name: Main, kind: OPENAI_COMPAT, base_url: 'https://llm.example.com/v1' }\n";
		const MODEL: &str = "models:\n  main/small: { enabled: false, name: Small, description: Fast, system_prompt: Be brief., parameters: { temperature: 0.7, top_k: 5, reasoning_effort: low }, price: { input: 1, output: 2.5 } }\n";

		async fn insert_model(pool: &PgPool, model: &str) -> Result<Uuid, sqlx::Error> {
			sqlx::query_scalar("INSERT INTO models (provider_id, model_id, display_name) SELECT id, $1, $1 FROM providers RETURNING id").bind(model).fetch_one(pool).await
		}

		async fn override_of(pool: &PgPool, id: &Uuid) -> Result<Option<Value>, sqlx::Error> {
			sqlx::query_scalar("SELECT pricing FROM model_pricing_overrides WHERE model_id = $1").bind(id).fetch_optional(pool).await
		}

		async fn patch(pool: &PgPool, id: &Uuid, admin: &Uuid, change: Value) -> TestResult<Result<(), AppError>> {
			Ok(Model::apply_admin_patch(pool, id, patch_body(change)?, admin).await)
		}

		fn patch_body(change: Value) -> Result<AdminModelPatchBody, serde_json::Error> {
			serde_json::from_value(change)
		}

		fn is_refused(result: &Result<(), AppError>) -> bool {
			matches!(result, Err(AppError::Pricing(PriceSheetError::ManagedByConfigFile)))
		}

		#[sqlx::test]
		async fn a_model_is_set_up_once_it_exists(pool: PgPool) -> TestResult {
			let file = format!("{PROVIDER}{MODEL}");
			start(&pool, &file).await?;
			assert_eq!(audit_rows(&pool).await?, 1);
			let id = insert_model(&pool, "main/small").await?;
			refresh_references(&pool).await?;

			let model = Model::find_for_admin(&pool, &id).await?.ok_or("model missing")?;
			assert_eq!((model.display_name.as_str(), model.is_enabled), ("Small", false));
			assert_eq!((model.description.as_deref(), model.system_prompt.as_deref()), (Some("Fast"), Some("Be brief.")));
			assert_eq!(model.sampling, Some(json!({"temperature": 0.7, "top_k": 5})));
			assert_eq!(model.extra_settings, Some(json!({"reasoning_effort": "low"})));
			assert_eq!(override_of(&pool, &id).await?, Some(json!({"input": 1.0, "output": 2.5})));
			assert_eq!(model.managed_by_config_file.len(), 6);
			assert_eq!(audit_rows(&pool).await?, 2);
			refresh_references(&pool).await?;
			start(&pool, &file).await?;
			assert_eq!(audit_rows(&pool).await?, 2, "nothing is written twice");
			let after = Model::find_for_admin(&pool, &id).await?.ok_or("model missing")?;
			assert_eq!(after.updated_at, model.updated_at);
			Ok(())
		}

		#[sqlx::test]
		async fn only_what_the_file_sets_is_locked(pool: PgPool) -> TestResult {
			let admin = create_user(&pool).await?;
			start(&pool, &format!("{PROVIDER}models: {{ main/small: {{ price: {{ input: 1, output: 2 }}, enabled: true }} }}\n")).await?;
			let id = insert_model(&pool, "main/small").await?;
			refresh_references(&pool).await?;
			let fields = Model::find_for_admin(&pool, &id).await?.ok_or("model missing")?.managed_by_config_file;
			assert_eq!(fields, [ModelField::Enabled, ModelField::Price]);

			patch(&pool, &id, &admin, json!({"display_name": "Mine", "system_prompt": "Hi", "sampling": {"seed": 1}})).await??;
			let refusals = [json!({"is_enabled": false}), json!({"pricing": {"input": 9, "output": 9}}), json!({"description": "x", "is_enabled": true})];
			for change in refusals {
				assert!(is_refused(&patch(&pool, &id, &admin, change.clone()).await?), "{change}");
			}
			let sheet = PriceSheet::default();
			assert!(matches!(ModelPricing::save_override(&pool, &id, PriceSheet { rates: crate::types::models::PriceRates { input: Some(1.0), output: Some(1.0), ..sheet.rates.clone() }, ..sheet }, &admin).await, Err(PriceSheetError::ManagedByConfigFile)));
			assert!(matches!(ModelPricing::delete_override(&pool, &id, &admin).await, Err(PriceSheetError::ManagedByConfigFile)));
			assert_eq!(override_of(&pool, &id).await?, Some(json!({"input": 1.0, "output": 2.0})));

			start(&pool, PROVIDER).await?;
			assert_eq!(override_of(&pool, &id).await?, Some(json!({"input": 1.0, "output": 2.0})), "a released price stays");
			ModelPricing::delete_override(&pool, &id, &admin).await?;
			patch(&pool, &id, &admin, json!({"is_enabled": false})).await??;
			Ok(())
		}

		#[sqlx::test]
		async fn empty_values_go_back_to_the_usual_ones(pool: PgPool) -> TestResult {
			let admin = create_user(&pool).await?;
			start(&pool, PROVIDER).await?;
			let id = insert_model(&pool, "main/small").await?;
			let by_hand = json!({"description": "Old", "system_prompt": "Old", "sampling": {"temperature": 1, "seed": 7}, "reasoning_budget_tokens": 2048, "pricing": {"input": 9, "output": 9}});
			patch(&pool, &id, &admin, by_hand).await??;
			start(&pool, &format!("{PROVIDER}models: {{ main/small: {{ description: '', system_prompt: '', parameters: {{}}, price: {{}} }} }}\n")).await?;
			let model = Model::find_for_admin(&pool, &id).await?.ok_or("model missing")?;
			assert_eq!((model.description, model.system_prompt), (None, None));
			assert_eq!((model.sampling, model.extra_settings), (Some(json!({})), Some(json!({}))));
			assert_eq!(override_of(&pool, &id).await?, None);
			Ok(())
		}

		#[sqlx::test]
		async fn a_model_the_provider_dropped_is_not_turned_on(pool: PgPool) -> TestResult {
			start(&pool, PROVIDER).await?;
			let id = insert_model(&pool, "main/small").await?;
			sqlx::query("UPDATE models SET is_enabled = false").execute(&pool).await?;
			let file = format!("{PROVIDER}models: {{ main/small: {{ enabled: true }} }}\n");
			start(&pool, &file).await?;
			assert!(!Model::find_by_id(&pool, &id).await?.ok_or("model missing")?.is_enabled);
			sqlx::query("UPDATE models SET disabled_by_admin = true").execute(&pool).await?;
			start(&pool, &file).await?;
			assert!(Model::find_by_id(&pool, &id).await?.ok_or("model missing")?.is_enabled);
			Ok(())
		}

		#[sqlx::test]
		async fn a_price_without_base_rates_is_reported(pool: PgPool) -> TestResult {
			start(&pool, PROVIDER).await?;
			let id = insert_model(&pool, "main/small").await?;
			let section = serde_json::from_value(json!({"price": {"output": 2}}))?;
			let mut connection = pool.acquire().await?;
			assert!(Model::store_managed(&mut connection, &id, &section).await?.is_unpriced);
			let section = serde_json::from_value(json!({"price": {"input": 1, "output": 2}}))?;
			let stored = Model::store_managed(&mut connection, &id, &section).await?;
			assert_eq!((stored.is_changed, stored.is_unpriced, stored.provider_name.as_str()), (true, false, "Main"));
			Ok(())
		}
	}
}
