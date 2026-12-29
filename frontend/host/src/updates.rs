use std::{
	path::{Path, PathBuf},
	sync::atomic::{AtomicU64, Ordering},
};

use nsh_core::element::{System, module};
use tokio::sync::Semaphore;

mod net;
mod policy;
mod store;
#[cfg(test)]
#[allow(clippy::cognitive_complexity)]
mod tests;

use policy::{Connection, Failure, HostPolicy, Result, SavedServer};
use store::PackageFile;

const NSH_CONFIG: &str = include_str!("../../nsh.json");

static GENERATION: Generation = Generation(AtomicU64::new(0));
static COMMIT: Semaphore = Semaphore::const_new(1);

struct Generation(AtomicU64);

struct Installation<'a> {
	server: &'a str,
	sha256: &'a str,
	identity: &'a str,
	build: u64,
	bytes: &'a [u8],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RunningApp {
	InstalledShell,
	Downloaded,
}

impl RunningApp {
	fn current(sys: &System) -> Option<Self> {
		let host = sys.updater.as_ref()?;
		if !host.runs_packages() {
			return None;
		}
		Some(if host.running_package().is_some() {
			Self::Downloaded
		} else {
			Self::InstalledShell
		})
	}

	fn is_installed_shell(&self) -> bool {
		matches!(self, Self::InstalledShell)
	}

	fn is_downloaded(&self) -> bool {
		matches!(self, Self::Downloaded)
	}
}

struct CallContext {
	data_dir: PathBuf,
	running: Option<RunningApp>,
}

impl CallContext {
	fn capture(sys: &System) -> Result<Self> {
		let data_dir = system_data_dir(sys)?;
		let running = RunningApp::current(sys).ok_or(Failure::Unsupported)?;
		Ok(Self {
			data_dir,
			running: Some(running),
		})
	}
}

fn system_data_dir(sys: &System) -> Result<PathBuf> {
	sys.data_dir.clone().ok_or(Failure::Unsupported)
}

fn engine_data_dir() -> Result<PathBuf> {
	nsh_core::data_dir().ok_or(Failure::Unsupported)
}

impl Generation {
	fn next(&self) -> u64 {
		self.0.fetch_add(1, Ordering::AcqRel).wrapping_add(1)
	}

	fn stale(&self, attempt: u64) -> bool {
		self.0.load(Ordering::Acquire) != attempt
	}
}

/// The interface the connected server ships: found, checked, installed and rolled back here.
#[module]
pub struct Updates;

#[module]
#[allow(clippy::future_not_send, reason = "NSH keeps the futures of a module on the thread that made them")]
impl Updates {
	/// The connected server and the servers used before as JSON, or `null`.
	pub fn connection(sys: System) -> String {
		let Ok(data_dir) = system_data_dir(&sys) else {
			return "null".to_owned();
		};
		match store::read_connection(&data_dir) {
			Ok(Some(connection)) => policy::connection_json(&connection),
			_ => "null".to_owned(),
		}
	}

	/// The interface `server` ships as JSON, or `{"error": …}`.
	pub async fn check(server: String, sys: System) -> String {
		let context = match CallContext::capture(&sys) {
			Ok(context) => context,
			Err(error) => return policy::error_json(error),
		};
		if let Err(error) = authorize(&context, &server, None) {
			return policy::error_json(error);
		}
		match net::manifest(&server, None).await {
			Ok(manifest) => policy::json(&manifest),
			Err(error) => policy::error_json(error),
		}
	}

	/// Downloads and stages the interface `sha256` of `server` for the next start: `ok`, `stale` or the reason it failed.
	pub async fn install(server: String, sha256: String, sys: System) -> String {
		let result = match CallContext::capture(&sys) {
			Ok(context) => install_inner(&context, server, sha256).await,
			Err(error) => Err(error),
		};
		match result {
			Ok(()) => "ok".to_owned(),
			Err(error) => error.code().to_owned(),
		}
	}

