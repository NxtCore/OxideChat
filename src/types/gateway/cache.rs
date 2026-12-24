use super::repository::ResolvedModel;
use super::{GatewayAuthContext, GatewayCredential, GatewayRatePolicy};
use crate::types::{BudgetSubject, CachedBudgetDef, GuardSource, GuardStage, GuardSubject};
use arc_swap::ArcSwap;
use std::borrow::Borrow;
use std::collections::HashMap;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, Hash, Hasher};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, LazyLock};
use std::time::{Duration, Instant};
use uuid::Uuid;

const DEFAULT_CACHE_TTL_MS: u64 = 5_000;
const SHARD_COUNT: usize = 64;
const MAX_SHARD_ENTRIES: usize = 64;
const TOUCH_INTERVAL_SECS: u64 = 60;

static PROCESS_START: LazyLock<Instant> = LazyLock::new(Instant::now);

static CREDENTIAL_EPOCH: AtomicU64 = AtomicU64::new(1);
static MODEL_EPOCH: AtomicU64 = AtomicU64::new(1);
static GUARD_EPOCH: AtomicU64 = AtomicU64::new(1);
static BUDGET_EPOCH: AtomicU64 = AtomicU64::new(1);
#[cfg(test)]
static ISOLATED_TEST_EPOCH: AtomicU64 = AtomicU64::new(1);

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

/// Invalidates cached budget definitions and spend immediately.
pub fn invalidate_budgets() {
	BUDGET_EPOCH.fetch_add(1, Ordering::Release);
}

/// Invalidates everything that depends on team membership or model access: credentials, models, budgets and guards.
pub fn invalidate_access() {
	invalidate_credentials();
	invalidate_models();
	invalidate_budgets();
	invalidate_guards();
}

/// Epochs to read before loading what is cached, so a fill that raced an invalidation is never served.
#[must_use]
pub fn credentials_epoch() -> u64 {
	CREDENTIAL_EPOCH.load(Ordering::Acquire)
}

#[must_use]
pub fn models_epoch() -> u64 {
	MODEL_EPOCH.load(Ordering::Acquire)
}

#[must_use]
pub fn guards_epoch() -> u64 {
	GUARD_EPOCH.load(Ordering::Acquire)
}

#[must_use]
pub fn budgets_epoch() -> u64 {
	BUDGET_EPOCH.load(Ordering::Acquire)
}

/// Pre-parsed credential and rate policy stored in [`GatewayCache`].
#[derive(Clone, Debug)]
pub struct CachedCredential {
	pub credential: GatewayCredential,
	pub policy: Arc<GatewayRatePolicy>,
}

struct Entry<V> {
	value: V,
	soft_expires_at: Instant,
	hard_expires_at: Instant,
	epoch: u64,
	refreshing: AtomicBool,
}

type Shard<K, V> = ArcSwap<HashMap<K, Arc<Entry<V>>>>;
type TouchShard = ArcSwap<HashMap<Uuid, Arc<AtomicU64>>>;

struct LockFreeMap<K, V> {
	shards: Box<[Shard<K, V>]>,
	hasher: RandomState,
	epoch: &'static AtomicU64,
}

