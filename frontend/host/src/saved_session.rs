use std::{
	path::{Path, PathBuf},
	sync::{
		Arc, OnceLock,
		atomic::{AtomicU64, Ordering},
		mpsc,
	},
	thread,
	time::{Duration, SystemTime, UNIX_EPOCH},
};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use keyring_core::{Entry, Error, api::CredentialStoreApi as _};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::oneshot;

use crate::files;

/// The cookie that signs a user in (`SESSION_COOKIE_NAME` of the server).
pub(crate) const SESSION_COOKIE: &str = "oxidechat_session";
const SERVICE: &str = "app.nxtcore.oxidechat";
const ACCOUNT: &str = "session";
const MARKER_DIR: &str = "host";
const MARKER_FILE: &str = "session";
const MAX_MARKER_BYTES: usize = 256;
/// Long enough to unlock a keychain that asks for its password.
const RESTORE_TIMEOUT: Duration = Duration::from_secs(20);

/// A sign-in as the system's keychain holds it.
#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SavedSession {
	pub(crate) origin: String,
	pub(crate) value: String,
	/// Seconds since 1970.
	pub(crate) expires: u64,
}

impl SavedSession {
	fn set_cookie(&self, now: u64) -> String {
		let secure = if self.origin.starts_with("https:") { "; Secure" } else { "" };
		let left = self.expires.saturating_sub(now);
		format!("{SESSION_COOKIE}={}; Path=/; HttpOnly; Max-Age={left}{secure}", self.value)
	}
}

/// Tells the saved sign-ins apart without giving one away.
pub(crate) fn fingerprint(origin: &str, value: &str) -> String {
	let mut hasher = Sha256::new();
	for part in ["oxide-host-session-v1", origin, value] {
		hasher.update((part.len() as u64).to_le_bytes());
		hasher.update(part.as_bytes());
	}
	URL_SAFE_NO_PAD.encode(hasher.finalize())
}

pub(crate) fn unix_seconds(time: SystemTime) -> u64 {
	time.duration_since(UNIX_EPOCH).map_or(0, |since| since.as_secs())
}

fn marker_path(data_dir: &Path) -> PathBuf {
	data_dir.join(MARKER_DIR).join(MARKER_FILE)
}

enum Command {
	Restore {
		data_dir: PathBuf,
		origin: String,
		reply: oneshot::Sender<Option<String>>,
	},
	Save {
		data_dir: PathBuf,
		session: SavedSession,
		epoch: u64,
	},
	Forget {
		data_dir: PathBuf,
		only: Option<String>,
	},
}

/// Keeps the sign-in in the system's keychain, so that it outlives the app.
///
/// The keychain can be slow, locked or missing, so a thread of its own talks to it, one command after the other. A
/// marker file in the app's data names the sign-in that counts: without it, whatever the keychain still holds is
/// ignored. Ending a session therefore only has to remove that file.
pub(crate) struct SessionKeeper {
	commands: mpsc::Sender<Command>,
	data_dir: OnceLock<PathBuf>,
}

impl SessionKeeper {
	/// `epoch` counts the sessions that ended; a sign-in of an ended session is not saved any more.
	pub(crate) fn new(epoch: Arc<AtomicU64>, open: impl Fn() -> keyring_core::Result<Entry> + Send + 'static) -> Self {
		let (commands, received) = mpsc::channel();
		let _ = thread::Builder::new().name("session-keeper".to_owned()).spawn(move || {
			let mut worker = Worker { epoch, open, entry: None };
			for command in received {
				worker.run(command);
			}
		});
		Self {
			commands,
			data_dir: OnceLock::new(),
		}
	}

	/// Names the folder of the app's data. Nothing is saved or restored before.
	pub(crate) fn set_data_dir(&self, data_dir: Option<PathBuf>) {
		if let Some(data_dir) = data_dir {
			let _ = self.data_dir.set(data_dir);
		}
	}

