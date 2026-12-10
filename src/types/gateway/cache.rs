use super::repository::ResolvedModel;
use super::{GatewayCredential, GatewayRatePolicy};
use crate::types::{BudgetSubject, GuardSource, GuardStage, GuardSubject};
use arc_swap::ArcSwap;
use std::collections::HashMap;
use std::hash::Hash;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use uuid::Uuid;

const DEFAULT_CACHE_TTL_MS: u64 = 5_000;
const MAX_CACHE_ENTRIES: usize = 4_096;

static CREDENTIAL_EPOCH: AtomicU64 = AtomicU64::new(1);
static MODEL_EPOCH: AtomicU64 = AtomicU64::new(1);
static GUARD_EPOCH: AtomicU64 = AtomicU64::new(1);
static BUDGET_EPOCH: AtomicU64 = AtomicU64::new(1);

/// Invalidates all cached gateway API key credentials and rate policies immediately.
pub fn invalidate_credentials() {
	CREDENTIAL_EPOCH.fetch_add(1, Ordering::Release);
}

/// Invalidates all cached gateway model resolutions immediately.
pub fn invalidate_models() {
	MODEL_EPOCH.fetch_add(1, Ordering::Release);
}

/// Invalidates cached guard rule presence immediately.
pub fn invalidate_guards() {
	GUARD_EPOCH.fetch_add(1, Ordering::Release);
}

/// Invalidates cached empty-budget checks immediately.
pub fn invalidate_budgets() {
	BUDGET_EPOCH.fetch_add(1, Ordering::Release);
}

/// Pre-parsed credential and rate policy stored in [`GatewayCache`].
#[derive(Clone, Debug)]
pub struct CachedCredential {
	pub credential: GatewayCredential,
	pub policy: Arc<GatewayRatePolicy>,
}

#[derive(Clone)]
struct Entry<V> {
	value: V,
	expires_at: Instant,
	epoch: u64,
}

struct LockFreeMap<K, V> {
	inner: ArcSwap<HashMap<K, Entry<V>>>,
	epoch: &'static AtomicU64,
}

impl<K, V> LockFreeMap<K, V>
where
	K: Eq + Hash + Clone,
	V: Clone,
{
	fn new(epoch: &'static AtomicU64) -> Self {
		Self {
			inner: ArcSwap::from_pointee(HashMap::new()),
			epoch,
		}
	}

	fn get(&self, key: &K, now: Instant) -> Option<V> {
		let current_epoch = self.epoch.load(Ordering::Acquire);
		let guard = self.inner.load();
		let entry = guard.get(key)?;
		if entry.epoch == current_epoch && now < entry.expires_at {
			Some(entry.value.clone())
		} else {
			None
		}
	}

	fn insert(&self, key: K, value: V, ttl: Duration, now: Instant) {
		let current_epoch = self.epoch.load(Ordering::Acquire);
		let expires_at = now + ttl;
		self.inner.rcu(|current| {
			let mut next = if current.len() >= MAX_CACHE_ENTRIES {
				current
					.iter()
					.filter(|(_, entry)| entry.epoch == current_epoch && now < entry.expires_at)
					.map(|(k, v)| (k.clone(), v.clone()))
					.collect()
			} else {
				(**current).clone()
			};
			if next.len() >= MAX_CACHE_ENTRIES {
				next.clear();
			}
			next.insert(
				key.clone(),
				Entry {
					value: value.clone(),
					expires_at,
					epoch: current_epoch,
				},
			);
			Arc::new(next)
		});
	}
}

type ModelCacheKey = (Option<Uuid>, Uuid, String);
type GuardCacheKey = (GuardSource, GuardStage, Option<Uuid>, Option<Uuid>, Option<Uuid>, Option<Uuid>, Option<Uuid>);
type BudgetCacheKey = (Option<Uuid>, Option<Uuid>, Option<Uuid>);

/// Lock-free (`ArcSwap`) hot-path cache for gateway authentication, model resolution,
/// guard rule presence, and empty-budget fast paths.
///
/// Entries expire after `ttl` (default `GATEWAY_CACHE_TTL_MS` = 5000ms in production, 0ms in tests)
/// and are invalidated immediately on local mutations via per-domain atomic epochs.
pub struct GatewayCache {
	ttl: Duration,
	credentials: LockFreeMap<Uuid, Option<CachedCredential>>,
	models: LockFreeMap<ModelCacheKey, ResolvedModel>,
	guards_empty: LockFreeMap<GuardCacheKey, bool>,
	budgets_empty: LockFreeMap<BudgetCacheKey, bool>,
}

