//! Background job scheduler for `OxideChat`.
//!
//! Contains scheduled tasks like session cleanup and provider model sync that run periodically.

use crate::config::Config;
use crate::types::guard::{GuardEvent, GuardVerdict};
use crate::types::providers::Provider;
use crate::types::request_logs::RequestLog;
use crate::types::tools::McpServer;
use crate::types::{ChatAttachment, User};
use crate::utils::provider_billing::refresh_provider_billing;
use crate::utils::providers::sync_provider_models;
use futures_util::{StreamExt, stream};
use sqlx::PgPool;
use std::sync::Arc;
use std::time::Duration;

/// Minimum interval between session cleanup runs.
const SESSION_CLEANUP_INTERVAL_SECS: u64 = 3600; // 1 hour
const PROVIDER_SYNC_INTERVAL_SECS: u64 = 500; // 5 minutes
const PROVIDER_BILLING_INTERVAL_SECS: u64 = 900; // 15 minutes
const REQUEST_LOG_PRUNE_INTERVAL_SECS: u64 = 3600; // 1 hour
const ATTACHMENT_CLEANUP_INTERVAL_SECS: u64 = 3600; // 1 hour
const GUARD_PRUNE_INTERVAL_SECS: u64 = 3600; // 1 hour
const GATEWAY_PIN_PRUNE_INTERVAL_SECS: u64 = 3600;
const PROVIDER_STATUS_INTERVAL_SECS: u64 = 120; // 2 minutes
/// The ECB publishes reference rates once per banking day.
const EXCHANGE_RATE_INTERVAL_SECS: u64 = 21600; // 6 hours
/// How often to reap idle MCP clients and health-check system servers.
const MCP_MAINTENANCE_INTERVAL_SECS: u64 = 300; // 5 minutes
/// Close pooled MCP clients that have been idle for longer than this.
const MCP_IDLE_MAX_SECS: u64 = 300; // 5 minutes
/// Maximum concurrent system MCP server health checks.
const MCP_HEALTH_CHECK_CONCURRENCY: usize = 4;

/// Start the background job scheduler.
///
/// Spawns independent tokio tasks for each scheduled job.
pub async fn start_job_scheduler(state: Arc<super::JobState>) {
	println!("[JOBS] Starting job scheduler");

	let handles: Vec<tokio::task::JoinHandle<()>> = vec![
		tokio::spawn(session_cleanup_job(Arc::clone(&state))),
		tokio::spawn(provider_sync_job(Arc::clone(&state))),
		tokio::spawn(provider_billing_job(Arc::clone(&state))),
		tokio::spawn(mcp_maintenance_job(Arc::clone(&state))),
		tokio::spawn(request_log_prune_job(Arc::clone(&state))),
		tokio::spawn(exchange_rate_job(Arc::clone(&state))),
		tokio::spawn(crate::types::rag::rag_ingest_worker(Arc::clone(&state))),
		tokio::spawn(crate::types::rag::rag_ingest_worker(Arc::clone(&state))),
		tokio::spawn(attachment_cleanup_job(Arc::clone(&state))),
		tokio::spawn(guard_prune_job(Arc::clone(&state))),
		tokio::spawn(gateway_pin_prune_job(Arc::clone(&state))),
		tokio::spawn(provider_status_job(Arc::clone(&state))),
	];

	for handle in handles {
		let _ = handle.await;
	}
}

async fn exchange_rate_job(state: Arc<super::JobState>) {
	tracing::info!("[JOBS] Exchange rate job started");
	loop {
		refresh_exchange_rates(&state.db).await;
		tokio::time::sleep(Duration::from_secs(EXCHANGE_RATE_INTERVAL_SECS)).await;
	}
}

/// Refreshes the ECB rates and rebuilds the engine when a provider's currency rate changed.
async fn refresh_exchange_rates(db: &PgPool) {
	let changed = match crate::utils::exchange_rates::refresh_exchange_rates(db).await {
		Ok(changed) => changed,
		Err(error) => {
			tracing::warn!("[JOBS] {error}");
			return;
		}
	};
	if changed && Provider::any_reports_cost_in_currency(db).await.unwrap_or(false) {
		crate::ai::reload_providers(db).await;
	}
}

