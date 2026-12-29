use super::Budget;
use crate::types::BUDGET_RESERVATION_METADATA_KEY;
use crate::types::models::ModelPricing;
use chrono::{DateTime, Utc};
use rust_decimal::Decimal;
use sqlx::PgPool;
use std::collections::{HashMap, VecDeque};
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio::time::Instant;
use uuid::Uuid;

const ADMISSION_QUEUE: usize = 4096;
const SETTLED_WINDOW: Duration = Duration::from_secs(60);
const SETTLE_TIMEOUT: Duration = Duration::from_secs(300);
const EVICTION_INTERVAL: Duration = Duration::from_secs(60);
const SPEND_REFRESH_LEASE: Duration = Duration::from_secs(2);
const CACHED_SPEND_IDLE_EVICT: Duration = Duration::from_secs(300);
const MAX_CACHED_SPEND_SCOPES: usize = 4_096;
const SHRINK_MIN_CAPACITY: usize = 256;

// Request Types

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
/// Who a request is spending for; a missing user is a service-account key, which also carries its team.
pub struct BudgetSubject {
	pub user_id: Option<Uuid>,
	pub api_key_id: Option<Uuid>,
	pub service_team_id: Option<Uuid>,
}

impl BudgetSubject {
	#[must_use]
	/// A request made by a user without an API key, such as web chat.
	pub fn user(user_id: Uuid) -> Self {
		Self {
			user_id: Some(user_id),
			api_key_id: None,
			service_team_id: None,
		}
	}

	#[must_use]
	/// A request made by a user through one of their API keys.
	pub fn user_key(user_id: Uuid, api_key_id: Uuid) -> Self {
		Self {
			user_id: Some(user_id),
			api_key_id: Some(api_key_id),
			service_team_id: None,
		}
	}

	#[must_use]
	/// Only the budgets assigned to one key.
	pub fn key(api_key_id: Uuid) -> Self {
		Self {
			user_id: None,
			api_key_id: Some(api_key_id),
			service_team_id: None,
		}
	}

	#[must_use]
	/// A request made by a service-account key: its own budgets and its team's pooled budgets.
	pub fn service_key(team_id: Uuid, api_key_id: Uuid) -> Self {
		Self {
			user_id: None,
			api_key_id: Some(api_key_id),
			service_team_id: Some(team_id),
		}
	}
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
/// Conservative token bounds used to price a request before it runs.
pub struct TokenEstimate {
	pub input: u64,
	pub output: u64,
	pub units: UnitEstimate,
	/// The service tier the request asks for, priced instead of the standard rates when the model has one by that name.
	pub service_tier: Option<String>,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
/// Conservative non-text usage of a request, priced only by models that have a rate for it.
pub struct UnitEstimate {
	pub input_audio_tokens: u64,
	pub output_audio_tokens: u64,
	pub audio_seconds: u64,
	pub characters: u64,
	pub requests: u32,
	pub searches: u32,
	/// Document pages read by OCR.
	pub pages: u32,
	pub video: Option<VideoEstimate>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
/// The video a request asks for.
pub struct VideoEstimate {
	pub seconds: u32,
	/// Names or `WIDTHxHEIGHT`, as the client gave them; the price list knows every spelling, and the dearest one counts.
	pub resolutions: Vec<String>,
	pub audio: bool,
}

impl VideoEstimate {
	#[must_use]
	/// What the video is priced by at `rates`; `None` when they have no rate for one of its resolutions, which may be the
	/// one the server reads.
	pub fn usage(&self, rates: &omniference::catalog::OptionalRates) -> Option<omniference::catalog::VideoUsage> {
		let usages = self.resolutions.iter().map(|resolution| omniference::catalog::VideoUsage {
			seconds: f64::from(self.seconds),
			resolution: Some(resolution.clone()),
			audio: Some(self.audio),
		});
		let priced: Vec<_> = usages.map(|usage| Some((rates.video_second(&usage)?, usage))).collect::<Option<_>>()?;
		priced.into_iter().max_by(|(a, _), (b, _)| a.total_cmp(b)).map(|(_, usage)| usage)
	}
}

impl TokenEstimate {
	#[must_use]
	/// Text-only bounds without any per-unit usage.
	pub const fn text(input: u64, output: u64) -> Self {
		Self {
			input,
			output,
			units: UnitEstimate {
				input_audio_tokens: 0,
				output_audio_tokens: 0,
				audio_seconds: 0,
				characters: 0,
				requests: 0,
				searches: 0,
				pages: 0,
				video: None,
			},
			service_tier: None,
		}
	}