impl std::fmt::Debug for GatewayCache {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("GatewayCache").field("ttl", &self.ttl).finish()
	}
}

impl Default for GatewayCache {
	fn default() -> Self {
		Self::from_env()
	}
}

impl GatewayCache {
	/// Builds a cache configured from `GATEWAY_CACHE_TTL_MS` (default 5000ms; 0ms in unit tests unless set).
	#[must_use]
	pub fn from_env() -> Self {
		let default_ms = if cfg!(test) { 0 } else { DEFAULT_CACHE_TTL_MS };
		let ttl_ms = std::env::var("GATEWAY_CACHE_TTL_MS")
			.ok()
			.and_then(|value| value.parse::<u64>().ok())
			.unwrap_or(default_ms);
		Self::with_ttl(Duration::from_millis(ttl_ms))
	}

	/// Builds a cache with an explicit TTL (`Duration::ZERO` disables caching).
	#[must_use]
	pub fn with_ttl(ttl: Duration) -> Self {
		Self {
			ttl,
			credentials: LockFreeMap::new(&CREDENTIAL_EPOCH),
			models: LockFreeMap::new(&MODEL_EPOCH),
			guards_empty: LockFreeMap::new(&GUARD_EPOCH),
			budgets_empty: LockFreeMap::new(&BUDGET_EPOCH),
		}
	}

	#[must_use]
	pub fn is_enabled(&self) -> bool {
		!self.ttl.is_zero()
	}

	#[must_use]
	pub fn get_credential(&self, key_id: &Uuid) -> Option<Option<CachedCredential>> {
		if !self.is_enabled() {
			return None;
		}
		self.credentials.get(key_id, Instant::now())
	}

	pub fn put_credential(&self, key_id: Uuid, value: Option<CachedCredential>) {
		if self.is_enabled() {
			self.credentials.insert(key_id, value, self.ttl, Instant::now());
		}
	}

	#[must_use]
	pub(crate) fn get_model(&self, user_id: Option<Uuid>, team_id: Uuid, requested: &str) -> Option<ResolvedModel> {
		if !self.is_enabled() {
			return None;
		}
		let key = (user_id, team_id, requested.to_ascii_lowercase());
		self.models.get(&key, Instant::now())
	}

	pub(crate) fn put_model(&self, user_id: Option<Uuid>, team_id: Uuid, requested: &str, model: ResolvedModel) {
		if self.is_enabled() {
			let key = (user_id, team_id, requested.to_ascii_lowercase());
			self.models.insert(key, model, self.ttl, Instant::now());
		}
	}

	/// Returns `true` when no enabled guard rules apply to `(source, stage, subject)`.
	#[must_use]
	pub fn guards_are_empty(&self, source: GuardSource, stage: GuardStage, subject: &GuardSubject) -> bool {
		if !self.is_enabled() {
			return false;
		}
		let key = (source, stage, subject.user_id, subject.team_id, subject.api_key_id, subject.model_id, subject.preset_id);
		self.guards_empty.get(&key, Instant::now()).unwrap_or(false)
	}

	pub fn set_guards_empty(&self, source: GuardSource, stage: GuardStage, subject: &GuardSubject, empty: bool) {
		if self.is_enabled() {
			let key = (source, stage, subject.user_id, subject.team_id, subject.api_key_id, subject.model_id, subject.preset_id);
			self.guards_empty.insert(key, empty, self.ttl, Instant::now());
		}
	}

	/// Returns `true` when the subject is known to have no enabled budgets.
	#[must_use]
	pub fn budgets_are_empty(&self, subject: BudgetSubject) -> bool {
		if !self.is_enabled() {
			return false;
		}
		let key = (subject.user_id, subject.api_key_id, subject.service_team_id);
		self.budgets_empty.get(&key, Instant::now()).unwrap_or(false)
	}

	pub fn set_budgets_empty(&self, subject: BudgetSubject, empty: bool) {
		if self.is_enabled() {
			let key = (subject.user_id, subject.api_key_id, subject.service_team_id);
			self.budgets_empty.insert(key, empty, self.ttl, Instant::now());
		}
	}
}
