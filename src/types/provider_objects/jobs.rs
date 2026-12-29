//! Jobs that finish after their request: the provider is polled until they do, and their usage is then recorded like
//! that of any request, under the request ID the client got.

use super::{ObjectKind, ProviderObject};
use crate::ai;
use crate::types::guard::budget_subject;
use crate::types::{
	BUDGET_RESERVATION_METADATA_KEY, BudgetAdmission, BudgetRequest, GATEWAY_MODEL_METADATA_KEY, JobState, PRESET_METADATA_KEY, PUBLIC_MODEL_METADATA_KEY,
	REQUEST_ID_METADATA_KEY, RequestLog, RequestLogContext, RequestLogErrorCategory, RequestLogFailure, RequestLogOwner, RequestLogTrace, STARTED_AT_METADATA_KEY,
	STREAMING_METADATA_KEY, subject_of,
};
use axum::http::Method;
use chrono::{DateTime, Utc};
use omniference::adapters::InferenceError;
use omniference::types::{StoredCall, VideoJob};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tokio_util::task::TaskTracker;
use uuid::Uuid;

const FIRST_POLL: Duration = Duration::from_secs(2);
const SLOWEST_POLL: Duration = Duration::from_secs(30);
/// A job that has not finished by then is given up, unrecorded.
const GIVE_UP_AFTER_HOURS: i64 = 48;

/// What is needed to record a job once it finished, kept as JSON so a restart does not lose it.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ProviderJob {
	/// The upstream model ID it is priced by.
	pub model: String,
	/// The request's `oxide_*` metadata.
	pub metadata: BTreeMap<String, String>,
	/// Held on the key's budgets while the job runs.
	pub estimated_cost: Decimal,
	/// A video job as it was started; the finished one may not repeat its length or resolution.
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub created: Option<VideoJob>,
	/// Set while a stream still relays the job and will record its usage, unless it breaks off.
	#[serde(default)]
	pub relayed: bool,
}

/// Held while a finished job is taken and its usage handed to the cost queue, which would be lost in between.
static RECORDS: LazyLock<TaskTracker> = LazyLock::new(TaskTracker::new);

/// Lets no further job be recorded and waits for those being recorded, before the cost queue closes. The others stay
/// open for [`resume_jobs`].
pub async fn close_job_records() {
	RECORDS.close();
	RECORDS.wait().await;
}

impl ProviderJob {
	fn started_at(&self) -> DateTime<Utc> {
		self.metadata.get(STARTED_AT_METADATA_KEY).and_then(|value| RequestLogContext::parse_started_at(value)).unwrap_or_else(Utc::now)
	}

	/// Reserves the estimate, next to the reservation of the request that started the job while that still lives. The
	/// job already runs, so a budget that has no room left only means that nothing is held.
	async fn hold(&self, state: &JobState) -> BudgetAdmission {
		let Some(subject) = budget_subject(&subject_of(&self.metadata)) else {
			return BudgetAdmission::default();
		};
		let within = self.metadata.get(BUDGET_RESERVATION_METADATA_KEY).and_then(|value| Uuid::parse_str(value).ok());
		let request = BudgetRequest { subject, estimated_cost: self.estimated_cost, within };
		state.budget_ledger.reserve(&state.db, request).await.unwrap_or_default()
	}

	async fn log_failure(&self, state: &JobState, provider_name: &str) {
		let uuid = |key: &str| self.metadata.get(key).and_then(|value| Uuid::parse_str(value).ok());
		let (Some(request_id), Some(team_id), Some(api_key_id)) = (uuid(REQUEST_ID_METADATA_KEY), uuid("oxide_team_id"), uuid("oxide_api_key_id")) else {
			return;
		};
		let trace = RequestLogTrace {
			context: RequestLogContext {
				request_id,
				started_at: self.started_at(),
				session: None,
				cache_key: None,
			},
			owner: RequestLogOwner {
				user_id: uuid("oxide_user_id"),
				team_id,
				api_key_id,
			},
			request_type: self.metadata.get("oxide_request_type").map_or("gateway", String::as_str),
			public_model_id: self.metadata.get(PUBLIC_MODEL_METADATA_KEY).map_or("", String::as_str),
			model_id: uuid("oxide_model_id"),
			provider: Some(provider_name),
			streaming: self.metadata.get(STREAMING_METADATA_KEY).is_some_and(|value| value == "true"),
			preset_id: uuid(PRESET_METADATA_KEY),
			gateway_model_id: uuid(GATEWAY_MODEL_METADATA_KEY),
		};
		let failure = RequestLogFailure {
			category: RequestLogErrorCategory::Upstream,
			status_code: None,
		};
		RequestLog::log_failure(&state.db, &trace, failure).await;
	}
}

/// How a poll of a job went.
#[derive(Debug, PartialEq, Eq)]
pub enum JobProgress {
	Running,
	/// It finished and its usage is recorded.
	Finished,
}

