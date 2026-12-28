use std::{
	fs,
	io::Write as _,
	path::{Path, PathBuf},
};

use nsh_package::{TrustStore, VerifiedPackage};
use tempfile::Builder;

use super::{
	net::MAX_PACKAGE_BYTES,
	policy::{Connection, Failure, HostPolicy, MAX_RECORD_BYTES, Result},
};

pub(crate) const NEXT: &str = "next.nshpkg";
pub(crate) const TRYING: &str = "trying.nshpkg";
pub(crate) const CURRENT: &str = "current.nshpkg";
const RECORD_DIR: &str = "host";
const RECORD_FILE: &str = "connection.json";
const FALLBACK_FILE: &str = "fallback.nshpkg";
const UPDATES_DIR: &str = "updates";
const TRUST_DIR: &str = "trust";
const TEMP_PREFIX: &str = ".oxide-host-";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PackageFile {
	Next,
	Trying,
	Current,
}

impl PackageFile {
	fn name(self) -> &'static str {
		match self {
			Self::Next => NEXT,
			Self::Trying => TRYING,
			Self::Current => CURRENT,
		}
	}
}

#[derive(Debug, Clone)]
pub(crate) struct Snapshot {
	pub(crate) record: Option<Vec<u8>>,
	pub(crate) connection: Option<Connection>,
	pub(crate) next: Option<Vec<u8>>,
	pub(crate) trying: Option<Vec<u8>>,
	pub(crate) current: Option<Vec<u8>>,
	pub(crate) fallback: Option<Vec<u8>>,
}

impl Snapshot {
	pub(crate) fn capture(data_dir: &Path) -> Result<Self> {
		let record = read_record_bytes(data_dir)?;
		let connection = match &record {
			Some(bytes) => Some(parse_connection(bytes)?),
			None => None,
		};
		let next = read_package(data_dir, PackageFile::Next)?;
		let trying = read_package(data_dir, PackageFile::Trying)?;
		let current = read_package(data_dir, PackageFile::Current)?;
		let fallback = read_fallback(data_dir)?;
		Ok(Self {
			record,
			connection,
			next,
			trying,
			current,
			fallback,
		})
	}
}

pub(crate) fn record_path(data_dir: &Path) -> PathBuf {
	data_dir.join(RECORD_DIR).join(RECORD_FILE)
}

pub(crate) fn fallback_path(data_dir: &Path) -> PathBuf {
	data_dir.join(RECORD_DIR).join(FALLBACK_FILE)
}

pub(crate) fn updates_path(data_dir: &Path) -> PathBuf {
	data_dir.join(UPDATES_DIR)
}

fn package_path(data_dir: &Path, file: PackageFile) -> PathBuf {
	updates_path(data_dir).join(file.name())
}

pub(crate) fn read_connection(data_dir: &Path) -> Result<Option<Connection>> {
	match read_record_bytes(data_dir)? {
		Some(bytes) => parse_connection(&bytes).map(Some),
		None => Ok(None),
	}
}

fn read_record_bytes(data_dir: &Path) -> Result<Option<Vec<u8>>> {
	read_bounded(data_dir, &record_path(data_dir), MAX_RECORD_BYTES)
}

fn parse_connection(bytes: &[u8]) -> Result<Connection> {
	let connection: Connection = serde_json::from_slice(bytes).map_err(|_| Failure::Damaged)?;
	connection.validate()?;
	Ok(connection)
}

pub(crate) fn write_connection(data_dir: &Path, connection: Option<&Connection>) -> Result<()> {
	let path = record_path(data_dir);
	match connection {
		Some(connection) => {
			connection.validate()?;
			let bytes = serde_json::to_vec(connection).map_err(|_| Failure::Damaged)?;
			atomic_write(data_dir, &path, &bytes)
		}
		None => remove_file(&path).map_err(|_| Failure::Damaged),
	}
}

pub(crate) fn restore_snapshot(data_dir: &Path, snapshot: &Snapshot) -> Result<()> {
	let results = [
		restore_bytes(data_dir, &record_path(data_dir), snapshot.record.as_deref()),
		restore_bytes(data_dir, &package_path(data_dir, PackageFile::Next), snapshot.next.as_deref()),
		restore_bytes(data_dir, &package_path(data_dir, PackageFile::Trying), snapshot.trying.as_deref()),
		restore_bytes(data_dir, &package_path(data_dir, PackageFile::Current), snapshot.current.as_deref()),
		restore_bytes(data_dir, &fallback_path(data_dir), snapshot.fallback.as_deref()),
	];
	for result in results {
		result?;
	}
	Ok(())
}

