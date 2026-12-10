//! Shared application state.

use crate::types::{BudgetLedger, GatewayCache, GatewayLimiter};
use crate::utils::login_limit::LoginRateLimiter;
use crate::utils::tools::McpConnectionPool;
use arc_swap::ArcSwap;
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, OnceLock};
use tokio::sync::{mpsc, oneshot};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

/// Per-request context populated by the request middleware.
///
/// Additional request-derived values can be added here without changing every
/// handler's extractor type.
#[derive(Clone, Debug)]
pub struct RequestContext {
	pub user: Option<crate::types::User>,
}

type PendingKey = (Uuid, String);

enum PendingCommand {
	Register(PendingKey, oneshot::Sender<serde_json::Value>),
	Resolve(PendingKey, serde_json::Value, oneshot::Sender<bool>),
	Remove(PendingKey),
}

async fn run_pending(mut commands: mpsc::UnboundedReceiver<PendingCommand>) {
	let mut senders: HashMap<PendingKey, oneshot::Sender<serde_json::Value>> = HashMap::new();
	while let Some(command) = commands.recv().await {
		match command {
			PendingCommand::Register(key, tx) => {
				senders.insert(key, tx);
			}
			PendingCommand::Resolve(key, result, reply) => {
				let delivered = senders.remove(&key).is_some_and(|tx| tx.send(result).is_ok());
				let _ = reply.send(delivered);
			}
			PendingCommand::Remove(key) => {
				senders.remove(&key);
			}
		}
	}
}

/// A registered client tool call; dropping it before the result arrives removes the registration.
pub struct PendingCall {
	rx: oneshot::Receiver<serde_json::Value>,
	commands: mpsc::UnboundedSender<PendingCommand>,
	call_id: String,
	user_id: Uuid,
}

impl PendingCall {
	/// Waits for the client result, returning `None` when the timeout passes or the call is cancelled.
	pub async fn wait(&mut self, timeout: std::time::Duration) -> Option<serde_json::Value> {
		tokio::time::timeout(timeout, &mut self.rx).await.ok()?.ok()
	}
}

impl Drop for PendingCall {
	fn drop(&mut self) {
		if !matches!(self.rx.try_recv(), Err(oneshot::error::TryRecvError::Empty)) {
			return;
		}
		let _ = self.commands.send(PendingCommand::Remove((self.user_id, std::mem::take(&mut self.call_id))));
	}
}

/// Holds pending client-side tool calls keyed by call ID.
///
/// When the streaming loop needs the user's browser to execute a local MCP
/// tool call, it registers a oneshot channel here before it emits a
/// `ClientToolCall` SSE event. The client executes the tool, POSTs the result
/// to the submit endpoint, and `resolve` sends it through the channel so the
/// loop can continue. One Tokio actor owns the registrations; it starts with the first `register`.
#[derive(Clone, Default)]
pub struct ClientToolPending(Arc<OnceLock<mpsc::UnboundedSender<PendingCommand>>>);

impl std::fmt::Debug for ClientToolPending {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("ClientToolPending").finish()
	}
}

impl ClientToolPending {
	#[must_use]
	pub fn new() -> Self {
		Self::default()
	}

	/// Register a pending call and return the handle the streaming loop waits on.
	///
	/// Dropping the handle before a result arrives removes the registration.
	pub async fn register(&self, call_id: String, user_id: Uuid) -> PendingCall {
		let (tx, rx) = oneshot::channel();
		let commands = self
			.0
			.get_or_init(|| {
				let (commands, receiver) = mpsc::unbounded_channel();
				tokio::spawn(run_pending(receiver));
				commands
			})
			.clone();
		let _ = commands.send(PendingCommand::Register((user_id, call_id.clone()), tx));
		PendingCall {
			rx,
			commands,
			call_id,
			user_id,
		}
	}

