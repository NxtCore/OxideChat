//! Jobs that finish after their request: the provider is polled until they do, and their usage is then recorded like
//! that of any request, under the request ID the client got.

use super::{ObjectKind, ProviderObject};
use crate::ai;
use crate::types::guard::budget_subject;
use crate::types::models::ModelPricing;
use crate::types::{
	BACKGROUND_METADATA_KEY, BUDGET_RESERVATION_METADATA_KEY, BudgetAdmission, BudgetRequest, GATEWAY_MODEL_METADATA_KEY, JobState, PRESET_METADATA_KEY, PUBLIC_MODEL_METADATA_KEY,
	REQUEST_ID_METADATA_KEY, RequestLog, RequestLogContext, RequestLogErrorCategory, RequestLogFailure, RequestLogOwner, RequestLogTrace, STARTED_AT_METADATA_KEY,
	STREAMING_METADATA_KEY, subject_of,
};
use axum::http::Method;
use chrono::{DateTime, Utc};
use omniference::adapters::InferenceError;
use omniference::types::{ProviderConfig, StoredCall, VideoJob};
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;
use sqlx::types::Json;
use arc_swap::ArcSwap;
use std::collections::{BTreeMap, HashSet};
use std::sync::{Arc, LazyLock};
use std::time::Duration;
use tokio::sync::oneshot;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tokio_util::task::TaskTracker;
use uuid::Uuid;

const FIRST_POLL: Duration = Duration::from_secs(2);
const SLOWEST_POLL: Duration = Duration::from_secs(30);
/// How long a provider may take to answer a poll.
const POLL_TIMEOUT: Duration = Duration::from_secs(60);
/// A provider that does not know a job yet may only be behind; one that still does not after this lost it.
const LOST_AFTER_SECONDS: i64 = 120;
/// Lets the process that still streams a job record it first: at a deployment the old one goes on beside the new one.
const RELAY_GRACE: Duration = Duration::from_secs(30);
/// Waits before an object that could not be stored is stored again.
const STORE_RETRIES: [Duration; 4] = [Duration::from_secs(1), Duration::from_secs(5), Duration::from_secs(30), Duration::from_secs(120)];
/// How often and in which steps a deletion waits for a stream to close its job.
const CLOSE_CHECKS: u32 = 10;
const CLOSE_CHECK: Duration = Duration::from_millis(200);
/// How long a shutdown waits for objects that are being stored.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(60);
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
	/// Set while a stream still relays the job and will record its usage, unless it breaks off. A job loaded with it after
	/// a restart may still be streamed by the process before.
	#[serde(default)]
	pub relayed: bool,
}

/// Held while a finished job is taken and its usage handed to the cost queue, which would be lost in between.
static RECORDS: LazyLock<TaskTracker> = LazyLock::new(TaskTracker::new);

/// What starts a job or stores an object, which would be lost for good if the server stopped in between.
static STORES: LazyLock<TaskTracker> = LazyLock::new(TaskTracker::new);
/// Cancelled at shutdown, when objects that could not be stored are tried again at once.
static CLOSING: LazyLock<CancellationToken> = LazyLock::new(CancellationToken::new);

pub(crate) type JobKey = (ObjectKind, String, Uuid);

/// The jobs this process watches or still streams, so that [`resume_jobs`] takes up only those nobody here does.
static WATCHED: LazyLock<ArcSwap<HashSet<JobKey>>> = LazyLock::new(ArcSwap::default);

/// Keeps a job in [`WATCHED`] while it lives.
pub(crate) struct Watched(JobKey);

impl Watched {
	/// `None` when the job is watched already.
	pub(crate) fn start(key: JobKey) -> Option<Self> {
		let before = WATCHED.rcu(|jobs| jobs.iter().cloned().chain([key.clone()]).collect::<HashSet<_>>());
		// Not `then_some`: a guard made for nothing would end the other one's watch when dropped.
		(!before.contains(&key)).then(|| Self(key))
	}
}

impl Drop for Watched {
	fn drop(&mut self) {
		WATCHED.rcu(|jobs| jobs.iter().filter(|key| **key != self.0).cloned().collect::<HashSet<_>>());
	}
}

/// The background responses being relayed that have no final status yet, by the ID [`Unfinished`] gave them.
static UNFINISHED: LazyLock<ArcSwap<HashSet<Uuid>>> = LazyLock::new(ArcSwap::default);

/// Keeps the cost queue from recording a background response while it lives: usage and cost named before a final status
/// are placeholders.
pub(super) struct Unfinished(Uuid);