#[allow(clippy::cognitive_complexity)]
async fn provider_billing_job(state: Arc<super::JobState>) {
	tracing::info!("[JOBS] Provider billing refresh job started");
	loop {
		tokio::time::sleep(Duration::from_secs(PROVIDER_BILLING_INTERVAL_SECS)).await;
		let providers = match Provider::list_enabled_billing_connections(&state.db).await {
			Ok(providers) => providers,
			Err(error) => {
				tracing::error!("[JOBS] Failed to list provider billing connections: {error}");
				continue;
			}
		};
		stream::iter(providers)
			.for_each_concurrent(4, |provider| {
				let state = &state;
				async move {
					match refresh_provider_billing(&state.db, &provider).await {
						Ok(_) => tracing::info!(provider_id=%provider.id, provider_name=%provider.name, status="AVAILABLE", "[JOBS] Refreshed provider billing"),
						Err(error) => {
							tracing::warn!(provider_id=%provider.id, provider_name=%provider.name, category=error.code(), "[JOBS] Provider billing refresh failed");
						}
					}
				}
			})
			.await;
	}
}

/// Sync models for every enabled system provider once.
#[allow(clippy::cognitive_complexity)]
pub async fn sync_provider_models_once(state: &super::JobState) {
	match Provider::list_enabled_system(&state.db).await {
		Ok(providers) => {
			for provider in providers {
				match sync_provider_models(&state.db, &provider).await {
					Ok(summary) => {
						tracing::info!(
							"[JOBS] Synced provider '{}': +{}/~{}/-{} models",
							provider.name,
							summary.models_added,
							summary.models_updated,
							summary.models_removed
						);
					}
					Err(e) => {
						tracing::error!("[JOBS] Failed to sync provider '{}': {e}", provider.name);
					}
				}
			}
		}
		Err(e) => {
			tracing::error!("[JOBS] Failed to list providers for sync: {e}");
		}
	}
}

