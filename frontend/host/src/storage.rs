use std::{
	collections::BTreeMap,
	path::{Path, PathBuf},
};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use nsh_core::element::module;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;

use crate::files;

const FORMAT_VERSION: u32 = 1;
const MAX_SNAPSHOT_BYTES: usize = 5 * 1024 * 1024;
const STORAGE_DIRECTORY: &str = "oxide-host-storage";

#[derive(Debug, Error)]
enum StorageError {
	#[error("no active origin")]
	NoOrigin,
	#[error("storage directory unavailable")]
	NoDirectory,
	#[error("invalid storage snapshot")]
	Invalid,
	#[error("storage snapshot is too large")]
	TooLarge,
	#[error("stale storage snapshot")]
	Stale,
	#[error("storage failed: {0}")]
	Io(#[from] std::io::Error),
}

type Result<T> = std::result::Result<T, StorageError>;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
	version: u32,
	revision: String,
	values: BTreeMap<String, String>,
}

/// Persistent values of the interface, apart for every server.
#[module]
pub struct ScopedStorage;

#[module]
impl ScopedStorage {
	/// The values stored for the connected server, with the revision `write` needs.
	///
	/// # Errors
	///
	/// Fails without a connected server, or when the storage directory cannot be read.
	pub fn read() -> std::result::Result<String, String> {
		context()
			.and_then(|(origin, directory)| read_snapshot(Some(&origin), &directory))
			.map_err(|error| error.to_string())
	}

	/// Replaces the values stored for the connected server and returns them with their new revision.
	///
	/// # Errors
	///
	/// Fails without a connected server, for a snapshot that is invalid, too large or not based on the stored revision, or when writing fails.
	pub fn write(snapshot: String) -> std::result::Result<String, String> {
		context()
			.and_then(|(origin, directory)| write_snapshot(Some(&origin), &directory, &snapshot))
			.map_err(|error| error.to_string())
	}
}

fn context() -> Result<(String, PathBuf)> {
	let origin = super::updates::active_origin().ok_or(StorageError::NoOrigin)?;
	let directory = nsh_core::data_dir().ok_or(StorageError::NoDirectory)?;
	Ok((origin, directory))
}

fn digest(parts: &[&[u8]]) -> String {
	let mut hasher = Sha256::new();
	for part in parts {
		hasher.update((part.len() as u64).to_le_bytes());
		hasher.update(part);
	}
	URL_SAFE_NO_PAD.encode(hasher.finalize())
}

fn initial_revision(origin: &str) -> String {
	digest(&[b"oxide-host-storage-empty-v1", origin.as_bytes()])
}

fn next_revision(previous: &str, origin: &str, values: &BTreeMap<String, String>) -> Result<String> {
	let values = serde_json::to_vec(values).map_err(|_| StorageError::Invalid)?;
	Ok(digest(&[b"oxide-host-storage-revision-v1", previous.as_bytes(), origin.as_bytes(), &values]))
}

fn empty_snapshot(origin: &str) -> Snapshot {
	Snapshot {
		version: FORMAT_VERSION,
		revision: initial_revision(origin),
		values: BTreeMap::new(),
	}
}

fn valid_revision(revision: &str) -> bool {
	URL_SAFE_NO_PAD.decode(revision).map(|decoded| decoded.len() == 32).unwrap_or(false)
}

fn validate(snapshot: &Snapshot) -> Result<()> {
	if snapshot.version != FORMAT_VERSION {
		return Err(StorageError::Invalid);
	}
	if !valid_revision(&snapshot.revision) {
		return Err(StorageError::Invalid);
	}
	Ok(())
}

fn decode(bytes: &[u8]) -> Result<Snapshot> {
	if bytes.len() > MAX_SNAPSHOT_BYTES {
		return Err(StorageError::TooLarge);
	}
	let snapshot: Snapshot = serde_json::from_slice(bytes).map_err(|_| StorageError::Invalid)?;
	validate(&snapshot)?;
	Ok(snapshot)
}

fn encode(snapshot: &Snapshot) -> Result<String> {
	let encoded = serde_json::to_string(snapshot).map_err(|_| StorageError::Invalid)?;
	if encoded.len() > MAX_SNAPSHOT_BYTES {
		return Err(StorageError::TooLarge);
	}
	Ok(encoded)
}