impl Unfinished {
	/// Marks the request, whose metadata reaches the cost queue.
	pub(super) fn start(metadata: &mut BTreeMap<String, String>) -> Self {
		let id = Uuid::new_v4();
		metadata.insert(BACKGROUND_METADATA_KEY.to_owned(), id.to_string());
		UNFINISHED.rcu(|ids| ids.iter().copied().chain([id]).collect::<HashSet<_>>());
		Self(id)
	}

	/// Whether `metadata` is that of a background response without a final status.
	pub(super) fn marks(metadata: &BTreeMap<String, String>) -> bool {
		let id = metadata.get(BACKGROUND_METADATA_KEY).and_then(|value| Uuid::parse_str(value).ok());
		id.is_some_and(|id| UNFINISHED.load().contains(&id))
	}
}

impl Drop for Unfinished {
	fn drop(&mut self) {
		UNFINISHED.rcu(|ids| ids.iter().filter(|id| **id != self.0).copied().collect::<HashSet<_>>());
	}
}

/// Whether the usage a request reports is a placeholder, because its background response has not finished.
#[must_use]
pub fn is_placeholder(metadata: &BTreeMap<String, String>) -> bool {
	Unfinished::marks(metadata)
}

/// Waits for the objects still being stored, lets no further job be recorded and waits for those being recorded, before
/// the cost queue closes. The others stay open for [`resume_jobs`].
pub async fn close_job_records() {
	CLOSING.cancel();
	STORES.close();
	if tokio::time::timeout(CLOSE_TIMEOUT, STORES.wait()).await.is_err() {
		tracing::error!("stopped before every provider object was stored");
	}
	RECORDS.close();
	RECORDS.wait().await;
}

/// Runs what starts a job and stores it to its end, which a shutdown waits for.
pub fn spawn_store<T: Send + 'static>(start: impl Future<Output = T> + Send + 'static) -> JoinHandle<T> {
	STORES.spawn(start)
}

/// Waits before the next of [`STORE_RETRIES`], at a shutdown not at all; `false` when there is none left.
async fn wait_to_retry(waits: &mut impl Iterator<Item = Duration>) -> bool {
	let Some(wait) = waits.next() else { return false };
	tokio::select! {
		() = tokio::time::sleep(wait) => {}
		() = CLOSING.cancelled() => {}
	}
	true
}

impl ProviderJob {
	fn started_at(&self) -> DateTime<Utc> {
		self.metadata.get(STARTED_AT_METADATA_KEY).and_then(|value| RequestLogContext::parse_started_at(value)).unwrap_or_else(Utc::now)
	}