	#[must_use]
	/// These bounds priced at `service_tier`.
	pub fn on_tier(self, service_tier: Option<String>) -> Self {
		Self { service_tier, ..self }
	}

	#[must_use]
	/// This estimate of outputs of one token each, for outputs of `tokens`.
	pub fn with_output_of(self, tokens: u64) -> Self {
		Self { output: self.output.saturating_mul(tokens), ..self }
	}

	#[must_use]
	/// Conservative input tokens for a request body of the given size.
	pub fn input_for_bytes(bytes: u64) -> u64 {
		bytes.saturating_mul(2).saturating_add(1024)
	}

	#[must_use]
	/// Input and output tokens together.
	pub fn total(&self) -> u64 {
		self.input.saturating_add(self.output)
	}
}

#[derive(Clone, Copy, Debug)]
/// Estimated cost of one request for one subject.
pub struct BudgetRequest {
	pub subject: BudgetSubject,
	pub estimated_cost: Decimal,
	/// The reservation of an admitted request this one is made for, such as a guard check of a chat turn; that
	/// reservation does not count against this one.
	pub within: Option<Uuid>,
}

// Response Types

#[derive(Debug, Default)]
/// Outcome of a successful budget admission.
pub struct BudgetAdmission {
	pub reservation: Option<BudgetReservation>,
	pub warn: bool,
}

impl BudgetAdmission {
	/// The metadata entry that ties a request's usage to this reservation; `None` when nothing was reserved.
	#[must_use]
	pub fn metadata(&self) -> Option<(String, String)> {
		self.reservation.as_ref().map(|reservation| (BUDGET_RESERVATION_METADATA_KEY.to_string(), reservation.id.to_string()))
	}
}

/// Failures produced while admitting a request against budgets.
#[derive(Debug, thiserror::Error)]
pub enum BudgetError {
	/// A blocking budget has no remaining room.
	#[error("budget_exceeded")]
	Exceeded,
	/// The reservation owner is not running.
	#[error("budget_unavailable")]
	Unavailable,
	/// Budget or usage storage could not be queried.
	#[error(transparent)]
	Database(#[from] sqlx::Error),
}

// Internal Types

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
/// The spend a reservation competes for: one assignment, narrowed to a user when spend is per user.
pub struct BudgetScope {
	pub assignment_id: Uuid,
	pub user_id: Option<Uuid>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
/// What an exhausted budget does to a request.
pub enum BudgetAction {
	Block,
	Warn,
	Allow,
}

impl BudgetAction {
	#[must_use]
	/// Parses the stored `on_exceed` value; unknown values do not enforce anything.
	pub fn from_stored(value: &str) -> Self {
		match value {
			"block" => Self::Block,
			"warn" => Self::Warn,
			_ => Self::Allow,
		}
	}
}

#[derive(Clone, Copy, Debug)]
/// One effective budget with the spend already stored for it.
pub struct BudgetCheck {
	pub scope: BudgetScope,
	pub amount: Decimal,
	pub spent: Decimal,
	pub action: BudgetAction,
}

#[derive(Clone, Copy, Debug)]
/// Budget definition and current window used for cached hot-path admission.
pub struct BudgetCachedSpec {
	pub scope: BudgetScope,
	pub amount: Decimal,
	pub action: BudgetAction,
	pub window_start: DateTime<Utc>,
	pub rolling: bool,
	pub reset_cutoff: Option<DateTime<Utc>>,
}

#[derive(Clone, Copy, Debug)]
/// Loaded budget check paired with its window metadata for seeding the ledger spend cache.
pub struct BudgetSeed {
	pub check: BudgetCheck,
	pub window_start: DateTime<Utc>,
	pub rolling: bool,
	pub reset_cutoff: Option<DateTime<Utc>>,
	pub pooled_team: Option<Uuid>,
}

#[derive(Clone, Debug, Default)]
/// The transactions a spend query counted: every committed one below `xmax` that was not still `running` when it read.
pub struct SpendSnapshot {
	pub xmax: u64,
	pub running: Vec<u64>,
}

impl SpendSnapshot {
	#[must_use]
	/// Whether usage committed by transaction `xid` is already in the spend this snapshot read.
	pub fn counted(&self, xid: u64) -> bool {
		xid < self.xmax && !self.running.contains(&xid)
	}
}

#[derive(Clone, Copy, Debug)]
/// The usage row a settled reservation stored: the transaction that wrote it, its `created_at` and the team its spend counts for.
pub struct StoredUsage {
	pub xid: u64,
	pub created_at: DateTime<Utc>,
	pub team_id: Option<Uuid>,
}

struct SpendRead<'a> {
	snapshot: &'a SpendSnapshot,
	window_start: DateTime<Utc>,
	pooled_team: Option<Uuid>,
}

impl SpendRead<'_> {
	fn misses(&self, stored: Option<StoredUsage>) -> bool {
		stored.is_none_or(|stored| {
			!self.snapshot.counted(stored.xid) && stored.created_at >= self.window_start && self.pooled_team.is_none_or(|team| stored.team_id == Some(team))
		})
	}
}

#[derive(Clone, Copy, Debug)]
/// Inputs for a cached budget admission attempt.
pub struct CachedAdmitRequest {
	pub estimated_cost: Decimal,
	pub budget_epoch: u64,
	pub spend_ttl: Duration,
	pub within: Option<Uuid>,
}

#[derive(Clone, Debug)]
/// Inputs for admitting after loading fresh spend from storage.
pub struct SeedAdmitRequest {
	pub estimated_cost: Decimal,
	pub epoch: u64,
	pub budget_epoch: u64,
	pub within: Option<Uuid>,
	pub snapshot: SpendSnapshot,
}

#[derive(Clone, Debug)]
/// Channel handle for the process-local budget reservation owner.
pub struct BudgetLedger {
	admissions: mpsc::Sender<Admit>,
	control: mpsc::UnboundedSender<Control>,
	epoch: Arc<AtomicU64>,
	in_flight_loads: Arc<AtomicUsize>,
}

/// Keeps `settled` tracking active only while a database spend query is in flight.
pub struct BudgetLoadGuard {
	epoch: u64,
	in_flight: Arc<AtomicUsize>,
}

impl BudgetLoadGuard {
	#[must_use]
	/// Epoch captured before the database spend query started.
	pub fn epoch(&self) -> u64 {
		self.epoch
	}
}

impl Drop for BudgetLoadGuard {
	fn drop(&mut self) {
		self.in_flight.fetch_sub(1, Ordering::Release);
	}
}

#[derive(Debug)]
/// Refunds an unfinished reservation when dropped.
pub struct BudgetReservation {
	pub id: Uuid,
	control: mpsc::UnboundedSender<Control>,
}

impl Drop for BudgetReservation {
	fn drop(&mut self) {
		let _ = self.control.send(Control::Release(self.id));
	}
}

struct Admit {
	request: AdmitKind,
	reply: oneshot::Sender<Reply>,
}

enum AdmitKind {
	Direct(Pending),
	Cached {
		reservation: BudgetReservation,
		specs: Vec<BudgetCachedSpec>,
		request: CachedAdmitRequest,
	},
	Seeded {
		reservation: BudgetReservation,
		seeds: Vec<BudgetSeed>,
		request: SeedAdmitRequest,
	},
}

struct Pending {
	reservation: BudgetReservation,
	checks: Vec<BudgetCheck>,
	estimated_cost: Decimal,
	epoch: u64,
	within: Option<Uuid>,
}

enum Reply {
	Admitted(BudgetAdmission),
	Exceeded,
	NeedsLoad,
}

#[derive(Debug)]
enum Control {
	Release(Uuid),
	Finalize(Uuid),
	Reconcile(Uuid, Decimal),
	Settle(Uuid, u64, bool, Option<StoredUsage>),
	#[cfg(test)]
	Inspect(oneshot::Sender<BudgetStateCounts>),
	#[cfg(test)]
	InspectMemory(oneshot::Sender<BudgetMemoryCounts>),
}

#[cfg(test)]
#[derive(Debug, Eq, PartialEq)]
/// Sizes of the ledger's internal tables.
pub struct BudgetStateCounts {
	pub scopes: usize,
	pub reservations: usize,
}

#[cfg(test)]
#[derive(Debug, Eq, PartialEq)]
/// Sizes of the ledger's bounded cache and settled tracking tables.
pub struct BudgetMemoryCounts {
	pub settled_entries: usize,
	pub cached_spend: usize,
}

struct Record {
	scopes: Vec<BudgetScope>,
	amount: Decimal,
	finalized: Option<Instant>,
	reconciled: bool,
}

struct SettledEntry {
	epoch: u64,
	amount: Decimal,
	at: Instant,
	stored: Option<StoredUsage>,
}

struct CachedSpend {
	window_start: DateTime<Utc>,
	rolling: bool,
	reset_cutoff: Option<DateTime<Utc>>,
	spent: Decimal,
	loaded_at: Instant,
	budget_epoch: u64,
	refreshing_until: Option<Instant>,
	snapshot: SpendSnapshot,
	pooled_team: Option<Uuid>,
}

struct Owner {
	settled: HashMap<BudgetScope, VecDeque<SettledEntry>>,
	last_settled_epoch: u64,
	cached_spend: HashMap<BudgetScope, CachedSpend>,
	reserved: HashMap<BudgetScope, Decimal>,
	records: HashMap<Uuid, Record>,
}

impl BudgetLedger {
	#[must_use]
	/// Starts the single-owner worker on the current Tokio runtime.
	pub fn spawn() -> Self {
		let (admissions, receiver) = mpsc::channel(ADMISSION_QUEUE);
		let (control, controls) = mpsc::unbounded_channel();
		let epoch = Arc::new(AtomicU64::new(0));
		let in_flight_loads = Arc::new(AtomicUsize::new(0));
		let owner = Owner {
			settled: HashMap::new(),
			last_settled_epoch: 0,
			cached_spend: HashMap::new(),
			reserved: HashMap::new(),
			records: HashMap::new(),
		};
		tokio::spawn(owner.run(receiver, controls));
		Self {
			admissions,
			control,
			epoch,
			in_flight_loads,
		}
	}