impl ProviderObject {
	/// Polls the job in the background until it finished, holding its estimate on the key's budgets.
	pub fn watch(self, state: Arc<JobState>) {
		tokio::spawn(async move {
			let Some(job) = &self.job else { return };
			if let Err(error) = self.end_relay(&state.db).await {
				tracing::error!(%error, object_id = %self.object_id, "failed to mark a provider job as no longer relayed");
			}
			let held = job.hold(&state).await;
			let reservation = held.reservation.as_ref().map(|reservation| reservation.id);
			let mut wait = FIRST_POLL;
			loop {
				tokio::time::sleep(wait).await;
				match self.settle(&state, reservation).await {
					Ok(JobProgress::Finished) => return,
					Ok(JobProgress::Running) => {}
					Err(error) => tracing::warn!(%error, object_id = %self.object_id, provider = %self.provider_name, "failed to poll a provider job"),
				}
				if Utc::now() - self.created_at > chrono::Duration::hours(GIVE_UP_AFTER_HOURS) {
					tracing::error!(object_id = %self.object_id, provider = %self.provider_name, "gave up on a provider job; its usage is not recorded");
					if let Ok(Some(job)) = self.take_job(&state.db).await {
						job.log_failure(&state, &self.provider_name).await;
					}
					return;
				}
				wait = (wait * 3 / 2).min(SLOWEST_POLL);
			}
		});
	}

	/// Reads the job once and, when it finished, records its usage on the budget `reservation` held for it.
	///
	/// # Errors
	///
	/// Returns an error when the provider cannot be asked or the job cannot be taken; it is then still open.
	pub async fn settle(&self, state: &JobState, reservation: Option<Uuid>) -> anyhow::Result<JobProgress> {
		let Some(provider_name) = self.current_provider_name(&state.db).await? else {
			return Ok(JobProgress::Finished);
		};
		let finished = match self.read(&provider_name).await {
			Ok(object) if !is_finished(self.kind, &object) => return Ok(JobProgress::Running),
			Ok(object) => object,
			// The provider no longer has it, so nothing will ever say what it used.
			Err(InferenceError::Provider { http_status: Some(404), .. }) => Value::Null,
			Err(error) => return Err(error.into()),
		};
		let _recording = RECORDS.token();
		if RECORDS.is_closed() {
			return Ok(JobProgress::Running);
		}
		let Some(mut job) = self.take_job(&state.db).await? else {
			return Ok(JobProgress::Finished);
		};
		match reservation {
			Some(id) => job.metadata.insert(BUDGET_RESERVATION_METADATA_KEY.to_string(), id.to_string()),
			None => job.metadata.remove(BUDGET_RESERVATION_METADATA_KEY),
		};
		let recorded = Self::record(&provider_name, &job, &finished).await;
		if !recorded && job.created.is_some() && finished["status"] == "completed" {
			tracing::error!(object_id = %self.object_id, provider = %provider_name, "a finished video could not be recorded; its usage is not billed");
		}
		if !recorded && (job.created.is_some() || finished["status"] != "completed") {
			job.log_failure(state, &provider_name).await;
		}
		Ok(JobProgress::Finished)
	}

	async fn read(&self, provider_name: &str) -> Result<Value, InferenceError> {
		let call = StoredCall {
			protocol: self.kind.protocol(),
			method: Method::GET,
			path: vec![self.object_id.clone()],
			query: None,
			body: None,
		};
		let body = ai::get().stored(provider_name, call).await?.into_bytes().await?;
		serde_json::from_slice(&body).map_err(|error| InferenceError::Upstream(error.to_string()))
	}

	async fn record(provider_name: &str, job: &ProviderJob, finished: &Value) -> bool {
		let Some(provider) = ai::registered_provider(provider_name).await else {
			return false;
		};
		let engine = ai::get();
		let (service, started_at, metadata) = (engine.service(), job.started_at().into(), job.metadata.clone());
		match &job.created {
			Some(created) => service.record_video(&provider, &job.model, (created, finished), started_at, metadata).await,
			None => service.record_response(&provider, &job.model, finished, started_at, metadata).await,
		}
	}
}

/// Whether the provider is done with the response or video. A video with a status nobody knows is taken to be running,
/// since a job given up too early is never billed.
#[must_use]
pub fn is_finished(kind: ObjectKind, object: &Value) -> bool {
	let status = object["status"].as_str();
	match kind {
		ObjectKind::Video => matches!(status, Some("completed" | "failed" | "cancelled" | "canceled" | "expired")),
		_ => !matches!(status, Some("queued" | "in_progress")),
	}
}

/// Goes on watching the jobs a restart interrupted.
pub async fn resume_jobs(state: &Arc<JobState>) {
	match ProviderObject::unfinished(&state.db).await {
		Ok(objects) => objects.into_iter().for_each(|object| object.watch(Arc::clone(state))),
		Err(error) => tracing::error!(%error, "failed to load unfinished provider jobs"),
	}
}