	/// Leaves the server: ends the session and removes its interface. `ok` or `failed`.
	pub fn disconnect(sys: System) -> String {
		let _attempt = GENERATION.next();
		let Ok(data_dir) = system_data_dir(&sys) else {
			return "failed".to_owned();
		};
		let Ok(_permit) = COMMIT.try_acquire() else {
			return "failed".to_owned();
		};
		let _ = super::transport::Transport::clear();
		match disconnect_commit(&data_dir) {
			Ok(()) => "ok".to_owned(),
			Err(_) => "failed".to_owned(),
		}
	}

	/// Checks at the start that the installed interface is the saved one: `ok`, `empty`, `failed` on verification errors, or `restored` when the app has to start again.
	pub fn verify(sys: System) -> String {
		let Ok(context) = CallContext::capture(&sys) else {
			return "failed".to_owned();
		};
		let Ok(policy) = policy::compiled_policy() else {
			return "failed".to_owned();
		};
		let Ok(_permit) = COMMIT.try_acquire() else {
			return "failed".to_owned();
		};
		match verify_commit(&context.data_dir, policy, context.running.as_ref()) {
			Ok(Verification::Verified) => "ok".to_owned(),
			Ok(Verification::Restored) => "restored".to_owned(),
			Ok(Verification::Empty) => "empty".to_owned(),
			Ok(Verification::Rejected) | Err(_) => "failed".to_owned(),
		}
	}
}

pub(crate) fn active_origin() -> Option<String> {
	let data_dir = engine_data_dir().ok()?;
	let connection = store::read_connection(&data_dir).ok()??;
	connection.active().then_some(connection.server)
}

fn is_stale(attempt: u64) -> bool {
	GENERATION.stale(attempt)
}

async fn install_inner(context: &CallContext, server: String, sha256: String) -> Result<()> {
	if policy::canonical_origin(&server).as_deref() != Some(server.as_str()) || !policy::valid_digest(&sha256) {
		return Err(Failure::Invalid);
	}
	let attempt = GENERATION.next();
	authorize(context, &server, Some(&sha256))?;
	if is_stale(attempt) {
		return Err(Failure::Stale);
	}
	let policy = policy::compiled_policy()?;
	let manifest = net::manifest(&server, Some(attempt)).await?;
	if manifest.sha256 != sha256 {
		return Err(Failure::Stale);
	}
	let bytes = net::package(&server, &sha256, Some(attempt)).await?;
	if is_stale(attempt) || net::manifest(&server, Some(attempt)).await?.sha256 != sha256 {
		return Err(Failure::Stale);
	}
	let _permit = COMMIT.acquire().await.map_err(|_| Failure::Stale)?;
	if is_stale(attempt) {
		return Err(Failure::Stale);
	}
	let (identity, build) = {
		let package = store::verify_package(policy, &context.data_dir, &bytes)?;
		(package.sha256, package.app.build)
	};
	let installation = Installation {
		server: &server,
		sha256: &sha256,
		identity: &identity,
		build,
		bytes: &bytes,
	};
	commit_install(context, policy, &installation, || is_stale(attempt))
}

fn authorize(context: &CallContext, server: &str, digest: Option<&str>) -> Result<Option<Connection>> {
	if policy::canonical_origin(server).as_deref() != Some(server) {
		return Err(Failure::Invalid);
	}
	if digest.is_some_and(|value| !policy::valid_digest(value)) {
		return Err(Failure::Invalid);
	}
	let Some(running) = context.running else {
		return Err(Failure::Unsupported);
	};
	if running.is_installed_shell() {
		store::reset_damaged_record(&context.data_dir)?;
	}
	let connection = store::read_connection(&context.data_dir)?;
	if let Some(saved) = &connection
		&& saved.active()
	{
		if saved.server != server {
			return Err(Failure::Invalid);
		}
		return Ok(connection);
	}
	if !running.is_installed_shell() {
		return Err(Failure::Invalid);
	}
	Ok(connection)
}

struct KnownPackage<'a> {
	identity: String,
	build: u64,
	bytes: &'a [u8],
}

struct KnownGood<'a> {
	rollback: Option<SavedServer>,
	current: Option<KnownPackage<'a>>,
	fallback: Option<KnownPackage<'a>>,
}