	#[cfg(test)]
	pub fn unavailable() -> Self {
		let (admissions, _) = mpsc::channel(1);
		let (control, _) = mpsc::unbounded_channel();
		Self {
			admissions,
			control,
			epoch: Arc::default(),
			in_flight_loads: Arc::default(),
		}
	}

	#[cfg(test)]
	pub async fn state_counts(&self) -> Result<BudgetStateCounts, BudgetError> {
		let (reply, response) = oneshot::channel();
		self.control.send(Control::Inspect(reply)).map_err(|_| BudgetError::Unavailable)?;
		response.await.map_err(|_| BudgetError::Unavailable)
	}

	#[cfg(test)]
	pub async fn memory_counts(&self) -> Result<BudgetMemoryCounts, BudgetError> {
		let (reply, response) = oneshot::channel();
		self.control.send(Control::InspectMemory(reply)).map_err(|_| BudgetError::Unavailable)?;
		response.await.map_err(|_| BudgetError::Unavailable)
	}

	/// Admits one request against every budget effective for the subject and reserves its estimated cost.
	///
	/// Blocking budgets reject once stored spend plus in-flight reservations reaches their amount,
	/// so concurrent requests overshoot a hard limit by at most one estimate. Warning budgets set
	/// [`BudgetAdmission::warn`]. The reservation is refunded when dropped unless usage was reported.
	///
	/// # Errors
	/// Returns [`BudgetError::Exceeded`] when a blocking budget is exhausted, [`BudgetError::Unavailable`]
	/// when the reservation owner stopped, and a database error when budget status cannot be loaded.
	pub async fn reserve(&self, pool: &PgPool, request: BudgetRequest) -> Result<BudgetAdmission, BudgetError> {
		if self.admissions.is_closed() {
			return Err(BudgetError::Unavailable);
		}
		let load = self.start_load();
		let checks = Budget::checks(pool, request.subject).await?;
		if checks.is_empty() {
			return Ok(BudgetAdmission::default());
		}
		let reply = self.submit(checks, request.estimated_cost, load.epoch(), request.within).await?;
		drop(load);
		admitted(reply)
	}