impl<K, V> LockFreeMap<K, V>
where
	K: Eq + Hash + Clone,
	V: Clone,
{
	fn new(epoch: &'static AtomicU64) -> Self {
		let shards = (0..SHARD_COUNT)
			.map(|_| ArcSwap::from_pointee(HashMap::new()))
			.collect::<Vec<_>>()
			.into_boxed_slice();
		Self {
			shards,
			hasher: RandomState::new(),
			epoch,
		}
	}

	fn shard_for<Q: Hash + ?Sized>(&self, key: &Q) -> &Shard<K, V> {
		let index = (self.hasher.hash_one(key) as usize) & (SHARD_COUNT - 1);
		&self.shards[index]
	}

	fn get<Q>(&self, key: &Q, now: Instant) -> Option<V>
	where
		K: Borrow<Q>,
		Q: Eq + Hash + ?Sized,
	{
		let current_epoch = self.epoch.load(Ordering::Acquire);
		let guard = self.shard_for(key).load();
		let entry = guard.get(key)?;
		if entry.epoch != current_epoch || now >= entry.hard_expires_at {
			return None;
		}
		if now < entry.soft_expires_at {
			return Some(entry.value.clone());
		}
		if entry.refreshing.compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire).is_ok() {
			None
		} else {
			Some(entry.value.clone())
		}
	}

	fn insert(&self, key: K, value: V, epoch: u64, ttl: Duration) {
		self.insert_at(key, value, epoch, (Instant::now(), ttl));
	}

	fn insert_at(&self, key: K, value: V, epoch: u64, (now, ttl): (Instant, Duration)) {
		let current_epoch = self.epoch.load(Ordering::Acquire);
		if epoch != current_epoch {
			return;
		}
		let entry = Arc::new(Entry {
			value,
			soft_expires_at: now + ttl / 2,
			hard_expires_at: now + ttl,
			epoch,
			refreshing: AtomicBool::new(false),
		});
		self.shard_for(&key).rcu(|current| {
			let mut next = if current.len() >= MAX_SHARD_ENTRIES && !current.contains_key(&key) {
				prune_shard(current, current_epoch, now)
			} else {
				(**current).clone()
			};
			next.insert(key.clone(), Arc::clone(&entry));
			Arc::new(next)
		});
	}

	#[cfg(test)]
	fn len(&self) -> usize {
		self.shards.iter().map(|shard| shard.load().len()).sum()
	}
}

fn prune_shard<K, V>(current: &HashMap<K, Arc<Entry<V>>>, current_epoch: u64, now: Instant) -> HashMap<K, Arc<Entry<V>>>
where
	K: Eq + Hash + Clone,
{
	let mut live: Vec<(K, Arc<Entry<V>>)> = current
		.iter()
		.filter(|(_, entry)| entry.epoch == current_epoch && now < entry.hard_expires_at)
		.map(|(k, v)| (k.clone(), Arc::clone(v)))
		.collect();
	if live.len() >= MAX_SHARD_ENTRIES {
		live.sort_unstable_by_key(|(_, entry)| entry.soft_expires_at);
		let drop_count = live.len() / 2;
		live.drain(..drop_count);
	}
	live.into_iter().collect()
}

#[derive(Clone, Eq)]
struct ModelCacheKey {
	user_id: Option<Uuid>,
	team_id: Uuid,
	requested: String,
}

trait ModelKeyLookup {
	fn parts(&self) -> (Option<Uuid>, Uuid, &str);
}

impl ModelKeyLookup for ModelCacheKey {
	fn parts(&self) -> (Option<Uuid>, Uuid, &str) {
		(self.user_id, self.team_id, self.requested.as_str())
	}
}

impl PartialEq for ModelCacheKey {
	fn eq(&self, other: &Self) -> bool {
		self.parts() == other.parts()
	}
}

impl Hash for ModelCacheKey {
	fn hash<H: Hasher>(&self, state: &mut H) {
		self.parts().hash(state);
	}
}

struct ModelKeyRef<'a>(Option<Uuid>, Uuid, &'a str);

impl ModelKeyLookup for ModelKeyRef<'_> {
	fn parts(&self) -> (Option<Uuid>, Uuid, &str) {
		(self.0, self.1, self.2)
	}
}

impl<'a> Borrow<dyn ModelKeyLookup + 'a> for ModelCacheKey {
	fn borrow(&self) -> &(dyn ModelKeyLookup + 'a) {
		self
	}
}

impl PartialEq for dyn ModelKeyLookup + '_ {
	fn eq(&self, other: &Self) -> bool {
		self.parts() == other.parts()
	}
}

impl Eq for dyn ModelKeyLookup + '_ {}

impl Hash for dyn ModelKeyLookup + '_ {
	fn hash<H: Hasher>(&self, state: &mut H) {
		self.parts().hash(state);
	}
}

type GuardCacheKey = (GuardSource, GuardStage, Option<Uuid>, Option<Uuid>, Option<Uuid>, Option<Uuid>, Option<Uuid>);
type BudgetCacheKey = (Option<Uuid>, Option<Uuid>, Option<Uuid>);

