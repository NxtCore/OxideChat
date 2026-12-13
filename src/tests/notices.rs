#[cfg(test)]
mod lifecycle {
	use crate::tests::support::{insert_user, paged};
	use crate::types::notices::{Notice, NoticeLevel, NoticeQuery, NoticeSource, NoticeState};
	use crate::types::provider_status::{ProviderStatus, StatusIncident, StatusLevel};
	use crate::types::providers::Provider;
	use crate::types::teams::Team;
	use chrono::{Duration, Utc};
	use sqlx::PgPool;
	use uuid::Uuid;

	type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

	async fn setup(pool: &PgPool) -> Result<(Uuid, Uuid)> {
		crate::config::Config::init(pool).await?;
		crate::i18n::I18n::init(pool).await;
		let user = insert_user(pool, "notices").await?;
		Team::ensure_default_membership(pool, &user).await?;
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
		Ok((user, provider))
	}

	fn snapshot(level: StatusLevel) -> ProviderStatus {
		ProviderStatus {
			level,
			incidents: vec![],
			page_url: "https://status.openai.com".into(),
			fetched_at: Utc::now(),
		}
	}

	fn incident(id: &str) -> StatusIncident {
		StatusIncident {
			external_id: id.into(),
			name: format!("Incident {id}"),
			level: StatusLevel::PartialOutage,
			url: Some(format!("https://status.openai.com/incidents/{id}")),
		}
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn polls_preserve_identity_and_mutes_then_close_missing_incidents(pool: PgPool) -> Result<()> {
		let (user, provider) = setup(&pool).await?;
		let ids = [provider];
		let mut status = snapshot(StatusLevel::PartialOutage);
		status.incidents = vec![incident("a"), incident("b")];
		Notice::reconcile(&pool, &ids, &status).await?;
		let first = Notice::list_for_user(&pool, &user).await?;
		assert_eq!(first.len(), 2);
		let a = first.iter().find(|notice| notice.body.as_deref() == Some("Incident a")).ok_or("missing incident")?;
		assert!(a.title.contains("Demo"));
		assert_eq!(a.level, NoticeLevel::Warning);
		assert_eq!(a.link.as_deref(), Some("https://status.openai.com/incidents/a"));
		assert!(Notice::list_for_user(&pool, &Uuid::new_v4()).await?.is_empty());
		status.fetched_at = Utc::now();
		Notice::reconcile(&pool, &ids, &status).await?;
		let unchanged = Notice::list_for_user(&pool, &user).await?;
		assert!(unchanged.iter().any(|n| n.id == a.id && n.updated_at == a.updated_at));

		Notice::set_muted(&pool, &user, &a.id, true, false).await?;
		status.incidents = vec![incident("a")];
		status.incidents[0].name = "Changed".into();
		status.incidents[0].level = StatusLevel::MajorOutage;
		status.level = StatusLevel::MajorOutage;
		status.fetched_at = Utc::now();
		Notice::reconcile(&pool, &ids, &status).await?;
		assert!(Notice::list_for_user(&pool, &user).await?.is_empty());
		let filters = NoticeQuery {
			state: Some("muted".into()),
			level: Some("critical".into()),
			source: Some("provider_status".into()),
		};
		let muted = Notice::list_admin(&pool, &filters, &paged(1, 1)).await?;
		assert_eq!(muted.items.len(), 1);
		let row = &muted.items[0];
		assert_eq!(row.notice.id, a.id);
		assert_eq!(row.notice.body.as_deref(), Some("Changed"));
		assert!(!row.notice.dismissible);
		assert!(row.notice.updated_at > a.updated_at);
		Notice::set_muted(&pool, &user, &a.id, false, false).await?;
		assert_eq!(Notice::list_for_user(&pool, &user).await?.len(), 1);
		let healthy = snapshot(StatusLevel::Operational);
		Notice::reconcile(&pool, &ids, &healthy).await?;
		Notice::reconcile(&pool, &ids, &status).await?;
		assert!(Notice::list_for_user(&pool, &user).await?.is_empty());
		let history = Notice::list_admin(&pool, &NoticeQuery::default(), &paged(1, 1)).await?;
		assert!(history.has_more);
		assert_eq!(history.items[0].state, NoticeState::Resolved);
		assert!(Notice::set_muted(&pool, &user, &a.id, true, false).await.is_err());
		let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM audit_logs WHERE target_id=$1")
			.bind(a.id)
			.fetch_one(&pool)
			.await?;
		assert_eq!(count, 2);
		status.fetched_at = Utc::now();
		Notice::reconcile(&pool, &ids, &status).await?;
		assert_ne!(Notice::list_for_user(&pool, &user).await?[0].id, a.id);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn retired_providers_keep_their_incident_history(pool: PgPool) -> Result<()> {
		let (user, provider) = setup(&pool).await?;
		Notice::reconcile(&pool, &[provider], &snapshot(StatusLevel::Degraded)).await?;
		let first = Notice::list_for_user(&pool, &user).await?[0].id;
		Notice::set_muted(&pool, &user, &first, true, false).await?;
		Provider::patch_system(&pool, &provider, None, None, Some("https://openrouter.ai/api"), None, None, None, None, None, None).await?;
		let previous = Notice::list_admin(&pool, &NoticeQuery::default(), &paged(1, 10)).await?.items[0].resolved_at;
		assert!(previous.is_some());
		let mut replacement = snapshot(StatusLevel::Degraded);
		replacement.page_url = "https://status.openrouter.ai".into();
		Notice::reconcile(&pool, &[provider], &replacement).await?;
		assert_ne!(Notice::list_for_user(&pool, &user).await?[0].id, first);
		assert!(Provider::delete_system(&pool, &provider).await?);
		assert!(Notice::list_for_user(&pool, &user).await?.is_empty());
		let history = Notice::list_admin(&pool, &NoticeQuery::default(), &paged(1, 10)).await?;
		assert_eq!(history.items.len(), 2);
		for row in history.items {
			assert_eq!(row.state, NoticeState::Resolved);
			assert_eq!(row.provider_name.as_deref(), Some("Demo"));
			assert!(row.notice.title.contains("Demo"));
			assert!(row.notice.provider_id.is_none());
			if row.notice.id == first {
				assert_eq!(row.resolved_at, previous);
			}
		}
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn changing_status_pages_retires_only_the_old_automatic_notices(pool: PgPool) -> Result<()> {
		let (user, provider) = setup(&pool).await?;
		sqlx::query("INSERT INTO notices(source,level,title,provider_id) VALUES ('manual','info','Welcome',$1)")
			.bind(provider)
			.execute(&pool)
			.await?;
		Notice::reconcile(&pool, &[provider], &snapshot(StatusLevel::Degraded)).await?;
		for (url, resolved) in [("https://api.openai.com/v1", false), ("https://example.org/v1", true)] {
			Provider::patch_system(&pool, &provider, None, None, Some(url), None, None, None, None, None, None).await?;
			Notice::reconcile(&pool, &[provider], &snapshot(StatusLevel::Degraded)).await?;
			let history = Notice::list_admin(&pool, &NoticeQuery::default(), &paged(1, 10)).await?;
			assert_eq!(history.items.len(), 2);
			for row in history.items {
				assert_eq!(row.resolved_at.is_some(), resolved && row.source == NoticeSource::ProviderStatus);
			}
		}
		assert_eq!(Notice::list_for_user(&pool, &user).await?.len(), 1);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn overlapping_url_edits_retire_incidents_only_on_success(pool: PgPool) -> Result<()> {
		check_overlapping_edit(&pool, "No credentials", None, serde_json::json!({}), true).await?;
		check_overlapping_edit(&pool, "Key", Some("test-key"), serde_json::json!({}), false).await?;
		check_overlapping_edit(&pool, "Headers", None, serde_json::json!({"X-Token": "test-token"}), false).await
	}

	async fn commit_when_blocked(mut tx: sqlx::Transaction<'_, sqlx::Postgres>) -> std::result::Result<(), sqlx::Error> {
		while !sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid)))")
			.fetch_one(&mut *tx)
			.await?
		{
			tokio::task::yield_now().await;
		}
		tx.commit().await
	}

	async fn pending_provider_edit(
		pool: &PgPool,
		name: &str,
		key: Option<&str>,
		headers: &serde_json::Value,
	) -> Result<(Uuid, sqlx::Transaction<'static, sqlx::Postgres>)> {
		let provider: Uuid = sqlx::query_scalar("INSERT INTO providers(kind,name,base_url) VALUES ('OPENAI',$1,'https://example.org') RETURNING id")
			.bind(name)
			.fetch_one(pool)
			.await?;
		let mut tx = pool.begin().await?;
		sqlx::query("UPDATE providers SET base_url='https://api.openai.com',api_key=$2,extra_headers=$3 WHERE id=$1")
			.bind(provider)
			.bind(key)
			.bind(headers)
			.execute(&mut *tx)
			.await?;
		sqlx::query("INSERT INTO notices(source,provider_id,external_id,level,title) VALUES ('provider_status',$1,'component','warning','Degraded')")
			.bind(provider)
			.execute(&mut *tx)
			.await?;
		Ok((provider, tx))
	}

	async fn check_overlapping_edit(pool: &PgPool, name: &str, key: Option<&str>, headers: serde_json::Value, allowed: bool) -> Result<()> {
		use crate::types::AppError;
		use crate::utils::response::ErrorCode;

		let (provider, tx) = pending_provider_edit(pool, name, key, &headers).await?;
		let patch = Provider::patch_system(pool, &provider, None, None, Some("https://example.org/v1"), None, None, None, None, None, None);
		let (updated, committed) = tokio::time::timeout(std::time::Duration::from_secs(5), async { tokio::join!(patch, commit_when_blocked(tx)) }).await?;
		committed?;
		if allowed {
			assert_eq!(updated?.ok_or("missing provider")?.base_url, "https://example.org/v1");
		} else {
			assert!(matches!(updated, Err(AppError::Code(ErrorCode::SecretRequiredForNewHost))));
			let stored = Provider::find_for_admin(pool, &provider).await?.ok_or("missing provider")?;
			assert_eq!(stored.base_url, "https://api.openai.com");
			assert_eq!(stored.api_key.as_deref(), key);
			assert_eq!(stored.extra_headers.0, headers);
		}
		let resolved: bool = sqlx::query_scalar("SELECT resolved_at IS NOT NULL FROM notices WHERE provider_id=$1")
			.bind(provider)
			.fetch_one(pool)
			.await?;
		assert_eq!(resolved, allowed);
		Ok(())
	}

	#[sqlx::test(migrations = "./migrations")]
	async fn stale_snapshots_and_provider_mutes_leave_manual_notices_alone(pool: PgPool) -> Result<()> {
		let (user, provider) = setup(&pool).await?;
		sqlx::query("INSERT INTO notices(source,level,title,provider_id) VALUES ('manual','info','Welcome',$1),('manual','info','Everyone',NULL)")
			.bind(provider)
			.execute(&pool)
			.await?;
		Notice::mark_unavailable(&pool, &[provider]).await?;
		assert_eq!(Notice::providers(&pool).await?[0].status, "unavailable");
		let mut status = snapshot(StatusLevel::Maintenance);
		status.fetched_at -= Duration::minutes(16);
		Notice::reconcile(&pool, &[provider], &status).await?;
		assert_eq!(Notice::providers(&pool).await?[0].status, "stale");
		assert_eq!(Notice::list_for_user(&pool, &user).await?.len(), 2);
		assert_eq!(Notice::list_for_user(&pool, &Uuid::new_v4()).await?.len(), 1);
		Notice::set_muted(&pool, &user, &provider, true, true).await?;
		status.fetched_at = Utc::now();
		Notice::reconcile(&pool, &[provider], &status).await?;
		let overview = Notice::providers(&pool).await?;
		assert_eq!(overview[0].status, "maintenance");
		assert!(overview[0].muted);
		assert_eq!(Notice::list_for_user(&pool, &user).await?.len(), 2);
		Notice::set_muted(&pool, &user, &provider, false, true).await?;
		let list = Notice::list_admin(&pool, &NoticeQuery::default(), &paged(1, 10)).await?;
		assert_eq!(list.items.len(), 3);
		let auto = list.items.iter().find(|row| row.source == NoticeSource::ProviderStatus).ok_or("missing notice")?;
		assert_eq!(auto.state, NoticeState::Active);
		assert_eq!(auto.notice.level, NoticeLevel::Info);
		assert_eq!(auto.notice.link.as_deref(), Some("https://status.openai.com"));
		assert_eq!(Notice::list_for_user(&pool, &user).await?.len(), 3);
		Notice::reconcile(&pool, &[provider], &snapshot(StatusLevel::Operational)).await?;
		assert_eq!(Notice::list_for_user(&pool, &user).await?.len(), 2);
		Ok(())
	}
}