	/// Prices the estimate for a model and reserves it; free models bypass budgets.
	///
	/// # Errors
	/// Returns the errors of [`BudgetLedger::reserve`] and a database error when pricing cannot be loaded.
	pub async fn reserve_for_model(&self, pool: &PgPool, subject: BudgetSubject, model_id: &Uuid, tokens: TokenEstimate) -> Result<BudgetAdmission, BudgetError> {
		self.reserve_for_model_within(pool, BudgetRequest { subject, estimated_cost: Decimal::ZERO, within: None }, model_id, tokens).await
	}

	/// [`BudgetLedger::reserve_for_model`] with the request's `within`; its `estimated_cost` is replaced by the model's price
	/// for `tokens`.
	///
	/// # Errors
	/// Returns the errors of [`BudgetLedger::reserve`] and a database error when pricing cannot be loaded.
	pub async fn reserve_for_model_within(&self, pool: &PgPool, request: BudgetRequest, model_id: &Uuid, tokens: TokenEstimate) -> Result<BudgetAdmission, BudgetError> {
		let Some(estimated_cost) = ModelPricing::charged_estimate(pool, model_id, tokens).await? else {
			return Ok(BudgetAdmission::default());
		};
		self.reserve(pool, BudgetRequest { estimated_cost, ..request }).await
	}

	#[must_use]
	/// Whether the ledger actor has stopped.
	pub fn is_closed(&self) -> bool {
		self.admissions.is_closed()
	}

