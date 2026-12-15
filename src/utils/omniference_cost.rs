use crate::types::guard::ROUTED_FROM_METADATA_KEY;
use crate::types::models::Model;
use crate::types::{
	BUDGET_RESERVATION_METADATA_KEY, Budget, BudgetLedger, GatewayLimitBackend, GatewayLimiter, JobState, PRESET_METADATA_KEY, PROVIDER_ID_METADATA_KEY,
	PUBLIC_MODEL_METADATA_KEY, REQUEST_ID_METADATA_KEY, RESERVATION_METADATA_KEY, RequestLog, RequestLogContext, RequestLogErrorCategory, RequestLogRecord,
	RequestLogStatus, STARTED_AT_METADATA_KEY, STREAMING_METADATA_KEY, StoredUsage, UsageEvent, UsageEventRecord,
};
use chrono::{DateTime, Utc};
use omniference::catalog::UsageBreakdown;
use omniference::middleware::cost::{CostFinalization, CostRecord, CostSink};
use omniference::stream::{CostDetails, FinishReason};
use rust_decimal::{Decimal, prelude::FromPrimitive};
use std::collections::BTreeMap;
use std::sync::{
	Arc,
	atomic::{AtomicBool, Ordering},
};
use tokio::sync::{Notify, mpsc, oneshot};
use uuid::Uuid;

/// Queued records taken at once; up to `QUEUE_WRITERS` fallback rows are written concurrently.
const QUEUE_BATCH: usize = 128;
const QUEUE_WRITERS: usize = 4;
const BATCH_LINGER: std::time::Duration = std::time::Duration::from_millis(5);

struct PreparedBatchRow {
	idx: usize,
	user_id: Option<Uuid>,
	team_id: Option<Uuid>,
	api_key_id: Option<Uuid>,
	model_id: Uuid,
	provider_id: Uuid,
	budget_id: Option<Uuid>,
	cost_total: Decimal,
	request_id: Option<Uuid>,
	finished_at: DateTime<Utc>,
}

fn build_batch_usage_row<'a>(record: &'a CostRecord, row: &'a PreparedBatchRow) -> UsageEventRecord<'a> {
	UsageEventRecord {
		user_id: row.user_id.as_ref(),
		team_id: row.team_id,
		api_key_id: row.api_key_id,
		model_id: &row.model_id,
		preset_id: metadata_uuid(record, PRESET_METADATA_KEY),
		provider_id: &row.provider_id,
		request_type: record.metadata.get("oxide_request_type").map_or("gateway", String::as_str),
		input_tokens: token_count(record.usage.input_tokens),
		output_tokens: token_count(record.usage.output_tokens),
		reasoning_tokens: token_count(record.usage.reasoning_tokens),
		cost_total: row.cost_total,
		guard_event_id: metadata_uuid(record, crate::types::GUARD_EVENT_METADATA_KEY),
	}
}

fn build_batch_log_row<'a>(record: &'a CostRecord, row: &PreparedBatchRow) -> Option<RequestLogRecord<'a>> {
	if row.api_key_id.is_none() || row.request_id.is_none() {
		return None;
	}
	let (status, error_category) = request_outcome(record.finalization);
	let streaming = record.metadata.get(STREAMING_METADATA_KEY).is_some_and(|value| value == "true");
	Some(RequestLogRecord {
		user_id: row.user_id,
		team_id: row.team_id,
		api_key_id: row.api_key_id,
		model_id: Some(row.model_id),
		public_model_id: record.metadata.get(PUBLIC_MODEL_METADATA_KEY).map_or(record.model.as_str(), String::as_str),
		request_type: record.metadata.get("oxide_request_type").map_or("gateway", String::as_str),
		status,
		status_code: None,
		input_tokens: token_count(record.usage.input_tokens),
		output_tokens: token_count(record.usage.output_tokens),
		reasoning_tokens: token_count(record.usage.reasoning_tokens),
		cost_total: row.cost_total,
		request_id: row.request_id,
		provider: Some(record.provider.as_str()),
		error_category,
		streaming,
		latency_ms: latency_ms(record, row.finished_at),
		finish_reason: record.finish_reason.map(FinishReason::as_str),
		time_to_first_token_ms: record
			.time_to_first_token
			.filter(|_| streaming)
			.map(|duration| i32::try_from(duration.as_millis()).unwrap_or(i32::MAX)),
		preset_id: metadata_uuid(record, PRESET_METADATA_KEY),
		gateway_model_id: metadata_uuid(record, crate::types::GATEWAY_MODEL_METADATA_KEY),
	})
}