async fn run_mcp_health_checks<T, Check, CheckFut, Record, RecordFut>(
	servers: Vec<T>,
	concurrency: usize,
	check: Check,
	record: Record,
) where
	T: Send,
	Check: Fn(T) -> CheckFut + Send + Sync,
	CheckFut: std::future::Future<Output = (T, bool)> + Send,
	Record: Fn(T, &'static str) -> RecordFut + Send + Sync,
	RecordFut: std::future::Future<Output = ()> + Send,
{
	stream::iter(servers)
		.for_each_concurrent(concurrency, |server| {
			let check = &check;
			let record = &record;
			async move {
				let (server, ok) = check(server).await;
				let status = if ok { "healthy" } else { "unhealthy" };
				record(server, status).await;
			}
		})
		.await;
}

/// Periodically close idle pooled MCP clients and refresh system server health.
///
/// Reaping frees stale remote connections while
/// still letting a single chat reuse one client across its tool calls.
async fn mcp_maintenance_job(state: Arc<super::JobState>) {
	println!("[JOBS] MCP maintenance job started");

	loop {
		tokio::time::sleep(Duration::from_secs(MCP_MAINTENANCE_INTERVAL_SECS)).await;

		let reaped = state.mcp_pool.reap_idle(Duration::from_secs(MCP_IDLE_MAX_SECS)).await;
		if reaped > 0 {
			println!("[JOBS] Reaped {reaped} idle MCP clients");
		}

		match McpServer::list_system(&state.db).await {
			Ok(servers) => {
				let eligible: Vec<McpServer> = servers.into_iter().filter(|s| s.is_enabled && !s.uses_oauth()).collect();
				run_mcp_health_checks(
					eligible,
					MCP_HEALTH_CHECK_CONCURRENCY,
					|server| async move {
						let ok = server.discover(None).await.is_ok();
						(server, ok)
					},
					|server, status| {
						let db = &state.db;
						async move {
							let _ = McpServer::set_health(db, &server.id, status).await;
						}
					},
				)
				.await;
			}
			Err(e) => eprintln!("[JOBS] Failed to list MCP servers for health check: {e}"),
		}
	}
}

/// Deletes request logs past each user's retention once per hour.
async fn request_log_prune_job(state: Arc<super::JobState>) {
	println!("[JOBS] Request log prune job started");

	loop {
		match RequestLog::prune(&state.db).await {
			Ok(count) => {
				if count > 0 {
					println!("[JOBS] Pruned {count} request logs");
				}
			}
			Err(e) => eprintln!("[JOBS] Request log prune error: {e}"),
		}
		tokio::time::sleep(Duration::from_secs(REQUEST_LOG_PRUNE_INTERVAL_SECS)).await;
	}
}

/// Deletes expired gateway guard verdicts and guard events past their retention once per hour.
async fn guard_prune_job(state: Arc<super::JobState>) {
	loop {
		if let Err(error) = prune_guard(&state.db).await {
			tracing::error!(%error, "guard prune failed");
		}
		tokio::time::sleep(Duration::from_secs(GUARD_PRUNE_INTERVAL_SECS)).await;
	}
}

async fn prune_guard(pool: &PgPool) -> Result<(), sqlx::Error> {
	GuardVerdict::prune(pool).await?;
	GuardEvent::prune(pool, Config::get().guard().retention_days).await?;
	Ok(())
}

/// Deletes gateway model pins unused for an hour, once per hour.
async fn gateway_pin_prune_job(state: Arc<super::JobState>) {
	loop {
		if let Err(error) = crate::types::GatewayRoutePin::prune(&state.db).await {
			tracing::error!(%error, "gateway pin prune failed");
		}
		tokio::time::sleep(Duration::from_secs(GATEWAY_PIN_PRUNE_INTERVAL_SECS)).await;
	}
}

/// Reads the status pages of the enabled system providers every two minutes.
async fn provider_status_job(state: Arc<super::JobState>) {
	loop {
		if let Err(error) = crate::types::provider_status::ProviderStatus::refresh(&state.db).await {
			tracing::error!(%error, "provider status refresh failed");
		}
		tokio::time::sleep(Duration::from_secs(PROVIDER_STATUS_INTERVAL_SECS)).await;
	}
}

/// Deletes chat attachments no message refers to once per hour.
async fn attachment_cleanup_job(state: Arc<super::JobState>) {
	loop {
		if let Err(error) = ChatAttachment::delete_unreferenced(&state.db).await {
			tracing::error!(%error, "chat attachment cleanup failed");
		}
		tokio::time::sleep(Duration::from_secs(ATTACHMENT_CLEANUP_INTERVAL_SECS)).await;
	}
}

/// Periodically delete expired sessions from the database.
///
/// Runs every `SESSION_CLEANUP_INTERVAL_SECS` and removes all sessions
/// where `expires_at < NOW()`. This prevents the sessions table from
/// accumulating stale entries over time.
async fn session_cleanup_job(state: Arc<super::JobState>) {
	println!("[JOBS] Session cleanup job started");

	loop {
		match cleanup_expired_sessions(&state.db).await {
			Ok(count) => {
				if count > 0 {
					println!("[JOBS] Cleaned up {count} expired sessions");
				}
			}
			Err(e) => {
				eprintln!("[JOBS] Session cleanup error: {e}");
			}
		}
		tokio::time::sleep(Duration::from_secs(SESSION_CLEANUP_INTERVAL_SECS)).await;
	}
}

/// Delete all expired sessions from the database.
///
/// Returns the number of sessions deleted.
async fn cleanup_expired_sessions(pool: &PgPool) -> Result<u64, sqlx::Error> {
	User::delete_expired_sessions(pool).await
}

/// Periodically sync models for all enabled system providers.
///
/// Runs every `PROVIDER_SYNC_INTERVAL_SECS` so newly released models
/// (e.g. a new Claude Sonnet) become available without a manual sync.
async fn provider_sync_job(state: Arc<super::JobState>) {
	tracing::info!("[JOBS] Provider model sync job started");

	loop {
		sync_provider_models_once(&state).await;
		tokio::time::sleep(Duration::from_secs(PROVIDER_SYNC_INTERVAL_SECS)).await;
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::collections::HashMap;
	use std::sync::atomic::{AtomicUsize, Ordering};
	use tokio::sync::Mutex;

	#[tokio::test]
	async fn mcp_health_checks_respect_concurrency_cap_and_record_statuses() {
		let active = Arc::new(AtomicUsize::new(0));
		let peak = Arc::new(AtomicUsize::new(0));
		let recorded = Arc::new(Mutex::new(HashMap::<usize, &'static str>::new()));

		let servers: Vec<usize> = (0..10).collect();
		let started = tokio::time::Instant::now();

		run_mcp_health_checks(
			servers,
			MCP_HEALTH_CHECK_CONCURRENCY,
			|id| {
				let active = Arc::clone(&active);
				let peak = Arc::clone(&peak);
				async move {
					let now = active.fetch_add(1, Ordering::SeqCst) + 1;
					peak.fetch_max(now, Ordering::SeqCst);
					tokio::time::sleep(Duration::from_millis(40)).await;
					active.fetch_sub(1, Ordering::SeqCst);
					(id, id % 2 == 0)
				}
			},
			|id, status| {
				let recorded = Arc::clone(&recorded);
				async move {
					recorded.lock().await.insert(id, status);
				}
			},
		)
		.await;

		let elapsed = started.elapsed();
		assert!(peak.load(Ordering::SeqCst) <= MCP_HEALTH_CHECK_CONCURRENCY);
		assert!(peak.load(Ordering::SeqCst) > 1);
		assert!(elapsed < Duration::from_millis(320), "expected parallel execution, took {elapsed:?}");

		let map = recorded.lock().await;
		assert_eq!(map.len(), 10);
		for id in 0..10 {
			let expected = if id % 2 == 0 { "healthy" } else { "unhealthy" };
			assert_eq!(map.get(&id).copied(), Some(expected));
		}
	}
}