/// Lock-free (`ArcSwap`) hot-path cache for gateway authentication, model resolution,
/// guard rule presence, and effective budget definitions.
///
/// Entries expire after `ttl` (default `GATEWAY_CACHE_TTL_MS` = 5000ms in production, 0ms in tests);
/// after half of it one caller reloads while the others keep the entry (sharded, lock-free, single-flight),
/// so no entry is served past `ttl`. Local mutations invalidate them at once via per-domain atomic epochs.
pub struct GatewayCache {
	ttl: Duration,
	credentials: LockFreeMap<Uuid, Option<Arc<CachedCredential>>>,
	models: LockFreeMap<ModelCacheKey, Arc<ResolvedModel>>,
	guards_empty: LockFreeMap<GuardCacheKey, bool>,
	budgets: LockFreeMap<BudgetCacheKey, Arc<Vec<CachedBudgetDef>>>,
	last_touched: Box<[TouchShard]>,
	touch_hasher: RandomState,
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
		let last_touched = (0..SHARD_COUNT)
			.map(|_| ArcSwap::from_pointee(HashMap::new()))
			.collect::<Vec<_>>()
			.into_boxed_slice();
		Self {
			ttl,
			credentials: LockFreeMap::new(&CREDENTIAL_EPOCH),
			models: LockFreeMap::new(&MODEL_EPOCH),
			guards_empty: LockFreeMap::new(&GUARD_EPOCH),
			budgets: LockFreeMap::new(&BUDGET_EPOCH),
			last_touched,
			touch_hasher: RandomState::new(),
		}
	}

	/// Builds a cache with an explicit TTL backed by an isolated test epoch that
	/// concurrent tests calling `invalidate_*` cannot disturb.
	#[cfg(test)]
	#[must_use]
	pub fn with_ttl_isolated(ttl: Duration) -> Self {
		let last_touched = (0..SHARD_COUNT)
			.map(|_| ArcSwap::from_pointee(HashMap::new()))
			.collect::<Vec<_>>()
			.into_boxed_slice();
		Self {
			ttl,
			credentials: LockFreeMap::new(&ISOLATED_TEST_EPOCH),
			models: LockFreeMap::new(&ISOLATED_TEST_EPOCH),
			guards_empty: LockFreeMap::new(&ISOLATED_TEST_EPOCH),
			budgets: LockFreeMap::new(&ISOLATED_TEST_EPOCH),
			last_touched,
			touch_hasher: RandomState::new(),
		}
	}

	#[cfg(test)]
	#[must_use]
	pub fn entry_counts(&self) -> (usize, usize, usize, usize, usize) {
		let touched = self.last_touched.iter().map(|shard| shard.load().len()).sum();
		(
			self.credentials.len(),
			self.models.len(),
			self.guards_empty.len(),
			self.budgets.len(),
			touched,
		)
	}

	#[must_use]
	pub fn is_enabled(&self) -> bool {
		!self.ttl.is_zero()
	}

	#[must_use]
	pub fn ttl(&self) -> Duration {
		self.ttl
	}

	#[must_use]
	pub fn get_credential(&self, key_id: &Uuid) -> Option<Option<Arc<CachedCredential>>> {
		if !self.is_enabled() {
			return None;
		}
		self.credentials.get(key_id, Instant::now())
	}

	pub fn put_credential(&self, key_id: Uuid, value: Option<Arc<CachedCredential>>, epoch: u64) {
		if self.is_enabled() {
			self.credentials.insert(key_id, value, epoch, self.ttl);
		}
	}

	/// Returns `true` for at most one caller per key every 60 seconds, preventing concurrent `last_used_at` updates.
	#[must_use]
	pub fn claim_key_touch(&self, key_id: Uuid) -> bool {
		let now_secs = PROCESS_START.elapsed().as_secs() + 1;
		let shard_idx = (self.touch_hasher.hash_one(key_id) as usize) & (SHARD_COUNT - 1);
		let shard = &self.last_touched[shard_idx];
		let slot = {
			let current = shard.load();
			if let Some(existing) = current.get(&key_id) {
				Arc::clone(existing)
			} else {
				let fresh = Arc::new(AtomicU64::new(0));
				shard.rcu(|map| {
					if map.contains_key(&key_id) {
						return Arc::clone(map);
					}
					let mut next = if map.len() >= MAX_SHARD_ENTRIES {
						prune_touch_shard(map, now_secs)
					} else {
						(**map).clone()
					};
					next.insert(key_id, Arc::clone(&fresh));
					Arc::new(next)
				});
				shard.load().get(&key_id).map_or(fresh, Arc::clone)
			}
		};
		let mut prev = slot.load(Ordering::Acquire);
		loop {
			if prev != 0 && now_secs < prev.saturating_add(TOUCH_INTERVAL_SECS) {
				return false;
			}
			match slot.compare_exchange(prev, now_secs, Ordering::AcqRel, Ordering::Acquire) {
				Ok(_) => return true,
				Err(actual) => prev = actual,
			}
		}
	}

	#[must_use]
	pub(crate) fn get_model(&self, context: &GatewayAuthContext, requested: &str) -> Option<Arc<ResolvedModel>> {
		if !self.is_enabled() {
			return None;
		}
		let key = ModelKeyRef(context.user_id, context.team_id, requested);
		self.models.get(&key as &dyn ModelKeyLookup, Instant::now())
	}

	pub(crate) fn put_model(&self, context: &GatewayAuthContext, requested: &str, model: Arc<ResolvedModel>, epoch: u64) {
		if self.is_enabled() {
			let key = ModelCacheKey {
				user_id: context.user_id,
				team_id: context.team_id,
				requested: requested.to_string(),
			};
			self.models.insert(key, model, epoch, self.ttl);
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

	pub fn set_guards_empty(&self, source: GuardSource, stage: GuardStage, subject: &GuardSubject, epoch: u64) {
		if self.is_enabled() {
			let key = (source, stage, subject.user_id, subject.team_id, subject.api_key_id, subject.model_id, subject.preset_id);
			self.guards_empty.insert(key, true, epoch, self.ttl);
		}
	}

	/// Returns cached effective budget definitions for `subject` when present and valid.
	#[must_use]
	pub fn get_budgets(&self, subject: BudgetSubject) -> Option<Arc<Vec<CachedBudgetDef>>> {
		if !self.is_enabled() {
			return None;
		}
		let key = (subject.user_id, subject.api_key_id, subject.service_team_id);
		self.budgets.get(&key, Instant::now())
	}

	/// Stores effective budget definitions for `subject`.
	pub fn put_budgets(&self, subject: BudgetSubject, defs: Arc<Vec<CachedBudgetDef>>, epoch: u64) {
		if self.is_enabled() {
			let key = (subject.user_id, subject.api_key_id, subject.service_team_id);
			self.budgets.insert(key, defs, epoch, self.ttl);
		}
	}

	/// Returns `true` when the subject is known to have no enabled budgets.
	#[cfg(test)]
	#[must_use]
	pub fn budgets_are_empty(&self, subject: BudgetSubject) -> bool {
		self.get_budgets(subject).is_some_and(|defs| defs.is_empty())
	}

	#[cfg(test)]
	pub fn set_budgets_empty(&self, subject: BudgetSubject, epoch: u64) {
		self.put_budgets(subject, Arc::new(Vec::new()), epoch);
	}

	#[cfg(test)]
	#[must_use]
	pub fn get_budgets_at(&self, subject: BudgetSubject, now: Instant) -> Option<Arc<Vec<CachedBudgetDef>>> {
		if !self.is_enabled() {
			return None;
		}
		let key = (subject.user_id, subject.api_key_id, subject.service_team_id);
		self.budgets.get(&key, now)
	}

	#[cfg(test)]
	pub fn set_budgets_empty_at(&self, subject: BudgetSubject, epoch: u64, now: Instant) {
		if self.is_enabled() {
			let key = (subject.user_id, subject.api_key_id, subject.service_team_id);
			self.budgets.insert_at(key, Arc::new(Vec::new()), epoch, (now, self.ttl));
		}
	}
}

fn prune_touch_shard(map: &HashMap<Uuid, Arc<AtomicU64>>, now_secs: u64) -> HashMap<Uuid, Arc<AtomicU64>> {
	let mut live: Vec<(Uuid, Arc<AtomicU64>, u64)> = map
		.iter()
		.filter_map(|(k, v)| {
			let last = v.load(Ordering::Relaxed);
			(last == 0 || now_secs < last.saturating_add(TOUCH_INTERVAL_SECS)).then(|| (*k, Arc::clone(v), last))
		})
		.collect();
	if live.len() >= MAX_SHARD_ENTRIES {
		live.sort_unstable_by_key(|(_, _, last)| *last);
		let drop_count = live.len() / 2;
		live.drain(..drop_count);
	}
	live.into_iter().map(|(k, v, _)| (k, v)).collect()
}