	#[must_use]
	/// Marks the start of a database spend load and captures the current settle epoch.
	/// Keep the returned guard alive until the corresponding `admit_*` call returns.
	pub fn start_load(&self) -> BudgetLoadGuard {
		self.in_flight_loads.fetch_add(1, Ordering::SeqCst);
		let epoch = self.epoch.load(Ordering::SeqCst);
		BudgetLoadGuard {
			epoch,
			in_flight: Arc::clone(&self.in_flight_loads),
		}
	}

	#[cfg(test)]
	pub async fn admit_with_guard(&self, checks: Vec<BudgetCheck>, estimated_cost: Decimal, load: &BudgetLoadGuard) -> Result<BudgetAdmission, BudgetError> {
		admitted(self.submit(checks, estimated_cost, load.epoch(), None).await?)
	}

	#[cfg(test)]
	pub async fn admit_checks(&self, checks: Vec<BudgetCheck>, estimated_cost: Decimal) -> Result<BudgetAdmission, BudgetError> {
		let load = self.start_load();
		let admission = self.admit_with_guard(checks, estimated_cost, &load).await;
		drop(load);
		admission
	}

	/// Attempts to admit against cached per-scope spend in the ledger without querying the database.
	///
	/// Returns `Ok(None)` when any required scope is uncached, invalidated, rolled over, or selected
	/// for single-flight refresh.
	///
	/// # Errors
	/// Returns [`BudgetError::Exceeded`] or [`BudgetError::Unavailable`].
	pub async fn try_admit_cached(&self, specs: Vec<BudgetCachedSpec>, request: CachedAdmitRequest) -> Result<Option<BudgetAdmission>, BudgetError> {
		let reservation = BudgetReservation {
			id: Uuid::new_v4(),
			control: self.control.clone(),
		};
		let (reply, response) = oneshot::channel();
		let message = Admit {
			request: AdmitKind::Cached {
				reservation,
				specs,
				request,
			},
			reply,
		};
		self.admissions.send(message).await.map_err(|_| BudgetError::Unavailable)?;
		match response.await.map_err(|_| BudgetError::Unavailable)? {
			Reply::Admitted(admission) => Ok(Some(admission)),
			Reply::Exceeded => Err(BudgetError::Exceeded),
			Reply::NeedsLoad => Ok(None),
		}
	}

	/// Admits against freshly loaded budget checks and seeds the ledger's per-scope spend cache.
	///
	/// # Errors
	/// Returns [`BudgetError::Exceeded`] or [`BudgetError::Unavailable`].
	pub async fn admit_and_seed(&self, seeds: Vec<BudgetSeed>, request: SeedAdmitRequest) -> Result<BudgetAdmission, BudgetError> {
		let reservation = BudgetReservation {
			id: Uuid::new_v4(),
			control: self.control.clone(),
		};
		let (reply, response) = oneshot::channel();
		let message = Admit {
			request: AdmitKind::Seeded {
				reservation,
				seeds,
				request,
			},
			reply,
		};
		self.admissions.send(message).await.map_err(|_| BudgetError::Unavailable)?;
		admitted(response.await.map_err(|_| BudgetError::Unavailable)?)
	}


	/// Refunds a reservation before its guard drops, unless usage was already reported for it.
	pub fn release(&self, id: Uuid) {
		self.send(Control::Release(id));
	}

	/// Marks that usage for a reservation was reported, so dropping its guard no longer refunds it.
	pub fn finalize(&self, id: Uuid) {
		self.send(Control::Finalize(id));
	}

	/// Replaces the estimate with the actual cost once; later calls are ignored.
	pub fn reconcile(&self, id: Uuid, actual_cost: Decimal) {
		self.send(Control::Reconcile(id, actual_cost));
	}

	/// Drops a reservation after its usage was stored, where stored spend now counts instead.
	///
	/// `stored` names the usage row's transaction and team; `None` counts the cost wherever it was reserved.
	pub fn settle(&self, id: Uuid, stored: Option<StoredUsage>) {
		let epoch = self.epoch.fetch_add(1, Ordering::SeqCst) + 1;
		let track_settled = self.in_flight_loads.load(Ordering::SeqCst) > 0;
		self.send(Control::Settle(id, epoch, track_settled, stored));
	}

	fn send(&self, control: Control) {
		if self.control.send(control).is_err() {
			tracing::error!("budget ledger stopped before a reservation update");
		}
	}