fn snapshot_path(directory: &Path, origin: &str) -> PathBuf {
	let name = digest(&[b"oxide-host-storage-origin-v1", origin.as_bytes()]);
	directory.join(STORAGE_DIRECTORY).join(format!("{name}.json"))
}

fn read_file(directory: &Path, origin: &str) -> Result<Snapshot> {
	match files::read_bounded(directory, &snapshot_path(directory, origin), MAX_SNAPSHOT_BYTES)? {
		Some(bytes) => Ok(decode(&bytes).unwrap_or_else(|_| empty_snapshot(origin))),
		None => Ok(empty_snapshot(origin)),
	}
}

fn read_snapshot(active_origin: Option<&str>, directory: &Path) -> Result<String> {
	let origin = active_origin.ok_or(StorageError::NoOrigin)?;
	let snapshot = read_file(directory, origin)?;
	encode(&snapshot)
}

fn write_snapshot(active_origin: Option<&str>, directory: &Path, serialized: &str) -> Result<String> {
	let origin = active_origin.ok_or(StorageError::NoOrigin)?;
	let incoming = decode(serialized.as_bytes())?;
	std::fs::create_dir_all(directory)?;
	let lock_path = directory.join("oxide-host-storage.lock");
	if std::fs::symlink_metadata(&lock_path).is_ok_and(|metadata| !metadata.is_file()) {
		return Err(StorageError::Invalid);
	}
	let lock = std::fs::File::options().create(true).truncate(false).write(true).open(lock_path)?;
	lock.lock()?;
	let current = read_file(directory, origin)?;
	if current.revision != incoming.revision {
		return Err(StorageError::Stale);
	}
	let revision = next_revision(&current.revision, origin, &incoming.values)?;
	let next = Snapshot {
		version: FORMAT_VERSION,
		revision,
		values: incoming.values,
	};
	let encoded = encode(&next)?;
	files::atomic_write(directory, &snapshot_path(directory, origin), encoded.as_bytes())?;
	Ok(encoded)
}

#[cfg(test)]
mod tests {
	use super::*;
	use std::fs;
	use tempfile::tempdir;

	fn with_values(serialized: &str, values: &[(&str, &str)]) -> String {
		let mut snapshot: Snapshot = serde_json::from_str(serialized).unwrap();
		snapshot.values = values.iter().map(|(key, value)| ((*key).to_owned(), (*value).to_owned())).collect();
		serde_json::to_string(&snapshot).unwrap()
	}

	#[test]
	fn snapshots_round_trip_and_are_separated_by_origin() {
		let directory = tempdir().unwrap();
		let first = read_snapshot(Some("https://one.example"), directory.path()).unwrap();
		let written = write_snapshot(Some("https://one.example"), directory.path(), &with_values(&first, &[("draft:user:chat", "hello")])).unwrap();
		let loaded: Snapshot = serde_json::from_str(&read_snapshot(Some("https://one.example"), directory.path()).unwrap()).unwrap();
		assert_eq!(loaded.values.get("draft:user:chat").map(String::as_str), Some("hello"));
		assert_eq!(loaded.revision, serde_json::from_str::<Snapshot>(&written).unwrap().revision);

		let other = read_snapshot(Some("https://two.example"), directory.path()).unwrap();
		let other: Snapshot = serde_json::from_str(&other).unwrap();
		assert!(other.values.is_empty());
		assert!(write_snapshot(Some("https://two.example"), directory.path(), &with_values(&first, &[("key", "stale")])).is_err());
		assert_ne!(
			snapshot_path(directory.path(), "https://one.example"),
			snapshot_path(directory.path(), "https://two.example")
		);
	}

	#[test]
	fn concurrent_writers_cannot_commit_the_same_revision() -> Result<()> {
		let directory = tempdir()?;
		let origin = Some("https://one.example");
		let path = directory.path();
		let empty = read_snapshot(origin, path)?;
		let initial = write_snapshot(origin, path, &with_values(&empty, &[("draft", "private")]))?;
		let purge = with_values(&initial, &[]);
		let edit = with_values(&initial, &[("draft", "private"), ("mode", "dark")]);
		let ready = std::sync::Barrier::new(2);
		let write = |data: &str| {
			ready.wait();
			write_snapshot(origin, path, data)
		};
		let (first, second) = std::thread::scope(|scope| {
			let other = scope.spawn(|| write(&edit));
			(write(&purge), other.join().unwrap())
		});
		match (first, second) {
			(Ok(saved), Err(StorageError::Stale)) | (Err(StorageError::Stale), Ok(saved)) => assert_eq!(read_snapshot(origin, path)?, saved),
			_ => panic!("exactly one writer must commit"),
		}
		Ok(())
	}