fn restore_bytes(data_dir: &Path, path: &Path, bytes: Option<&[u8]>) -> Result<()> {
	match bytes {
		Some(bytes) => atomic_write(data_dir, path, bytes),
		None => remove_file(path).map_err(|_| Failure::Damaged),
	}
}

pub(crate) fn read_package(data_dir: &Path, file: PackageFile) -> Result<Option<Vec<u8>>> {
	read_bounded(data_dir, &package_path(data_dir, file), MAX_PACKAGE_BYTES)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PackageState {
	pub(crate) identity: String,
	pub(crate) build: u64,
}

pub(crate) fn verified_package_state(policy: &HostPolicy, data_dir: &Path, file: PackageFile) -> Result<Option<PackageState>> {
	let Some(bytes) = read_package(data_dir, file)? else {
		return Ok(None);
	};
	let package = verify_package(policy, data_dir, &bytes)?;
	let build = package.app.build;
	Ok(Some(PackageState { identity: package.sha256, build }))
}

pub(crate) fn read_fallback(data_dir: &Path) -> Result<Option<Vec<u8>>> {
	read_bounded(data_dir, &fallback_path(data_dir), MAX_PACKAGE_BYTES)
}

pub(crate) fn write_fallback(data_dir: &Path, bytes: &[u8]) -> Result<()> {
	if bytes.len() > MAX_PACKAGE_BYTES {
		return Err(Failure::Damaged);
	}
	atomic_write(data_dir, &fallback_path(data_dir), bytes)
}

pub(crate) fn clear_fallback(data_dir: &Path) -> Result<()> {
	remove_file(&fallback_path(data_dir)).map_err(|_| Failure::Damaged)
}

pub(crate) fn write_package(data_dir: &Path, file: PackageFile, bytes: &[u8]) -> Result<()> {
	if bytes.len() > MAX_PACKAGE_BYTES {
		return Err(Failure::Damaged);
	}
	atomic_write(data_dir, &package_path(data_dir, file), bytes)
}

pub(crate) fn stage_package(data_dir: &Path, bytes: &[u8]) -> Result<()> {
	write_package(data_dir, PackageFile::Next, bytes)
}

pub(crate) fn restore_current(data_dir: &Path, bytes: &[u8]) -> Result<()> {
	write_package(data_dir, PackageFile::Current, bytes)
}

pub(crate) fn remove_package(data_dir: &Path, file: PackageFile) -> Result<()> {
	remove_file(&package_path(data_dir, file)).map_err(|_| Failure::Damaged)
}

pub(crate) fn clear_packages(data_dir: &Path) -> Result<()> {
	let directory = updates_path(data_dir);
	let mut failed = false;
	for file in [PackageFile::Next, PackageFile::Trying, PackageFile::Current] {
		if remove_file(&package_path(data_dir, file)).is_err() {
			failed = true;
		}
	}
	for name in ["next.part", "next.nshpkg.part"] {
		if remove_file(&directory.join(name)).is_err() {
			failed = true;
		}
	}
	let entries = match fs::read_dir(&directory) {
		Ok(entries) => entries,
		Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
			return if failed { Err(Failure::Damaged) } else { Ok(()) };
		}
		Err(_) => return Err(Failure::Damaged),
	};
	for entry in entries.flatten() {
		let name = entry.file_name();
		let Some(name) = name.to_str() else {
			continue;
		};
		let temporary = name.starts_with(TEMP_PREFIX);
		let download_part = name.starts_with("next-") && name.ends_with(".part");
		if (temporary || download_part) && remove_file(&entry.path()).is_err() {
			failed = true;
		}
	}
	if failed { Err(Failure::Damaged) } else { Ok(()) }
}

pub(crate) fn clear_package_state(data_dir: &Path) -> Result<()> {
	let packages = clear_packages(data_dir);
	let fallback = clear_fallback(data_dir);
	packages.and(fallback)
}