	async fn submit(&self, checks: Vec<BudgetCheck>, estimated_cost: Decimal, epoch: u64, within: Option<Uuid>) -> Result<Reply, BudgetError> {
		let reservation = BudgetReservation {
			id: Uuid::new_v4(),
			control: self.control.clone(),
		};
		let (reply, response) = oneshot::channel();
		let message = Admit {
			request: AdmitKind::Direct(Pending {
				reservation,
				checks,
				estimated_cost,
				epoch,
				within,
			}),
			reply,
		};
		self.admissions.send(message).await.map_err(|_| BudgetError::Unavailable)?;
		response.await.map_err(|_| BudgetError::Unavailable)
	}
}

fn admitted(reply: Reply) -> Result<BudgetAdmission, BudgetError> {
	match reply {
		Reply::Admitted(admission) => Ok(admission),
		Reply::Exceeded => Err(BudgetError::Exceeded),
		Reply::NeedsLoad => Err(BudgetError::Unavailable),
	}
}

impl Owner {
	async fn run(mut self, mut admissions: mpsc::Receiver<Admit>, mut controls: mpsc::UnboundedReceiver<Control>) {
		let mut eviction = tokio::time::interval(EVICTION_INTERVAL);
		loop {
			tokio::select! {
				Some(control) = controls.recv() => self.control(control),
				message = admissions.recv() => match message {
					Some(message) => self.serve(message, &mut controls),
					None => break,
				},
				_ = eviction.tick() => self.evict(),
			}
		}
	}

	fn serve(&mut self, message: Admit, controls: &mut mpsc::UnboundedReceiver<Control>) {
		while let Ok(control) = controls.try_recv() {
			self.control(control);
		}
		let outcome = match message.request {
			AdmitKind::Direct(pending) => self.admit(pending),
			AdmitKind::Cached {
				reservation,
				specs,
				request,
			} => self.admit_cached(reservation, &specs, request),
			AdmitKind::Seeded {
				reservation,
				seeds,
				request,
			} => self.admit_seeded(reservation, seeds, request),
		};
		let _ = message.reply.send(outcome);
	}

	fn admit(&mut self, request: Pending) -> Reply {
		let Pending {
			reservation,
			checks,
			estimated_cost,
			epoch,
			within,
		} = request;
		let parent = within.and_then(|id| self.records.get(&id));
		let own = |scope: &BudgetScope| parent.filter(|record| record.scopes.contains(scope)).map_or(Decimal::ZERO, |record| record.amount);
		let snapshot = SpendSnapshot::default();
		let unread = SpendRead {
			snapshot: &snapshot,
			window_start: DateTime::<Utc>::MIN_UTC,
			pooled_team: None,
		};
		let mut warn = false;
		for check in &checks {
			if check.spent + self.reserved_for(&check.scope) - own(&check.scope) + self.settled_since(&check.scope, epoch, &unread) < check.amount {
				continue;
			}
			match check.action {
				BudgetAction::Block => return Reply::Exceeded,
				BudgetAction::Warn => warn = true,
				BudgetAction::Allow => {}
			}
		}
		let scopes: Vec<BudgetScope> = checks.iter().filter(|check| check.action != BudgetAction::Allow).map(|check| check.scope).collect();
		self.commit_reservation(reservation, scopes, estimated_cost, warn)
	}

	fn cached_specs_fresh(&mut self, specs: &[BudgetCachedSpec], request: CachedAdmitRequest) -> bool {
		let now = Instant::now();
		let refresh_after = request.spend_ttl / 2;
		for spec in specs {
			if spec.action == BudgetAction::Allow {
				continue;
			}
			let Some(entry) = self.cached_spend.get_mut(&spec.scope) else {
				return false;
			};
			let window_matches = if spec.rolling { entry.rolling && entry.reset_cutoff == spec.reset_cutoff } else { !entry.rolling && entry.window_start == spec.window_start };
			if entry.budget_epoch != request.budget_epoch || !window_matches {
				return false;
			}
			let age = now.saturating_duration_since(entry.loaded_at);
			if age >= request.spend_ttl {
				return false;
			}
			if age >= refresh_after && entry.refreshing_until.is_none_or(|until| now >= until) {
				entry.refreshing_until = Some(now + SPEND_REFRESH_LEASE);
				return false;
			}
		}
		true
	}