	/// The `Set-Cookie` line of the sign-in saved for `origin`.
	pub(crate) async fn restore(&self, origin: &str) -> Option<String> {
		let data_dir = self.data_dir.get()?.clone();
		let (reply, answer) = oneshot::channel();
		let origin = origin.to_owned();
		self.commands.send(Command::Restore { data_dir, origin, reply }).ok()?;
		tokio::time::timeout(RESTORE_TIMEOUT, answer).await.ok()?.ok()?
	}

	pub(crate) fn save(&self, session: SavedSession, epoch: u64) {
		if let Some(data_dir) = self.data_dir.get().cloned() {
			let _ = self.commands.send(Command::Save { data_dir, session, epoch });
		}
	}

	/// Forgets the saved sign-in when it has the fingerprint `only`.
	pub(crate) fn forget(&self, only: String) {
		if let Some(data_dir) = self.data_dir.get().cloned() {
			let _ = self.commands.send(Command::Forget { data_dir, only: Some(only) });
		}
	}

	/// Forgets every saved sign-in. It no longer counts when this returns, even if the keychain does not answer.
	pub(crate) fn end(&self) {
		if let Some(data_dir) = self.data_dir.get().cloned() {
			let _ = files::remove_file(&marker_path(&data_dir));
			let _ = self.commands.send(Command::Forget { data_dir, only: None });
		}
	}
}

struct Worker<F> {
	epoch: Arc<AtomicU64>,
	open: F,
	entry: Option<Entry>,
}

impl<F: Fn() -> keyring_core::Result<Entry>> Worker<F> {
	fn run(&mut self, command: Command) {
		match command {
			Command::Restore { data_dir, origin, reply } => {
				let _ = reply.send(self.restore(&data_dir, &origin));
			}
			Command::Save { data_dir, session, epoch } => {
				if self.epoch.load(Ordering::SeqCst) == epoch && self.save(&data_dir, &session).is_none() {
					self.forget(&data_dir);
				}
			}
			Command::Forget { data_dir, only } => {
				if only.is_none() || only == read_marker(&data_dir) {
					self.forget(&data_dir);
				}
			}
		}
	}

	fn entry(&mut self) -> keyring_core::Result<&Entry> {
		let entry = match self.entry.take() {
			Some(entry) => entry,
			None => (self.open)()?,
		};
		Ok(self.entry.insert(entry))
	}

	fn restore(&mut self, data_dir: &Path, origin: &str) -> Option<String> {
		let marker = read_marker(data_dir)?;
		let saved = match self.entry().and_then(Entry::get_password) {
			Ok(saved) => serde_json::from_str::<SavedSession>(&saved).ok(),
			Err(Error::NoEntry) => None,
			Err(_) => return None,
		};
		let now = unix_seconds(SystemTime::now());
		let valid = saved.filter(|saved| saved.origin == origin && saved.expires > now && fingerprint(origin, &saved.value) == marker);
		if valid.is_none() {
			self.forget(data_dir);
		}
		valid.map(|saved| saved.set_cookie(now))
	}

	fn save(&mut self, data_dir: &Path, session: &SavedSession) -> Option<()> {
		let text = serde_json::to_string(session).ok()?;
		self.entry().and_then(|entry| entry.set_password(&text)).ok()?;
		let marker = fingerprint(&session.origin, &session.value);
		files::atomic_write(data_dir, &marker_path(data_dir), marker.as_bytes()).ok()
	}

	fn forget(&mut self, data_dir: &Path) {
		let _ = files::remove_file(&marker_path(data_dir));
		let _ = self.entry().and_then(Entry::delete_credential);
	}
}

fn read_marker(data_dir: &Path) -> Option<String> {
	let bytes = files::read_bounded(data_dir, &marker_path(data_dir), MAX_MARKER_BYTES).ok()??;
	String::from_utf8(bytes).ok()
}