#[derive(Clone, Copy)]
enum CommitAction {
	CurrentUnchanged,
	BackupCurrent,
	KeepCurrent,
	RestoreFallback,
	StageNext,
}

fn commit_install(context: &CallContext, policy: &HostPolicy, installation: &Installation<'_>, stale: impl Fn() -> bool) -> Result<()> {
	if stale() {
		return Err(Failure::Stale);
	}
	let data_dir = context.data_dir.as_path();
	let snapshot = store::Snapshot::capture(data_dir)?;
	authorize(context, installation.server, Some(installation.sha256))?;
	let known = known_good(data_dir, policy, &snapshot)?;
	let next = next_connection(snapshot.connection.as_ref(), known.rollback.as_ref(), installation);
	let result = commit_package(data_dir, installation, &next, &known, stale);
	if result.is_err() {
		let _ = store::restore_snapshot(data_dir, &snapshot);
	}
	result
}

fn known_good<'a>(data_dir: &Path, policy: &HostPolicy, snapshot: &'a store::Snapshot) -> Result<KnownGood<'a>> {
	let saved = snapshot.connection.as_ref();
	if let Some(bytes) = snapshot.current.as_deref() {
		let package = store::verify_package(policy, data_dir, bytes)?;
		let build = package.app.build;
		let identity = package.sha256;
		let rollback = rollback_for(saved, &identity, build).ok_or(Failure::Damaged)?;
		return Ok(KnownGood {
			rollback: Some(rollback),
			current: Some(KnownPackage { identity, build, bytes }),
			fallback: None,
		});
	}
	if let Some(bytes) = snapshot.fallback.as_deref() {
		let package = store::verify_package(policy, data_dir, bytes)?;
		let build = package.app.build;
		let identity = package.sha256;
		let rollback = fallback_rollback(saved, &identity, build).ok_or(Failure::Damaged)?;
		return Ok(KnownGood {
			rollback: Some(rollback),
			current: None,
			fallback: Some(KnownPackage { identity, build, bytes }),
		});
	}
	Ok(KnownGood {
		rollback: None,
		current: None,
		fallback: None,
	})
}

fn rollback_for(saved: Option<&Connection>, identity: &str, build: u64) -> Option<SavedServer> {
	let saved = saved.filter(|saved| saved.active())?;
	if saved.identity == identity && saved.build == build {
		return Some(saved.saved());
	}
	fallback_rollback(Some(saved), identity, build)
}

fn fallback_rollback(saved: Option<&Connection>, identity: &str, build: u64) -> Option<SavedServer> {
	let saved = saved.filter(|saved| saved.active())?;
	let previous = saved.previous.as_ref()?;
	if previous.server == saved.server && previous.identity == identity && previous.build == build {
		Some((**previous).clone())
	} else {
		None
	}
}

fn next_connection(previous: Option<&Connection>, rollback: Option<&SavedServer>, installation: &Installation<'_>) -> Connection {
	let known = previous.map_or(&[][..], |previous| &previous.servers);
	let servers = recent_servers(&[installation.server.to_owned()], known);
	let previous = rollback
		.filter(|saved| saved.server == installation.server && saved.identity != installation.identity)
		.cloned()
		.map(Box::new);
	Connection {
		server: installation.server.to_owned(),
		sha256: installation.sha256.to_owned(),
		servers,
		identity: installation.identity.to_owned(),
		build: installation.build,
		previous,
		failed: None,
	}
}