	fn admit_cached(&mut self, reservation: BudgetReservation, specs: &[BudgetCachedSpec], request: CachedAdmitRequest) -> Reply {
		if !self.cached_specs_fresh(specs, request) {
			return Reply::NeedsLoad;
		}
		let parent = request.within.and_then(|id| self.records.get(&id));
		let own = |scope: &BudgetScope| parent.filter(|record| record.scopes.contains(scope)).map_or(Decimal::ZERO, |record| record.amount);
		let mut warn = false;
		for spec in specs {
			if spec.action == BudgetAction::Allow {
				continue;
			}
			let spent = self.cached_spend.get(&spec.scope).map_or(Decimal::ZERO, |entry| entry.spent);
			if spent + self.reserved_for(&spec.scope) - own(&spec.scope) < spec.amount {
				continue;
			}
			match spec.action {
				BudgetAction::Block => return Reply::Exceeded,
				BudgetAction::Warn => warn = true,
				BudgetAction::Allow => {}
			}
		}
		let scopes: Vec<BudgetScope> = specs.iter().filter(|spec| spec.action != BudgetAction::Allow).map(|spec| spec.scope).collect();
		self.commit_reservation(reservation, scopes, request.estimated_cost, warn)
	}

	fn admit_seeded(&mut self, reservation: BudgetReservation, seeds: Vec<BudgetSeed>, request: SeedAdmitRequest) -> Reply {
		let now = Instant::now();
		let mut checks = Vec::with_capacity(seeds.len());
		for seed in seeds {
			let read = SpendRead {
				snapshot: &request.snapshot,
				window_start: seed.window_start,
				pooled_team: seed.pooled_team,
			};
			let settled = self.settled_since(&seed.check.scope, request.epoch, &read);
			let effective_spent = seed.check.spent + settled;
			if seed.check.action != BudgetAction::Allow {
				if self.cached_spend.len() >= MAX_CACHED_SPEND_SCOPES && !self.cached_spend.contains_key(&seed.check.scope) {
					self.trim_cached_spend(now);
				}
				self.cached_spend.insert(
					seed.check.scope,
					CachedSpend {
						window_start: seed.window_start,
						rolling: seed.rolling,
						reset_cutoff: seed.reset_cutoff,
						spent: effective_spent,
						loaded_at: now,
						budget_epoch: request.budget_epoch,
						refreshing_until: None,
						snapshot: request.snapshot.clone(),
						pooled_team: seed.pooled_team,
					},
				);
			}
			checks.push(BudgetCheck {
				spent: effective_spent,
				..seed.check
			});
		}
		let parent = request.within.and_then(|id| self.records.get(&id));
		let own = |scope: &BudgetScope| parent.filter(|record| record.scopes.contains(scope)).map_or(Decimal::ZERO, |record| record.amount);
		let mut warn = false;
		for check in &checks {
			if check.spent + self.reserved_for(&check.scope) - own(&check.scope) < check.amount {
				continue;
			}
			match check.action {
				BudgetAction::Block => return Reply::Exceeded,
				BudgetAction::Warn => warn = true,
				BudgetAction::Allow => {}
			}
		}
		let scopes: Vec<BudgetScope> = checks.iter().filter(|check| check.action != BudgetAction::Allow).map(|check| check.scope).collect();
		self.commit_reservation(reservation, scopes, request.estimated_cost, warn)
	}

	fn commit_reservation(&mut self, reservation: BudgetReservation, scopes: Vec<BudgetScope>, estimated_cost: Decimal, warn: bool) -> Reply {
		for scope in &scopes {
			*self.reserved.entry(*scope).or_default() += estimated_cost;
		}
		self.records.insert(
			reservation.id,
			Record {
				scopes,
				amount: estimated_cost,
				finalized: None,
				reconciled: false,
			},
		);
		Reply::Admitted(BudgetAdmission {
			reservation: Some(reservation),
			warn,
		})
	}

	fn settled_since(&self, scope: &BudgetScope, epoch: u64, read: &SpendRead<'_>) -> Decimal {
		if epoch >= self.last_settled_epoch {
			return Decimal::ZERO;
		}
		let Some(entries) = self.settled.get(scope) else {
			return Decimal::ZERO;
		};
		entries
			.iter()
			.filter(|entry| entry.epoch > epoch && read.misses(entry.stored))
			.map(|entry| entry.amount)
			.sum()
	}

	fn reserved_for(&self, scope: &BudgetScope) -> Decimal {
		self.reserved.get(scope).copied().unwrap_or(Decimal::ZERO)
	}

