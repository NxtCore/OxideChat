use std::{
	collections::BTreeMap,
	fs,
	io::Write,
	path::{Path, PathBuf},
};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use nsh_core::element::module;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tempfile::NamedTempFile;

const FORMAT_VERSION: u32 = 1;
const MAX_SNAPSHOT_BYTES: usize = 5 * 1024 * 1024;
const STORAGE_DIRECTORY: &str = "oxide-host-storage";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Snapshot {
	version: u32,
	revision: String,
	values: BTreeMap<String, String>,
}

#[module]
pub struct ScopedStorage;

#[module]
impl ScopedStorage {
	pub fn read() -> Result<String, String> {
		let (origin, directory) = context()?;
		read_snapshot(Some(&origin), &directory)
	}

	pub fn write(snapshot: String) -> Result<String, String> {
		let (origin, directory) = context()?;
		write_snapshot(Some(&origin), &directory, &snapshot)
	}
}

fn context() -> Result<(String, PathBuf), String> {
	let origin = super::updates::active_origin().ok_or_else(|| "no active origin".to_owned())?;
	let directory = nsh_core::data_dir().ok_or_else(|| "storage directory unavailable".to_owned())?;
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

fn next_revision(previous: &str, origin: &str, values: &BTreeMap<String, String>) -> Result<String, String> {
	let values = serde_json::to_vec(values).map_err(|error| format!("storage encoding failed: {error}"))?;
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

fn validate(snapshot: &Snapshot) -> Result<(), String> {
	if snapshot.version != FORMAT_VERSION {
		return Err("unsupported storage snapshot".to_owned());
	}
	if !valid_revision(&snapshot.revision) {
		return Err("invalid storage snapshot revision".to_owned());
	}
	Ok(())
}

fn decode(bytes: &[u8]) -> Result<Snapshot, String> {
	if bytes.len() > MAX_SNAPSHOT_BYTES {
		return Err("storage snapshot is too large".to_owned());
	}
	let snapshot: Snapshot = serde_json::from_slice(bytes).map_err(|error| format!("invalid storage snapshot: {error}"))?;
	validate(&snapshot)?;
	Ok(snapshot)
}

fn encode(snapshot: &Snapshot) -> Result<String, String> {
	let encoded = serde_json::to_string(snapshot).map_err(|error| format!("storage encoding failed: {error}"))?;
	if encoded.len() > MAX_SNAPSHOT_BYTES {
		return Err("storage snapshot is too large".to_owned());
	}
	Ok(encoded)
}

fn snapshot_path(directory: &Path, origin: &str) -> PathBuf {
	let name = digest(&[b"oxide-host-storage-origin-v1", origin.as_bytes()]);
	directory.join(STORAGE_DIRECTORY).join(format!("{name}.json"))
}

fn read_file(path: &Path, origin: &str) -> Result<Snapshot, String> {
	match fs::read(path) {
		Ok(bytes) => decode(&bytes),
		Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(empty_snapshot(origin)),
		Err(error) => Err(format!("storage read failed: {error}")),
	}
}

fn read_snapshot(active_origin: Option<&str>, directory: &Path) -> Result<String, String> {
	let origin = active_origin.ok_or_else(|| "no active origin".to_owned())?;
	let snapshot = read_file(&snapshot_path(directory, origin), origin)?;
	encode(&snapshot)
}

fn atomic_write(path: &Path, contents: &[u8]) -> Result<(), String> {
	let parent = path.parent().ok_or_else(|| "storage path has no parent".to_owned())?;
	fs::create_dir_all(parent).map_err(|error| format!("storage directory failed: {error}"))?;
	let mut temporary = NamedTempFile::new_in(parent).map_err(|error| format!("storage temporary file failed: {error}"))?;
	temporary.write_all(contents).map_err(|error| format!("storage write failed: {error}"))?;
	temporary.as_file().sync_all().map_err(|error| format!("storage sync failed: {error}"))?;
	temporary.persist(path).map_err(|error| format!("storage commit failed: {error}"))?;
	Ok(())
}

fn write_snapshot(active_origin: Option<&str>, directory: &Path, serialized: &str) -> Result<String, String> {
	let origin = active_origin.ok_or_else(|| "no active origin".to_owned())?;
	let incoming = decode(serialized.as_bytes())?;
	let path = snapshot_path(directory, origin);
	let current = read_file(&path, origin)?;
	if current.revision != incoming.revision {
		return Err("stale storage snapshot".to_owned());
	}
	let revision = next_revision(&current.revision, origin, &incoming.values)?;
	let next = Snapshot {
		version: FORMAT_VERSION,
		revision,
		values: incoming.values,
	};
	let encoded = encode(&next)?;
	atomic_write(&path, encoded.as_bytes())?;
	Ok(encoded)
}

#[cfg(test)]
mod tests {
	use super::*;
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
		let entries = fs::read_dir(storage).unwrap().collect::<Result<Vec<_>, _>>().unwrap();
		assert_eq!(entries.len(), 1);
		assert_eq!(entries[0].file_name().to_string_lossy().ends_with(".json"), true);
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
}