fn commit_package(data_dir: &Path, installation: &Installation<'_>, next: &Connection, known: &KnownGood<'_>, stale: impl Fn() -> bool) -> Result<()> {
	commit_stale(&stale)?;
	store::remove_package(data_dir, PackageFile::Next)?;
	commit_stale(&stale)?;
	match commit_action(installation, known) {
		CommitAction::CurrentUnchanged => {
			store::remove_package(data_dir, PackageFile::Trying)?;
			commit_stale(&stale)?;
			store::write_connection(data_dir, Some(next))?;
			commit_stale(&stale)?;
			store::clear_fallback(data_dir)?;
		}
		CommitAction::BackupCurrent => {
			let current = known.current.as_ref().ok_or(Failure::Damaged)?;
			store::write_fallback(data_dir, current.bytes)?;
			commit_stale(&stale)?;
			store::write_connection(data_dir, Some(next))?;
			commit_stale(&stale)?;
			store::remove_package(data_dir, PackageFile::Current)?;
			commit_stale(&stale)?;
			store::stage_package(data_dir, installation.bytes)?;
		}
		CommitAction::KeepCurrent => {
			store::write_connection(data_dir, Some(next))?;
			commit_stale(&stale)?;
			store::clear_fallback(data_dir)?;
			commit_stale(&stale)?;
			store::stage_package(data_dir, installation.bytes)?;
		}
		CommitAction::RestoreFallback => {
			let fallback = known.fallback.as_ref().ok_or(Failure::Damaged)?;
			store::remove_package(data_dir, PackageFile::Trying)?;
			commit_stale(&stale)?;
			store::restore_current(data_dir, fallback.bytes)?;
			commit_stale(&stale)?;
			store::write_connection(data_dir, Some(next))?;
			commit_stale(&stale)?;
			store::clear_fallback(data_dir)?;
		}
		CommitAction::StageNext => {
			store::write_connection(data_dir, Some(next))?;
			commit_stale(&stale)?;
			store::stage_package(data_dir, installation.bytes)?;
		}
	}
	commit_stale(&stale)
}

fn commit_action(installation: &Installation<'_>, known: &KnownGood<'_>) -> CommitAction {
	if let Some(current) = &known.current {
		if current.identity == installation.identity {
			return CommitAction::CurrentUnchanged;
		}
		if current.build == installation.build {
			return CommitAction::BackupCurrent;
		}
		return CommitAction::KeepCurrent;
	}
	if known.fallback.as_ref().is_some_and(|fallback| fallback.identity == installation.identity) {
		return CommitAction::RestoreFallback;
	}
	CommitAction::StageNext
}

fn commit_stale(stale: &impl Fn() -> bool) -> Result<()> {
	if stale() { Err(Failure::Stale) } else { Ok(()) }
}

fn disconnect_commit(data_dir: &Path) -> Result<()> {
	let connection = store::read_connection(data_dir).ok().flatten().map(|mut saved| {
		saved.deactivate();
		saved.failed = None;
		saved
	});
	let record = store::write_connection(data_dir, connection.as_ref());
	let packages = store::clear_package_state(data_dir);
	record.and(packages)
}

#[derive(Debug, PartialEq, Eq)]
enum Verification {
	Verified,
	Restored,
	Empty,
	Rejected,
}

fn verify_commit(data_dir: &Path, policy: &HostPolicy, running: Option<&RunningApp>) -> Result<Verification> {
	let Some(saved) = store::read_connection(data_dir)? else {
		return Ok(Verification::Empty);
	};
	if !saved.active() {
		return Ok(Verification::Empty);
	}
	let Ok(trying) = store::verified_package_state(policy, data_dir, PackageFile::Trying) else {
		return reject_package(data_dir, &saved);
	};
	let Ok(current) = store::verified_package_state(policy, data_dir, PackageFile::Current) else {
		return reject_package(data_dir, &saved);
	};
	let previous = saved.previous.as_ref().filter(|previous| previous.server == saved.server);
	let trying_saved = package_matches(&trying, &saved.identity, saved.build);
	let current_saved = package_matches(&current, &saved.identity, saved.build);
	let trying_previous = previous.is_some_and(|previous| package_matches(&trying, &previous.identity, previous.build));
	let current_previous = previous.is_some_and(|previous| package_matches(&current, &previous.identity, previous.build));
	if (trying.is_some() && !trying_saved && !trying_previous) || (current.is_some() && !current_saved && !current_previous) {
		return reject_package(data_dir, &saved);
	}
	if trying_saved || current_saved {
		return saved_package_status(data_dir, &saved, current_saved);
	}
	if current_previous {
		return restore_previous(data_dir, &saved);
	}
	if trying_previous {
		return Ok(Verification::Rejected);
	}
	if trying.is_none()
		&& current.is_none()
		&& let Some(status) = restore_missing(data_dir, policy, &saved, running)?
	{
		return Ok(status);
	}
	deactivate(data_dir, &saved)?;
	store::clear_package_state(data_dir)?;
	Ok(Verification::Empty)
}