/// The place of the sign-in in the system's keychain.
///
/// # Errors
///
/// Fails when the system has no keychain, or none that answers. The sign-in then ends with the app.
#[cfg(target_os = "linux")]
pub(crate) fn system_entry() -> keyring_core::Result<Entry> {
	let store = zbus_secret_service_keyring_store::Store::new()?;
	store.build(SERVICE, ACCOUNT, Some(&std::collections::HashMap::from([("label", "OxideChat")])))
}

#[cfg(target_os = "macos")]
pub(crate) fn system_entry() -> keyring_core::Result<Entry> {
	apple_native_keyring_store::keychain::Store::new()?.build(SERVICE, ACCOUNT, None)
}

#[cfg(target_os = "ios")]
pub(crate) fn system_entry() -> keyring_core::Result<Entry> {
	let store = apple_native_keyring_store::protected::Store::new()?;
	let options = std::collections::HashMap::from([("access-policy", "when-unlocked-this-device-only")]);
	store.build(SERVICE, ACCOUNT, Some(&options))
}

#[cfg(target_os = "windows")]
pub(crate) fn system_entry() -> keyring_core::Result<Entry> {
	let store = windows_native_keyring_store::Store::new()?;
	store.build(SERVICE, ACCOUNT, Some(&std::collections::HashMap::from([("persistence", "Local")])))
}

/// A store whose key Android lost cannot be opened again, so a new one takes its place.
#[cfg(target_os = "android")]
pub(crate) fn system_entry() -> keyring_core::Result<Entry> {
	use android_native_keyring_store::by_store::Store;
	let config = std::collections::HashMap::from([("name", ACCOUNT)]);
	let store = match Store::new_with_configuration(&config) {
		Err(Error::BadStoreFormat(_)) => {
			Store::delete(&config)?;
			Store::new_with_configuration(&config)?
		}
		store => store?,
	};
	store.build(SERVICE, ACCOUNT, None)
}

#[cfg(test)]
mod tests {
	use super::*;

	const ORIGIN: &str = "https://chat.example.com";

	type Store = Arc<keyring_core::CredentialStore>;

	fn keeper(store: &Store, data_dir: &Path) -> SessionKeeper {
		keeper_of(store, data_dir, Arc::new(AtomicU64::new(0)))
	}

	fn keeper_of(store: &Store, data_dir: &Path, epoch: Arc<AtomicU64>) -> SessionKeeper {
		let store = store.clone();
		let keeper = SessionKeeper::new(epoch, move || store.build(SERVICE, ACCOUNT, None));
		keeper.set_data_dir(Some(data_dir.to_owned()));
		keeper
	}

	fn store() -> Store {
		keyring_core::mock::Store::new().unwrap()
	}

	fn session(value: &str, seconds: i64) -> SavedSession {
		SavedSession {
			origin: ORIGIN.to_owned(),
			value: value.to_owned(),
			expires: unix_seconds(SystemTime::now()).saturating_add_signed(seconds),
		}
	}

	fn held(store: &Store) -> Option<String> {
		store.build(SERVICE, ACCOUNT, None).unwrap().get_password().ok()
	}

	#[tokio::test]
	async fn a_saved_sign_in_outlives_the_app() {
		let (store, directory) = (store(), tempfile::tempdir().unwrap());
		let first = keeper(&store, directory.path());
		first.save(session("secret", 60), 0);
		assert!(first.restore(ORIGIN).await.is_some());

		let line = keeper(&store, directory.path()).restore(ORIGIN).await.unwrap();
		assert!(line.starts_with("oxidechat_session=secret; Path=/; HttpOnly; Max-Age="), "{line}");
		assert!(line.ends_with("; Secure"), "{line}");
	}

	#[tokio::test]
	async fn the_marker_does_not_give_the_session_away() {
		let (store, directory) = (store(), tempfile::tempdir().unwrap());
		let keeper = keeper(&store, directory.path());
		keeper.save(session("secret", 60), 0);
		assert!(keeper.restore(ORIGIN).await.is_some());
		assert!(!read_marker(directory.path()).unwrap().contains("secret"));
	}