/// Persists usage from the asynchronous cost queue for gateway and web chat requests; request logs
/// are written for gateway requests (an API key and a request ID), not for the checks or tools they start.
pub struct OxideCostSink {
	state: Arc<JobState>,
}

impl OxideCostSink {
	/// Creates a sink that persists gateway usage through shared application state.
	#[must_use]
	pub fn new(state: Arc<JobState>) -> Self {
		Self { state }
	}

	async fn persist_batch(&self, records: &[(Box<CostRecord>, DateTime<Utc>)]) {
		if records.is_empty() {
			return;
		}
		let (prepared, mut fallback) = Self::prepare_batch(records);
		if !prepared.is_empty() && !self.flush_prepared_batch(records, &prepared).await {
			fallback.extend(prepared.iter().map(|row| row.idx));
		}
		if !fallback.is_empty() {
			futures_util::StreamExt::for_each_concurrent(futures_util::stream::iter(fallback), QUEUE_WRITERS, |idx| {
				let (record, finished_at) = &records[idx];
				self.persist_with_retry(record, *finished_at)
			})
			.await;
		}
	}

	fn prepare_batch(records: &[(Box<CostRecord>, DateTime<Utc>)]) -> (Vec<PreparedBatchRow>, Vec<usize>) {
		let mut prepared = Vec::with_capacity(records.len());
		let mut fallback = Vec::new();
		let mut seen_request_ids = std::collections::HashSet::with_capacity(records.len());
		for (idx, (record, finished_at)) in records.iter().enumerate() {
			let user_id = metadata_uuid(record, "oxide_user_id");
			let api_key_id = metadata_uuid(record, "oxide_api_key_id");
			let team_id = metadata_uuid(record, "oxide_team_id");
			let Some(model_id) = metadata_uuid(record, "oxide_model_id") else {
				continue;
			};
			if user_id.is_none() && (team_id.is_none() || api_key_id.is_none()) {
				continue;
			}
			let request_id = metadata_uuid(record, REQUEST_ID_METADATA_KEY);
			let duplicate_req = request_id.is_some_and(|id| !seen_request_ids.insert(id));
			let (Some(provider_id), Some(_)) = (metadata_uuid(record, PROVIDER_ID_METADATA_KEY), team_id) else {
				fallback.push(idx);
				continue;
			};
			if metadata_uuid(record, ROUTED_FROM_METADATA_KEY).is_some() || duplicate_req {
				fallback.push(idx);
				continue;
			}
			let budget_id = metadata_uuid(record, BUDGET_RESERVATION_METADATA_KEY);
			let cost_total = Decimal::from_f64(record.cost.total).unwrap_or(Decimal::ZERO);
			prepared.push(PreparedBatchRow {
				idx,
				user_id,
				team_id,
				api_key_id,
				model_id,
				provider_id,
				budget_id,
				cost_total,
				request_id,
				finished_at: *finished_at,
			});
		}
		(prepared, fallback)
	}

	#[allow(clippy::cognitive_complexity)]
	async fn flush_prepared_batch(&self, records: &[(Box<CostRecord>, DateTime<Utc>)], prepared: &[PreparedBatchRow]) -> bool {
		let usage_rows: Vec<UsageEventRecord<'_>> = prepared
			.iter()
			.map(|row| build_batch_usage_row(&records[row.idx].0, row))
			.collect();
		let log_rows: Vec<RequestLogRecord<'_>> = prepared
			.iter()
			.filter_map(|row| build_batch_log_row(&records[row.idx].0, row))
			.collect();
		let Ok(mut tx) = self.state.db.begin().await else {
			return false;
		};
		if let Err(error) = UsageEvent::record_batch_fast_in(&mut *tx, &usage_rows).await {
			tracing::warn!(%error, count = usage_rows.len(), "batch usage insert failed; falling back to single-row retries");
			return false;
		}
		if !log_rows.is_empty()
			&& let Err(error) = RequestLog::record_batch_in(&mut *tx, &log_rows).await
		{
			tracing::warn!(%error, count = log_rows.len(), "batch request log insert failed; falling back to single-row retries");
			return false;
		}
		let xid = match UsageEvent::transaction_id(&mut *tx).await {
			Ok(xid) => xid,
			Err(error) => {
				tracing::warn!(%error, count = usage_rows.len(), "batch transaction ID query failed; falling back to single-row retries");
				return false;
			}
		};
		if let Err(error) = tx.commit().await {
			tracing::warn!(%error, count = usage_rows.len(), "batch commit failed; falling back to single-row retries");
			return false;
		}
		for row in prepared {
			if let Some(id) = row.budget_id {
				self.state.budget_ledger.settle(id, Some(StoredUsage { xid, team_id: row.team_id }));
			}
		}
		true
	}