fn saved_package_status(data_dir: &Path, saved: &Connection, current_saved: bool) -> Result<Verification> {
	if current_saved {
		if saved.previous.is_some() {
			let mut healthy = saved.clone();
			healthy.previous = None;
			store::write_connection(data_dir, Some(&healthy))?;
		}
		store::clear_fallback(data_dir)?;
	}
	Ok(Verification::Verified)
}

fn restore_previous(data_dir: &Path, saved: &Connection) -> Result<Verification> {
	let Some(previous) = saved.previous.clone() else {
		return reject_package(data_dir, saved);
	};
	let mut restored = Connection::from_saved(*previous);
	restored.servers = recent_servers(&saved.servers, &restored.servers);
	restored.failed = Some(saved.sha256.clone());
	store::remove_package(data_dir, PackageFile::Next)?;
	store::write_connection(data_dir, Some(&restored))?;
	store::clear_fallback(data_dir)?;
	Ok(Verification::Verified)
}

fn restore_missing(data_dir: &Path, policy: &HostPolicy, saved: &Connection, running: Option<&RunningApp>) -> Result<Option<Verification>> {
	let shell = running.is_some_and(RunningApp::is_installed_shell);
	let downloaded = running.is_some_and(RunningApp::is_downloaded);
	if !shell && !downloaded {
		return Ok(None);
	}
	match store::read_fallback(data_dir) {
		Ok(Some(bytes)) if shell => restore_fallback(data_dir, policy, saved, &bytes).map(Some),
		Ok(Some(_)) => Ok(Some(Verification::Rejected)),
		Ok(None) => Ok(None),
		Err(_) => reject_package(data_dir, saved).map(Some),
	}
}

fn package_matches(package: &Option<store::PackageState>, identity: &str, build: u64) -> bool {
	package.as_ref().is_some_and(|package| package.identity == identity && package.build == build)
}

fn restore_fallback(data_dir: &Path, policy: &HostPolicy, saved: &Connection, bytes: &[u8]) -> Result<Verification> {
	let Ok(package) = store::verify_package(policy, data_dir, bytes) else {
		return reject_package(data_dir, saved);
	};
	let build = package.app.build;
	let identity = package.sha256;
	let previous = saved
		.previous
		.as_ref()
		.filter(|previous| previous.server == saved.server && previous.identity.as_str() == identity.as_str() && previous.build == build);
	let Some(previous) = previous else {
		return reject_package(data_dir, saved);
	};
	let mut restored = Connection::from_saved((**previous).clone());
	restored.servers = recent_servers(&saved.servers, &restored.servers);
	restored.failed = Some(saved.sha256.clone());
	store::remove_package(data_dir, PackageFile::Next)?;
	store::restore_current(data_dir, bytes)?;
	store::write_connection(data_dir, Some(&restored))?;
	store::clear_fallback(data_dir)?;
	Ok(Verification::Restored)
}

fn deactivate(data_dir: &Path, saved: &Connection) -> Result<()> {
	let mut disconnected = saved.clone();
	disconnected.deactivate();
	disconnected.failed = saved.failed.clone().or_else(|| saved.active().then_some(saved.sha256.clone()));
	store::write_connection(data_dir, Some(&disconnected))
}

fn reject_package(data_dir: &Path, saved: &Connection) -> Result<Verification> {
	deactivate(data_dir, saved)?;
	store::clear_package_state(data_dir)?;
	Ok(Verification::Rejected)
}

fn recent_servers(first: &[String], second: &[String]) -> Vec<String> {
	let mut servers = Vec::with_capacity(policy::MAX_SERVERS);
	for server in first.iter().chain(second) {
		if !servers.contains(server) && servers.len() < policy::MAX_SERVERS {
			servers.push(server.clone());
		}
	}
	servers
}