	#[test]
	fn stale_and_disconnected_writes_are_rejected() {
		let directory = tempdir().unwrap();
		let origin = "https://one.example";
		let initial = read_snapshot(Some(origin), directory.path()).unwrap();
		let first = write_snapshot(Some(origin), directory.path(), &with_values(&initial, &[("key", "first")])).unwrap();
		let stale = with_values(&initial, &[("key", "stale")]);
		let second = write_snapshot(Some(origin), directory.path(), &with_values(&first, &[("key", "second")])).unwrap();

		assert!(write_snapshot(Some(origin), directory.path(), &stale).is_err());
		assert!(write_snapshot(Some("https://two.example"), directory.path(), &second).is_err());
		assert!(write_snapshot(None, directory.path(), &second).is_err());
		assert!(read_snapshot(None, directory.path()).is_err());
		let loaded: Snapshot = serde_json::from_str(&read_snapshot(Some(origin), directory.path()).unwrap()).unwrap();
		assert_eq!(loaded.values.get("key").map(String::as_str), Some("second"));
	}

	#[test]
	fn commits_leave_one_complete_snapshot_and_no_temporary_files() {
		let directory = tempdir().unwrap();
		let origin = "https://one.example";
		let initial = read_snapshot(Some(origin), directory.path()).unwrap();
		write_snapshot(Some(origin), directory.path(), &with_values(&initial, &[("key", "value")])).unwrap();
		let storage = directory.path().join(STORAGE_DIRECTORY);
		let entries = fs::read_dir(storage).unwrap().collect::<std::io::Result<Vec<_>>>().unwrap();
		assert_eq!(entries.len(), 1);
		assert!(entries[0].path().extension().is_some_and(|extension| extension == "json"));
		let loaded: Snapshot = serde_json::from_str(&read_snapshot(Some(origin), directory.path()).unwrap()).unwrap();
		assert_eq!(loaded.values.get("key").map(String::as_str), Some("value"));
	}

	#[test]
	fn malformed_and_oversized_snapshots_fail_closed() {
		let directory = tempdir().unwrap();
		let origin = "https://one.example";
		assert!(write_snapshot(Some(origin), directory.path(), "not json").is_err());
		let initial = read_snapshot(Some(origin), directory.path()).unwrap();
		let mut snapshot: serde_json::Value = serde_json::from_str(&initial).unwrap();
		snapshot["origin"] = serde_json::Value::String("https://two.example".to_owned());
		assert!(write_snapshot(Some(origin), directory.path(), &serde_json::to_string(&snapshot).unwrap()).is_err());
		assert!(write_snapshot(Some(origin), directory.path(), &"x".repeat(MAX_SNAPSHOT_BYTES + 1)).is_err());
	}

	#[test]
	fn a_damaged_file_starts_over_instead_of_blocking_the_app() {
		let directory = tempdir().unwrap();
		let origin = "https://one.example";
		let initial = read_snapshot(Some(origin), directory.path()).unwrap();
		write_snapshot(Some(origin), directory.path(), &with_values(&initial, &[("key", "value")])).unwrap();
		fs::write(snapshot_path(directory.path(), origin), "{").unwrap();
		let empty = read_snapshot(Some(origin), directory.path()).unwrap();
		assert_eq!(empty, initial);
		assert!(write_snapshot(Some(origin), directory.path(), &with_values(&empty, &[("key", "again")])).is_ok());
	}

	#[cfg(unix)]
	#[test]
	fn a_symlinked_storage_directory_is_refused() {
		let directory = tempdir().unwrap();
		let elsewhere = tempdir().unwrap();
		std::os::unix::fs::symlink(elsewhere.path(), directory.path().join(STORAGE_DIRECTORY)).unwrap();
		let origin = "https://one.example";
		assert!(read_snapshot(Some(origin), directory.path()).is_err());
		let empty = encode(&empty_snapshot(origin)).unwrap();
		assert!(write_snapshot(Some(origin), directory.path(), &with_values(&empty, &[("key", "value")])).is_err());
		assert_eq!(fs::read_dir(elsewhere.path()).unwrap().count(), 0);
	}
}