	#[allow(clippy::cognitive_complexity)]
	async fn persist_with_retry(&self, record: &CostRecord, finished_at: DateTime<Utc>) {
		let mut attempt = 0_u32;
		loop {
			match self.persist(record, finished_at).await {
				Ok(()) => break,
				Err(error) if attempt < 2 => {
					attempt += 1;
					tracing::warn!(%error, attempt, provider = record.provider, model = record.model, "retrying Omniference usage persistence");
					tokio::time::sleep(std::time::Duration::from_millis(100 * u64::from(attempt))).await;
				}
				Err(error) => {
					tracing::error!(%error, provider = record.provider, model = record.model, "failed to persist Omniference usage");
					break;
				}
			}
		}
	}

	async fn persist(&self, record: &CostRecord, finished_at: DateTime<Utc>) -> Result<(), sqlx::Error> {
		let budget_id = metadata_uuid(record, BUDGET_RESERVATION_METADATA_KEY);
		let stored = self.store(record, budget_id, finished_at).await?;
		if let Some(id) = budget_id {
			self.state.budget_ledger.settle(id, stored);
		}
		Ok(())
	}

	async fn store(&self, record: &CostRecord, budget_id: Option<Uuid>, finished_at: DateTime<Utc>) -> Result<Option<StoredUsage>, sqlx::Error> {
		let user_id = metadata_uuid(record, "oxide_user_id");
		let api_key_id = metadata_uuid(record, "oxide_api_key_id");
		let metadata_team_id = metadata_uuid(record, "oxide_team_id");
		if user_id.is_none() && (metadata_team_id.is_none() || api_key_id.is_none()) {
			return Ok(None);
		}
		let Some(model_id) = metadata_uuid(record, "oxide_model_id") else {
			return Ok(None);
		};
		let (provider_id, fallback_model_id) = match metadata_uuid(record, PROVIDER_ID_METADATA_KEY) {
			Some(provider_id) => (provider_id, record.model.as_str()),
			None => {
				let Some(model) = Model::find_by_id(&self.state.db, &model_id).await? else {
					return Ok(None);
				};
				(model.provider_id, record.model.as_str())
			}
		};
		let input_tokens = token_count(record.usage.input_tokens);
		let output_tokens = token_count(record.usage.output_tokens);
		let reasoning_tokens = token_count(record.usage.reasoning_tokens);
		let team_id = match (metadata_team_id, user_id.as_ref()) {
			(Some(team_id), _) => Some(team_id),
			(None, Some(user_id)) => Budget::primary_team_id(&self.state.db, user_id).await?,
			(None, None) => None,
		};
		let mut usage = UsageEventRecord {
			user_id: user_id.as_ref(),
			team_id,
			api_key_id,
			model_id: &model_id,
			preset_id: metadata_uuid(record, PRESET_METADATA_KEY),
			provider_id: &provider_id,
			request_type: record.metadata.get("oxide_request_type").map_or("gateway", String::as_str),
			input_tokens,
			output_tokens,
			reasoning_tokens,
			cost_total: Decimal::ZERO,
			guard_event_id: metadata_uuid(record, crate::types::GUARD_EVENT_METADATA_KEY),
		};
		usage.cost_total = Decimal::from_f64(record.cost.total).unwrap_or(Decimal::ZERO);
		let cost_total = usage.cost_total;
		if let Some(id) = budget_id {
			self.state.budget_ledger.reconcile(id, cost_total);
		}
		let xid = UsageEvent::record_in_transaction(&self.state.db, usage).await?;
		if let Err(error) = self.log_request(record, &usage, (model_id, fallback_model_id), finished_at).await {
			tracing::warn!(%error, "failed to record a gateway request log");
		}
		Ok(Some(StoredUsage { xid, team_id }))
	}

