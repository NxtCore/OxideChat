use std::collections::HashMap;
use std::collections::hash_map::Entry;
use std::sync::LazyLock;
use std::time::Duration;
use tokio::sync::{mpsc, oneshot};
use tokio::time::Instant;

const MESSAGE_QUEUE: usize = 4096;
const EVICTION_INTERVAL: Duration = Duration::from_secs(60);

/// Fixed window applied to every pre-authentication rate limit.
pub const RATE_LIMIT_WINDOW: Duration = Duration::from_secs(60);

static GLOBAL: LazyLock<RateLimiter> = LazyLock::new(RateLimiter::spawn_global);
static AUTH_IP_LIMIT: LazyLock<u64> = LazyLock::new(|| env_limit("AUTH_RATE_LIMIT_PER_MINUTE", 20));
static GATEWAY_IP_LIMIT: LazyLock<u64> = LazyLock::new(|| env_limit("GATEWAY_PRE_AUTH_IP_LIMIT_PER_MINUTE", 120));
static GATEWAY_KEY_LIMIT: LazyLock<u64> = LazyLock::new(|| env_limit("GATEWAY_PRE_AUTH_KEY_LIMIT_PER_MINUTE", 60));

/// Process-wide limiter shared by the auth middleware and the gateway pre-auth check.
#[must_use]
pub fn global() -> &'static RateLimiter {
	&GLOBAL
}

/// Per-IP limit for `/api/v1/auth/login`, `/register`, `/setup` and the OAuth routes.
#[must_use]
pub fn auth_ip_limit() -> u64 {
	*AUTH_IP_LIMIT
}

/// Per-IP limit for gateway authentication attempts.
#[must_use]
pub fn gateway_ip_limit() -> u64 {
	*GATEWAY_IP_LIMIT
}

/// Per-token-prefix limit for failed gateway authentication attempts.
#[must_use]
pub fn gateway_key_limit() -> u64 {
	*GATEWAY_KEY_LIMIT
}

fn env_limit(name: &str, default: u64) -> u64 {
	std::env::var(name).ok().and_then(|value| value.parse().ok()).unwrap_or(default)
}

/// Fixed-window counter limiter whose state is owned by a single Tokio task.
#[derive(Clone, Debug)]
pub struct RateLimiter {
	requests: mpsc::Sender<Message>,
}

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
enum RateKey {
	GatewayIp(String),
	GatewayKey(String),
	Custom(String),
}

enum Message {
	Single {
		key: RateKey,
		limit: u64,
		window: Duration,
		count: bool,
		reply: oneshot::Sender<bool>,
	},
	Gateway {
		ip_key: Option<(RateKey, u64)>,
		key_check: Option<(RateKey, u64)>,
		window: Duration,
		reply: oneshot::Sender<bool>,
	},
}

struct Window {
	count: u64,
	reset_at: Instant,
}

#[derive(Default)]
struct Owner {
	windows: HashMap<RateKey, Window>,
}

impl RateLimiter {
	/// Spawns the single-owner worker on the current Tokio runtime.
	#[must_use]
	pub fn spawn() -> Self {
		let (requests, receiver) = mpsc::channel(MESSAGE_QUEUE);
		tokio::spawn(Owner::default().run(receiver));
		Self { requests }
	}

	#[cfg(test)]
	fn spawn_global() -> Self {
		let (requests, receiver) = mpsc::channel(MESSAGE_QUEUE);
		std::thread::spawn(move || match tokio::runtime::Builder::new_current_thread().enable_all().build() {
			Ok(runtime) => runtime.block_on(Owner::default().run(receiver)),
			Err(error) => tracing::error!(%error, "failed to start the rate limiter runtime"),
		});
		Self { requests }
	}

	#[cfg(not(test))]
	fn spawn_global() -> Self {
		Self::spawn()
	}

	/// Returns `true` when `key` is still below `limit` in its current fixed window.
	///
	/// A `limit` of `0` disables limiting for the key.
	#[must_use]
	pub async fn allow(&self, key: &str, limit: u64, window: Duration) -> bool {
		self.ask(key, limit, window, true).await
	}