	#[tokio::test]
	async fn another_server_never_gets_it() {
		let (store, directory) = (store(), tempfile::tempdir().unwrap());
		let keeper = keeper(&store, directory.path());
		keeper.save(session("secret", 60), 0);
		assert!(keeper.restore("https://other.example.com").await.is_none());
		assert!(held(&store).is_none());
	}

	#[tokio::test]
	async fn an_expired_one_is_forgotten() {
		let (store, directory) = (store(), tempfile::tempdir().unwrap());
		let keeper = keeper(&store, directory.path());
		keeper.save(session("secret", -1), 0);
		assert!(keeper.restore(ORIGIN).await.is_none());
		assert!(held(&store).is_none());
	}

	#[tokio::test]
	async fn an_ended_session_stays_ended_when_the_keychain_keeps_it() {
		let (store, directory) = (store(), tempfile::tempdir().unwrap());
		let first = keeper(&store, directory.path());
		first.save(session("secret", 60), 0);
		assert!(first.restore(ORIGIN).await.is_some());
		let left_over = held(&store).unwrap();

		first.end();
		assert!(!marker_path(directory.path()).exists());
		assert!(first.restore(ORIGIN).await.is_none());
		assert!(held(&store).is_none());

		store.build(SERVICE, ACCOUNT, None).unwrap().set_password(&left_over).unwrap();
		assert!(keeper(&store, directory.path()).restore(ORIGIN).await.is_none());
	}

	#[tokio::test]
	async fn a_late_sign_in_of_an_ended_session_is_not_saved() {
		let (store, directory) = (store(), tempfile::tempdir().unwrap());
		let keeper = keeper_of(&store, directory.path(), Arc::new(AtomicU64::new(1)));
		keeper.save(session("secret", 60), 0);
		assert!(keeper.restore(ORIGIN).await.is_none());
		assert!(held(&store).is_none());
	}

	#[tokio::test]
	async fn an_answer_to_an_old_session_keeps_the_new_one() {
		let (store, directory) = (store(), tempfile::tempdir().unwrap());
		let keeper = keeper(&store, directory.path());
		keeper.save(session("new", 60), 0);
		keeper.forget(fingerprint(ORIGIN, "old"));
		assert!(keeper.restore(ORIGIN).await.is_some());
		keeper.forget(fingerprint(ORIGIN, "new"));
		assert!(keeper.restore(ORIGIN).await.is_none());
	}

	#[tokio::test]
	async fn without_a_keychain_nothing_is_saved() {
		let directory = tempfile::tempdir().unwrap();
		let keeper = SessionKeeper::new(Arc::new(AtomicU64::new(0)), || Err(Error::NoDefaultStore));
		keeper.set_data_dir(Some(directory.path().to_owned()));
		keeper.save(session("secret", 60), 0);
		assert!(keeper.restore(ORIGIN).await.is_none());
		assert!(!marker_path(directory.path()).exists());
	}

	/// Needs an unlocked keychain: `cargo test system_keychain -- --ignored`.
	#[tokio::test]
	#[ignore = "writes to the keychain of the user"]
	async fn system_keychain_keeps_and_forgets_a_sign_in() {
		let directory = tempfile::tempdir().unwrap();
		let open = || {
			let keeper = SessionKeeper::new(Arc::new(AtomicU64::new(0)), system_entry);
			keeper.set_data_dir(Some(directory.path().to_owned()));
			keeper
		};
		let first = open();
		first.save(session("secret", 60), 0);
		assert!(first.restore(ORIGIN).await.is_some());
		assert!(open().restore(ORIGIN).await.is_some());
		first.end();
		assert!(first.restore(ORIGIN).await.is_none());
		assert!(matches!(system_entry().unwrap().get_password(), Err(Error::NoEntry)));
	}
}