	/// Stores the request log of a gateway request, after its usage, so a failure here never stores the usage again.
	async fn log_request(
		&self,
		record: &CostRecord,
		usage: &UsageEventRecord<'_>,
		(model_id, fallback_model_id): (Uuid, &str),
		finished_at: DateTime<Utc>,
	) -> Result<(), sqlx::Error> {
		let request_id = metadata_uuid(record, REQUEST_ID_METADATA_KEY);
		if usage.api_key_id.is_none() || request_id.is_none() {
			return Ok(());
		}
		let (status, error_category) = request_outcome(record.finalization);
		let streaming = record.metadata.get(STREAMING_METADATA_KEY).is_some_and(|value| value == "true");
		RequestLog::record(
			&self.state.db,
			RequestLogRecord {
				user_id: usage.user_id.copied(),
				team_id: usage.team_id,
				api_key_id: usage.api_key_id,
				model_id: Some(model_id),
				public_model_id: record.metadata.get(PUBLIC_MODEL_METADATA_KEY).map_or(fallback_model_id, String::as_str),
				request_type: record.metadata.get("oxide_request_type").map_or("gateway", String::as_str),
				status,
				status_code: None,
				input_tokens: usage.input_tokens,
				output_tokens: usage.output_tokens,
				reasoning_tokens: usage.reasoning_tokens,
				cost_total: usage.cost_total,
				request_id,
				provider: Some(record.provider.as_str()),
				error_category,
				streaming,
				latency_ms: latency_ms(record, finished_at),
				finish_reason: record.finish_reason.map(FinishReason::as_str),
				time_to_first_token_ms: record
					.time_to_first_token
					.filter(|_| streaming)
					.map(|duration| i32::try_from(duration.as_millis()).unwrap_or(i32::MAX)),
				preset_id: metadata_uuid(record, PRESET_METADATA_KEY),
				gateway_model_id: metadata_uuid(record, crate::types::GATEWAY_MODEL_METADATA_KEY),
			},
		)
		.await?;
		if let (Some(request_id), Some(from)) = (request_id, metadata_uuid(record, ROUTED_FROM_METADATA_KEY))
			&& let Err(error) = RequestLog::mark_rerouted(&self.state.db, &request_id, &from).await
		{
			tracing::warn!(%error, %request_id, "failed to mark a rerouted request log");
		}
		Ok(())
	}
}

/// Managed asynchronous cost queue with retry and shutdown handling.
pub struct OxideCostQueue {
	limiter: GatewayLimiter,
	ledger: BudgetLedger,
	sender: mpsc::UnboundedSender<CostQueueMessage>,
	shutdown_started: AtomicBool,
	shutdown_complete: AtomicBool,
	shutdown_notify: Notify,
}

impl OxideCostQueue {
	/// Starts a cost queue that writes through the supplied application state.
	#[must_use]
	pub fn spawn(state: Arc<JobState>) -> Arc<Self> {
		let limiter = state.gateway_limiter.clone();
		let ledger = state.budget_ledger.clone();
		let (sender, mut receiver) = mpsc::unbounded_channel();
		let sink = OxideCostSink::new(state);
		tokio::spawn(async move {
			let mut messages = Vec::with_capacity(QUEUE_BATCH);
			let mut records = Vec::with_capacity(QUEUE_BATCH);
			while receiver.recv_many(&mut messages, QUEUE_BATCH).await > 0 {
				let mut shutdown = None;
				records.clear();
				drain_messages(&mut messages, &mut records, &mut shutdown);
				if shutdown.is_none() && records.len() < QUEUE_BATCH {
					let deadline = tokio::time::Instant::now() + BATCH_LINGER;
					while shutdown.is_none() && records.len() < QUEUE_BATCH {
						let remaining = QUEUE_BATCH - records.len();
						match tokio::time::timeout_at(deadline, receiver.recv_many(&mut messages, remaining)).await {
							Ok(0) | Err(_) => break,
							Ok(_) => drain_messages(&mut messages, &mut records, &mut shutdown),
						}
					}
				}
				sink.persist_batch(&records).await;
				records.clear();
				if let Some(completion) = shutdown {
					let _ = completion.send(());
					break;
				}
			}
		});
		Arc::new(Self {
			limiter,
			ledger,
			sender,
			shutdown_started: AtomicBool::new(false),
			shutdown_complete: AtomicBool::new(false),
			shutdown_notify: Notify::new(),
		})
	}