pub(crate) fn verify_package(policy: &HostPolicy, data_dir: &Path, bytes: &[u8]) -> Result<VerifiedPackage> {
	if bytes.len() > MAX_PACKAGE_BYTES || nsh_package::raw_size(bytes).map_err(|_| Failure::Damaged)? > MAX_PACKAGE_BYTES as u64 {
		return Err(Failure::Damaged);
	}
	let mut trust = TrustStore::open(updates_path(data_dir).join(TRUST_DIR)).map_err(|_| Failure::Damaged)?;
	for root in &policy.roots {
		trust.add_root(*root);
	}
	let package = trust.verify(bytes, "").map_err(package_failure)?;
	policy.check_app(&package.app)?;
	if package.extension.is_some() {
		return Err(Failure::Unsupported);
	}
	policy.profile.check(&package.requirements).map_err(|_| Failure::Unsupported)?;
	Ok(package)
}

fn package_failure(error: nsh_package::Error) -> Failure {
	match error {
		nsh_package::Error::RuntimeTooOld { .. } | nsh_package::Error::Rollback { .. } => Failure::Outdated,
		nsh_package::Error::Revoked(_) | nsh_package::Error::StaleRevocations { .. } => Failure::Unsupported,
		_ => Failure::Damaged,
	}
}

fn read_bounded(data_dir: &Path, path: &Path, maximum: usize) -> Result<Option<Vec<u8>>> {
	if !readable_directory(data_dir, path.parent().ok_or(Failure::Damaged)?)? {
		return Ok(None);
	}
	let metadata = match fs::symlink_metadata(path) {
		Ok(metadata) => metadata,
		Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
		Err(_) => return Err(Failure::Damaged),
	};
	if !metadata.file_type().is_file() || metadata.file_type().is_symlink() || metadata.len() > maximum as u64 {
		return Err(Failure::Damaged);
	}
	let bytes = fs::read(path).map_err(|_| Failure::Damaged)?;
	if bytes.len() > maximum {
		return Err(Failure::Damaged);
	}
	Ok(Some(bytes))
}

fn atomic_write(data_dir: &Path, path: &Path, bytes: &[u8]) -> Result<()> {
	let parent = path.parent().ok_or(Failure::Damaged)?;
	ensure_directory(data_dir, parent)?;
	let mut temporary = Builder::new().prefix(TEMP_PREFIX).suffix(".part").tempfile_in(parent).map_err(|_| Failure::Damaged)?;
	temporary
		.write_all(bytes)
		.and_then(|()| temporary.as_file().sync_all())
		.map_err(|_| Failure::Damaged)?;
	temporary.persist(path).map_err(|_| Failure::Damaged)?;
	Ok(())
}

fn ensure_directory(data_dir: &Path, path: &Path) -> Result<()> {
	let relative = path.strip_prefix(data_dir).map_err(|_| Failure::Damaged)?;
	fs::create_dir_all(data_dir).map_err(|_| Failure::Damaged)?;
	let mut current = data_dir.to_path_buf();
	for component in relative.components() {
		if !matches!(component, std::path::Component::Normal(_)) {
			return Err(Failure::Damaged);
		}
		current.push(component.as_os_str());
		match fs::symlink_metadata(&current) {
			Ok(metadata) => {
				if !metadata.file_type().is_dir() || metadata.file_type().is_symlink() {
					return Err(Failure::Damaged);
				}
			}
			Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
				fs::create_dir(&current).map_err(|_| Failure::Damaged)?;
			}
			Err(_) => return Err(Failure::Damaged),
		}
	}
	Ok(())
}

fn readable_directory(data_dir: &Path, path: &Path) -> Result<bool> {
	let relative = path.strip_prefix(data_dir).map_err(|_| Failure::Damaged)?;
	let mut current = data_dir.to_path_buf();
	if !fs::metadata(&current).is_ok_and(|metadata| metadata.is_dir()) {
		return Ok(false);
	}
	for component in relative.components() {
		if !matches!(component, std::path::Component::Normal(_)) {
			return Err(Failure::Damaged);
		}
		current.push(component.as_os_str());
		match fs::symlink_metadata(&current) {
			Ok(metadata) => {
				if !metadata.file_type().is_dir() || metadata.file_type().is_symlink() {
					return Err(Failure::Damaged);
				}
			}
			Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
			Err(_) => return Err(Failure::Damaged),
		}
	}
	Ok(true)
}

fn remove_file(path: &Path) -> std::io::Result<()> {
	match fs::remove_file(path) {
		Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
		result => result,
	}
}