	/// Reserves the estimate, next to the reservation of the request that started the job while that still lives. The
	/// job already runs, so a budget that has no room left only means that nothing is held.
	pub async fn hold(&self, state: &JobState) -> BudgetAdmission {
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
	/// Stores the object for the key and starts to watch its job, in a task that outlives the request and tries again
	/// when the database fails. The answer comes after the first attempt. `held` is what [`ProviderJob::hold`] reserved
	/// before the request's own reservation ended; without it that is made up for at once. `new` is whether the provider
	/// just made it, see [`Self::claim`].
	pub fn keep(self, state: Arc<JobState>, api_key_id: Uuid, held: Option<BudgetAdmission>, new: bool) -> oneshot::Receiver<()> {
		let (first_attempt, attempted) = oneshot::channel();
		STORES.spawn(async move {
			let held = match (held, &self.job) {
				(None, Some(job)) => Some(job.hold(&state).await),
				(held, _) => held,
			};
			let mut first_attempt = Some(first_attempt);
			let mut waits = STORE_RETRIES.into_iter();
			loop {
				let stored = self.store(&state.db, &api_key_id, new).await;
				drop(first_attempt.take());
				if stored {
					break;
				}
				if !wait_to_retry(&mut waits).await {
					tracing::error!(object_id = %self.object_id, provider = %self.provider_name, "gave up on storing a provider object; a job's usage is not recorded");
					return;
				}
			}
			if self.job.is_some() {
				self.watch(state, held);
			}
		});
		attempted
	}

	/// Closes the job of a response whose usage the reply recorded; when it could not be stored, its owner is stored now.
	pub fn close(self, state: Arc<JobState>, api_key_id: Uuid) {
		STORES.spawn(async move {
			let mut waits = STORE_RETRIES.into_iter();
			loop {
				match self.take_job(&state.db).await {
					Ok(Some(_)) => return,
					Ok(None) => return drop(Self { job: None, ..self }.keep(state, api_key_id, None, false)),
					Err(error) => tracing::error!(%error, object_id = %self.object_id, "failed to close a background response"),
				}
				if !wait_to_retry(&mut waits).await {
					return;
				}
			}
		});
	}

	/// Whether the job has ended, with its usage recorded, before its object is deleted. A stream that just ended closes
	/// its job a moment after the client saw the end.
	pub async fn ends(self, state: Arc<JobState>) -> bool {
		if self.job.as_ref().is_some_and(|job| job.relayed) {
			for _ in 0..CLOSE_CHECKS {
				tokio::time::sleep(CLOSE_CHECK).await;
				if matches!(self.is_open(&state.db).await, Ok(false)) {
					return true;
				}
			}
			return false;
		}
		let settled = spawn_store(async move { self.settle(&state, None).await }).await;
		matches!(settled, Ok(Ok(JobProgress::Finished)))
	}

	/// Stores a new object once, also when the client leaves meanwhile.
	pub async fn store_once(self, state: Arc<JobState>, api_key_id: Uuid) {
		let stored = STORES.spawn(async move { self.store(&state.db, &api_key_id, true).await });
		if let Err(error) = stored.await {
			tracing::error!(%error, "storing a provider object panicked");
		}
	}

	async fn store(&self, pool: &PgPool, api_key_id: &Uuid, new: bool) -> bool {
		let job = self.job.as_ref().map(|Json(job)| job);
		let object = (self.kind, self.object_id.as_str());
		let stored = if new { Self::claim(pool, object, &self.provider_id, api_key_id, job).await } else { Self::insert(pool, object, &self.provider_id, api_key_id, job).await };
		stored
			.inspect_err(|error| tracing::error!(%error, object_id = %self.object_id, "failed to store a provider object"))
			.is_ok()
	}

	pub(super) fn key(&self) -> JobKey {
		(self.kind, self.object_id.clone(), self.provider_id)
	}

	/// Polls the job in the background until it finished, holding its estimate on the key's budgets, unless this process
	/// does so already.
	pub fn watch(self, state: Arc<JobState>, held: Option<BudgetAdmission>) {
		tokio::spawn(async move {
			let Some(job) = &self.job else { return };
			if !job.relayed
				&& let Err(error) = self.end_relay(&state.db).await {
				tracing::error!(%error, object_id = %self.object_id, "failed to mark a provider job as no longer relayed");
			}
			let Some(_watched) = Watched::start(self.key()) else { return };
			let held = match held {
				Some(held) => held,
				None => job.hold(&state).await,
			};
			let reservation = held.reservation.as_ref().map(|reservation| reservation.id);
			let mut wait = FIRST_POLL;
			loop {
				tokio::time::sleep(wait).await;
				// A deletion or the stream may have recorded it meanwhile, and then nothing is left to hold.
				if matches!(self.is_open(&state.db).await, Ok(false)) {
					return;
				}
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
			tracing::error!(object_id = %self.object_id, provider = %self.provider_name, "the provider of a job was deleted; its usage is not recorded");
			return Ok(JobProgress::Finished);
		};
		let finished = match self.read(&provider_name).await {
			Ok(object) if !is_finished(self.kind, &object) => return Ok(JobProgress::Running),
			Ok(object) => object,
			// The provider no longer has it, so nothing will ever say what it used.
			Err(InferenceError::Provider { http_status: Some(404), .. }) if Utc::now() - self.created_at > chrono::Duration::seconds(LOST_AFTER_SECONDS) => Value::Null,
			Err(error) => return Err(error.into()),
		};
		if self.job.as_ref().is_some_and(|job| job.relayed) {
			tokio::time::sleep(RELAY_GRACE).await;
		}
		let _recording = RECORDS.token();
		if RECORDS.is_closed() {
			return Ok(JobProgress::Running);
		}
		// Without it the usage could not be recorded, so the job stays open until it is registered again.
		let Some(provider) = ai::registered_provider(&provider_name).await else {
			anyhow::bail!("the provider is not registered");
		};
		let Some(mut job) = self.take_job(&state.db).await? else {
			return Ok(JobProgress::Finished);
		};
		match reservation {
			Some(id) => job.metadata.insert(BUDGET_RESERVATION_METADATA_KEY.to_string(), id.to_string()),
			None => job.metadata.remove(BUDGET_RESERVATION_METADATA_KEY),
		};
		if !Self::record(state, &provider, &job, &finished).await {
			self.log_unrecorded(state, &provider_name, (&job, &finished)).await;
		}
		Ok(JobProgress::Finished)
	}

	async fn log_unrecorded(&self, state: &JobState, provider_name: &str, (job, finished): (&ProviderJob, &Value)) {
		let (video, completed) = (job.created.is_some(), finished["status"] == "completed");
		if video && completed {
			tracing::error!(object_id = %self.object_id, provider = %provider_name, "a finished video could not be recorded; its usage is not billed");
		}
		if video || !completed {
			job.log_failure(state, provider_name).await;
		}
	}

	async fn read(&self, provider_name: &str) -> Result<Value, InferenceError> {
		let call = StoredCall {
			protocol: self.kind.protocol(),
			method: Method::GET,
			path: vec![self.object_id.clone()],
			query: None,
			body: None,
		};
		let answer = async { ai::get().stored(provider_name, call).await?.into_bytes().await };
		let body = tokio::time::timeout(POLL_TIMEOUT, answer)
			.await
			.map_err(|_| InferenceError::Upstream("the provider did not answer in time".to_owned()))??;
		serde_json::from_slice(&body).map_err(|error| InferenceError::Upstream(error.to_string()))
	}

	async fn record(state: &JobState, provider: &ProviderConfig, job: &ProviderJob, finished: &Value) -> bool {
		// Omniference takes a listed model's public name first, which may be another one's upstream ID.
		let listed = provider.endpoint.options.models.iter().flatten().find(|model| model.id == job.model);
		let model = listed.map_or(&job.model, |model| model.alias.as_ref().unwrap_or(&model.id));
		let engine = ai::get();
		let (service, started_at, metadata) = (engine.service(), job.started_at().into(), job.metadata.clone());
		match &job.created {
			Some(created) => match token_video(state, provider, job, finished).await {
				Some(finished) => service.record_response(provider, model, &finished, started_at, metadata).await,
				None => {
					let mut finished = finished.clone();
					// It was read by this ID; a proxy may name the job otherwise in its replies.
					if let Some(id) = finished.get_mut("id") {
						*id = Value::String(created.id.clone());
					}
					service.record_video(provider, model, (created, &finished), started_at, metadata).await
				}
			},
			None => service.record_response(provider, model, finished, started_at, metadata).await,
		}
	}
}

/// A completed video to be recorded by its tokens, with their counts named as in a response: its model has no other rate,
/// and the provider names no cost.
async fn token_video(state: &JobState, provider: &ProviderConfig, job: &ProviderJob, finished: &Value) -> Option<Value> {
	let costs = job.created.as_ref().is_some_and(|created| created.provider_cost.is_some_and(|cost| cost > 0.0));
	if finished["status"] != "completed" || costs || provider.endpoint.kind == omniference::types::ProviderKind::OpenRouter {
		return None;
	}
	let mut finished = with_token_usage(finished)?;
	if finished["service_tier"].is_null()
		&& let Some(tier) = job.created.as_ref().and_then(|created| [created.raw.get("service_tier"), created.requested.get("service_tier")].into_iter().flatten().find(|tier| tier.is_string()))
	{
		finished["service_tier"] = tier.clone();
	}
	let model_id = job.metadata.get("oxide_model_id").and_then(|value| Uuid::parse_str(value).ok())?;
	let in_tokens = ModelPricing::prices_videos_in_tokens(&state.db, &model_id).await;
	in_tokens.inspect_err(|error| tracing::error!(%error, "failed to read how a video is priced")).ok()?.then_some(finished)
}

/// The job with its token counts under the names a response has; `None` when it reports none.
pub(crate) fn with_token_usage(finished: &Value) -> Option<Value> {
	let count = |names: [&str; 2]| names.into_iter().find_map(|name| finished["usage"][name].as_u64());
	let input = count(["input_tokens", "prompt_tokens"]).unwrap_or(0);
	let total = || finished["usage"]["total_tokens"].as_u64().map(|total| total.saturating_sub(input));
	let output = count(["output_tokens", "completion_tokens"]).or_else(total)?;
	let mut finished = finished.clone();
	finished["usage"]["input_tokens"] = Value::from(input);
	finished["usage"]["output_tokens"] = Value::from(output);
	Some(finished)
}

/// Whether the provider is done with the response or video. One with a status nobody knows is taken to be running, since
/// a job given up too early is never billed.
#[must_use]
pub fn is_finished(kind: ObjectKind, object: &Value) -> bool {
	let status = object["status"].as_str();
	match kind {
		ObjectKind::Video => matches!(status, Some("completed" | "failed" | "cancelled" | "canceled" | "expired")),
		_ => matches!(status, Some("completed" | "failed" | "incomplete" | "cancelled")),
	}
}

/// Watches the open jobs nobody in this process does: those a restart interrupted, and those another process left behind
/// after this one had started, as at a deployment.
pub async fn resume_jobs(state: &Arc<JobState>) {
	match ProviderObject::unfinished(&state.db).await {
		Ok(objects) => objects.into_iter().for_each(|object| object.watch(Arc::clone(state), None)),
		Err(error) => tracing::error!(%error, "failed to load unfinished provider jobs"),
	}
}