	/// Drains all queued cost operations and awaits the worker.
	#[allow(clippy::cognitive_complexity)]
	pub async fn shutdown(&self) {
		if !self.shutdown_started.swap(true, Ordering::AcqRel) {
			let (completion, completed) = oneshot::channel();
			if self.sender.send(CostQueueMessage::Shutdown(completion)).is_err() {
				tracing::error!("cost queue worker stopped before shutdown");
			}
			if completed.await.is_err() {
				tracing::error!("cost queue worker failed during shutdown");
			}
			self.shutdown_complete.store(true, Ordering::Release);
			self.shutdown_notify.notify_waiters();
			return;
		}
		while !self.shutdown_complete.load(Ordering::Acquire) {
			let notified = self.shutdown_notify.notified();
			if self.shutdown_complete.load(Ordering::Acquire) {
				break;
			}
			notified.await;
		}
	}

	fn queue_record(&self, record: CostRecord) {
		if let Some(id) = metadata_uuid(&record, BUDGET_RESERVATION_METADATA_KEY) {
			let actual = Decimal::from_f64(record.cost.total).unwrap_or(Decimal::ZERO);
			self.ledger.reconcile(id, actual);
		}
		if let Err(mpsc::error::SendError(CostQueueMessage::Record(record, _))) = self.sender.send(CostQueueMessage::Record(Box::new(record), Utc::now())) {
			tracing::error!(provider = record.provider, model = record.model, "asynchronous cost sink stopped before cost could be recorded");
		}
	}
}

impl CostSink for OxideCostQueue {
	fn terminal_usage(&self, _finalization: CostFinalization, metadata: &BTreeMap<String, String>, usage: &UsageBreakdown) {
		if let Some(id) = metadata.get(BUDGET_RESERVATION_METADATA_KEY).and_then(|value| Uuid::parse_str(value).ok()) {
			self.ledger.finalize(id);
		}
		if let Some(id) = metadata.get(RESERVATION_METADATA_KEY).and_then(|value| Uuid::parse_str(value).ok()) {
			self.limiter
				.reconcile(id, u64::from(usage.input_tokens) + u64::from(usage.output_tokens.max(usage.reasoning_tokens)));
		}
	}

	fn record(&self, provider: &str, model: &str, cost: &CostDetails, finalization: CostFinalization) {
		self.queue_record(CostRecord {
			provider: provider.to_string(),
			model: model.to_string(),
			cost: cost.clone(),
			finalization,
			metadata: BTreeMap::new(),
			usage: UsageBreakdown::default(),
			finish_reason: None,
			time_to_first_token: None,
			started_at: std::time::SystemTime::now(),
			service_tier: None,
		});
	}

	fn record_with_context(&self, record: &CostRecord) {
		self.queue_record(record.clone());
	}

	fn record_usage(&self, record: &CostRecord) {
		self.queue_record(record.clone());
	}
}

enum CostQueueMessage {
	Record(Box<CostRecord>, DateTime<Utc>),
	Shutdown(oneshot::Sender<()>),
}

fn drain_messages(
	messages: &mut Vec<CostQueueMessage>,
	records: &mut Vec<(Box<CostRecord>, DateTime<Utc>)>,
	shutdown: &mut Option<oneshot::Sender<()>>,
) {
	for message in messages.drain(..) {
		match message {
			CostQueueMessage::Record(record, finished_at) => records.push((record, finished_at)),
			CostQueueMessage::Shutdown(completion) => *shutdown = Some(completion),
		}
	}
}

fn metadata_uuid(record: &CostRecord, key: &str) -> Option<Uuid> {
	record.metadata.get(key).and_then(|value| Uuid::parse_str(value).ok())
}

fn token_count(tokens: u32) -> i32 {
	tokens.min(i32::MAX as u32) as i32
}

fn request_outcome(finalization: CostFinalization) -> (RequestLogStatus, Option<RequestLogErrorCategory>) {
	match finalization {
		CostFinalization::ProviderReported | CostFinalization::Done => (RequestLogStatus::Success, None),
		CostFinalization::Error => (RequestLogStatus::Error, Some(RequestLogErrorCategory::Upstream)),
		CostFinalization::EndOfStream | CostFinalization::Dropped => (RequestLogStatus::Error, Some(RequestLogErrorCategory::Interrupted)),
	}
}

fn latency_ms(record: &CostRecord, finished_at: DateTime<Utc>) -> Option<i32> {
	let started_at = record
		.metadata
		.get(STARTED_AT_METADATA_KEY)
		.and_then(|value| RequestLogContext::parse_started_at(value))?;
	Some(RequestLogContext::latency_between(started_at, finished_at))
}