	/// Returns `true` when `key` is still below `limit`, without counting this call.
	///
	/// Pair it with [`RateLimiter::allow`] to count only some outcomes, such as failed attempts.
	#[cfg(test)]
	#[must_use]
	pub async fn has_room(&self, key: &str, limit: u64, window: Duration) -> bool {
		self.ask(key, limit, window, false).await
	}

	/// Checks both the per-IP counter (counting this attempt) and the optional per-key-prefix counter (read-only)
	/// in a single actor roundtrip, skipping the actor entirely when both limits are disabled (`0`).
	#[must_use]
	pub async fn check_gateway(&self, ip: (&str, u64), key: Option<(&str, u64)>, window: Duration) -> bool {
		let (ip, ip_limit) = ip;
		let ip_key = (ip_limit > 0).then(|| (RateKey::GatewayIp(ip.to_owned()), ip_limit));
		let key_check = key.filter(|(_, limit)| *limit > 0).map(|(prefix, limit)| (RateKey::GatewayKey(prefix.to_owned()), limit));
		if ip_key.is_none() && key_check.is_none() {
			return true;
		}
		let (reply, response) = oneshot::channel();
		let message = Message::Gateway {
			ip_key,
			key_check,
			window,
			reply,
		};
		if self.requests.send(message).await.is_err() {
			tracing::error!("rate limiter actor stopped; allowing request");
			return true;
		}
		response.await.unwrap_or(true)
	}

	async fn ask(&self, key: &str, limit: u64, window: Duration, count: bool) -> bool {
		if limit == 0 {
			return true;
		}
		let rate_key = if let Some(prefix) = key.strip_prefix("gateway:key:") {
			RateKey::GatewayKey(prefix.to_owned())
		} else if let Some(ip) = key.strip_prefix("gateway:ip:") {
			RateKey::GatewayIp(ip.to_owned())
		} else {
			RateKey::Custom(key.to_owned())
		};
		let (reply, response) = oneshot::channel();
		let message = Message::Single {
			key: rate_key,
			limit,
			window,
			count,
			reply,
		};
		if self.requests.send(message).await.is_err() {
			tracing::error!("rate limiter actor stopped; allowing request");
			return true;
		}
		response.await.unwrap_or(true)
	}
}

impl Owner {
	async fn run(mut self, mut receiver: mpsc::Receiver<Message>) {
		let mut eviction = tokio::time::interval(EVICTION_INTERVAL);
		loop {
			tokio::select! {
				message = receiver.recv() => match message {
					Some(message) => self.check(message),
					None => break,
				},
				_ = eviction.tick() => self.evict(),
			}
		}
	}

	fn check(&mut self, message: Message) {
		let now = Instant::now();
		match message {
			Message::Single { key, limit, window, count, reply } => {
				let allowed = if count {
					self.allow_key(key, limit, window, now)
				} else {
					self.has_room_key(&key, limit, now)
				};
				let _ = reply.send(allowed);
			}
			Message::Gateway { ip_key, key_check, window, reply } => {
				let ip_allowed = ip_key.is_none_or(|(key, limit)| self.allow_key(key, limit, window, now));
				let key_allowed = key_check.is_none_or(|(key, limit)| self.has_room_key(&key, limit, now));
				let _ = reply.send(ip_allowed && key_allowed);
			}
		}
	}

	fn has_room_key(&self, key: &RateKey, limit: u64, now: Instant) -> bool {
		!self.windows.get(key).is_some_and(|window| now < window.reset_at && window.count >= limit)
	}

	fn allow_key(&mut self, key: RateKey, limit: u64, duration: Duration, now: Instant) -> bool {
		match self.windows.entry(key) {
			Entry::Occupied(mut entry) => {
				let window = entry.get_mut();
				if now >= window.reset_at {
					window.count = 1;
					window.reset_at = now + duration;
					true
				} else if window.count < limit {
					window.count += 1;
					true
				} else {
					false
				}
			}
			Entry::Vacant(entry) => {
				entry.insert(Window {
					count: 1,
					reset_at: now + duration,
				});
				true
			}
		}
	}

	fn evict(&mut self) {
		let now = Instant::now();
		self.windows.retain(|_, window| now < window.reset_at);
		if self.windows.capacity() > 256 && self.windows.len().saturating_mul(4) < self.windows.capacity() {
			self.windows.shrink_to_fit();
		}
	}
}