	fn control(&mut self, control: Control) {
		match control {
			Control::Release(id) => {
				if self.records.get(&id).is_some_and(|record| record.finalized.is_none()) {
					self.remove(id);
				}
			}
			Control::Finalize(id) => {
				if let Some(record) = self.records.get_mut(&id) {
					record.finalized.get_or_insert_with(Instant::now);
				}
			}
			Control::Reconcile(id, actual) => self.reconcile(id, actual),
			Control::Settle(id, epoch, track_settled, stored) => self.settle(id, epoch, track_settled, stored),
			#[cfg(test)]
			Control::Inspect(reply) => {
				let _ = reply.send(BudgetStateCounts {
					scopes: self.reserved.len(),
					reservations: self.records.len(),
				});
			}
			#[cfg(test)]
			Control::InspectMemory(reply) => {
				let settled_entries = self.settled.values().map(VecDeque::len).sum();
				let _ = reply.send(BudgetMemoryCounts {
					settled_entries,
					cached_spend: self.cached_spend.len(),
				});
			}
		}
	}

	fn reconcile(&mut self, id: Uuid, actual: Decimal) {
		let Some(record) = self.records.get_mut(&id).filter(|record| !record.reconciled) else {
			return;
		};
		let adjustment = actual - record.amount;
		for scope in &record.scopes {
			let reserved = self.reserved.entry(*scope).or_default();
			*reserved = (*reserved + adjustment).max(Decimal::ZERO);
		}
		record.amount = actual;
		record.reconciled = true;
		record.finalized.get_or_insert_with(Instant::now);
	}

	fn settle(&mut self, id: Uuid, epoch: u64, track_settled: bool, stored: Option<StoredUsage>) {
		self.last_settled_epoch = self.last_settled_epoch.max(epoch);
		let now = Instant::now();
		if let Some(record) = self.records.get(&id) {
			let amount = record.amount;
			for scope in &record.scopes {
				if let Some(cached) = self.cached_spend.get_mut(scope)
					&& (SpendRead {
						snapshot: &cached.snapshot,
						window_start: cached.window_start,
						pooled_team: cached.pooled_team,
					})
					.misses(stored)
				{
					cached.spent += amount;
				}
				if track_settled {
					let entries = self.settled.entry(*scope).or_default();
					while entries.front().is_some_and(|entry| now.saturating_duration_since(entry.at) >= SETTLED_WINDOW) {
						entries.pop_front();
					}
					entries.push_back(SettledEntry { epoch, amount, at: now, stored });
				}
			}
		}
		self.remove(id);
	}

	fn trim_cached_spend(&mut self, now: Instant) {
		self.cached_spend
			.retain(|_, entry| now.saturating_duration_since(entry.loaded_at) < CACHED_SPEND_IDLE_EVICT);
		if self.cached_spend.len() < MAX_CACHED_SPEND_SCOPES {
			return;
		}
		let mut ages: Vec<(BudgetScope, Instant)> = self.cached_spend.iter().map(|(scope, entry)| (*scope, entry.loaded_at)).collect();
		ages.sort_unstable_by_key(|(_, loaded_at)| *loaded_at);
		let drop_count = ages.len() / 4;
		for (scope, _) in ages.into_iter().take(drop_count) {
			self.cached_spend.remove(&scope);
		}
	}

	fn remove(&mut self, id: Uuid) {
		let Some(record) = self.records.remove(&id) else {
			return;
		};
		for scope in record.scopes {
			if let Some(reserved) = self.reserved.get_mut(&scope) {
				*reserved = (*reserved - record.amount).max(Decimal::ZERO);
				if reserved.is_zero() {
					self.reserved.remove(&scope);
				}
			}
		}
	}

	fn evict(&mut self) {
		let now = Instant::now();
		self.settled.retain(|_, entries| {
			while entries.front().is_some_and(|entry| now.saturating_duration_since(entry.at) >= SETTLED_WINDOW) {
				entries.pop_front();
			}
			if entries.capacity() > SHRINK_MIN_CAPACITY && entries.len().saturating_mul(4) < entries.capacity() {
				entries.shrink_to_fit();
			}
			!entries.is_empty()
		});
		self.cached_spend
			.retain(|_, entry| now.saturating_duration_since(entry.loaded_at) < CACHED_SPEND_IDLE_EVICT);
		let expired: Vec<Uuid> = self
			.records
			.iter()
			.filter(|(_, record)| record.finalized.is_some_and(|finalized| finalized.elapsed() >= SETTLE_TIMEOUT))
			.map(|(id, _)| *id)
			.collect();
		for id in expired {
			self.remove(id);
		}
		shrink_sparse_map(&mut self.settled);
		shrink_sparse_map(&mut self.cached_spend);
		shrink_sparse_map(&mut self.reserved);
		shrink_sparse_map(&mut self.records);
	}
}

fn shrink_sparse_map<K: Eq + std::hash::Hash, V>(map: &mut HashMap<K, V>) {
	if map.capacity() > SHRINK_MIN_CAPACITY && map.len().saturating_mul(4) < map.capacity() {
		map.shrink_to_fit();
	}
}