	/// Deliver a result from the client. Returns `true` if the call was found and delivered.
	pub async fn resolve(&self, call_id: &str, user_id: Uuid, result: serde_json::Value) -> bool {
		let Some(commands) = self.0.get() else {
			return false;
		};
		let (reply, answer) = oneshot::channel();
		if commands.send(PendingCommand::Resolve((user_id, call_id.to_string()), result, reply)).is_err() {
			return false;
		}
		answer.await.unwrap_or(false)
	}
}

type TurnEntries = HashMap<Uuid, (Uuid, CancellationToken)>;

/// The chat turns streaming right now, by chat ID, with the token that stops each one.
#[derive(Clone, Default)]
pub struct RunningTurns(Arc<ArcSwap<TurnEntries>>);

impl std::fmt::Debug for RunningTurns {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("RunningTurns").finish()
	}
}

/// A registered turn; dropping it removes the registration, unless a later turn of the same chat replaced it.
pub struct RunningTurn {
	turns: RunningTurns,
	chat_id: Uuid,
	turn_id: Uuid,
}

impl Drop for RunningTurn {
	fn drop(&mut self) {
		let (chat_id, turn_id) = (self.chat_id, self.turn_id);
		self.turns.0.rcu(|map| {
			if !map.get(&chat_id).is_some_and(|(id, _)| *id == turn_id) {
				return Arc::clone(map);
			}
			let mut next = TurnEntries::clone(map);
			next.remove(&chat_id);
			Arc::new(next)
		});
	}
}

impl RunningTurns {
	/// Registers a turn of `chat_id` that `token` stops. An `exclusive` turn is refused with `None` while another
	/// turn of the chat runs; otherwise it replaces that one's registration.
	#[must_use]
	pub fn start(&self, chat_id: Uuid, token: &CancellationToken, exclusive: bool) -> Option<RunningTurn> {
		let turn_id = Uuid::new_v4();
		let mut refused = false;
		self.0.rcu(|map| {
			refused = exclusive && map.contains_key(&chat_id);
			if refused {
				return Arc::clone(map);
			}
			let mut next = TurnEntries::clone(map);
			next.insert(chat_id, (turn_id, token.clone()));
			Arc::new(next)
		});
		(!refused).then(|| RunningTurn { turns: self.clone(), chat_id, turn_id })
	}

	/// Stops the running turn of `chat_id`; `false` when none runs.
	#[must_use]
	pub fn stop(&self, chat_id: &Uuid) -> bool {
		self.0.load().get(chat_id).map(|(_, token)| token.cancel()).is_some()
	}

	/// Whether a turn of `chat_id` runs right now.
	#[must_use]
	pub fn is_running(&self, chat_id: &Uuid) -> bool {
		self.0.load().contains_key(chat_id)
	}

	/// The chats among `ids` with a running turn.
	#[must_use]
	pub fn running_among(&self, ids: &[Uuid]) -> HashSet<Uuid> {
		let map = self.0.load();
		ids.iter().copied().filter(|id| map.contains_key(id)).collect()
	}
}

/// Shared application state containing the database pool and shared caches.
#[derive(Clone, Debug)]
pub struct JobState {
	pub gateway_limiter: GatewayLimiter,
	pub gateway_cache: Arc<GatewayCache>,
	pub budget_ledger: BudgetLedger,
	pub login_limiter: LoginRateLimiter,
	pub db: PgPool,
	/// Process-lifetime cache of initialized MCP clients keyed by `mcp_server_id`.
	pub mcp_pool: McpConnectionPool,
	/// Pending client-side MCP tool calls waiting for the browser to submit results.
	pub client_tool_pending: ClientToolPending,
	/// Wakes the managed knowledge ingest worker when documents are uploaded, retried or deleted.
	pub rag_ingest_notify: Arc<tokio::sync::Notify>,
	/// Chat turns streaming right now, so they can be stopped and their subagents shown as running.
	pub running_turns: RunningTurns,
}
