use std::{
	cell::Cell,
	fs,
	io::{Read as _, Write as _},
	net::TcpListener,
	path::Path,
	sync::Arc,
	thread,
};

use nsh_core::{
	element::System,
	runtime::{PackageVersion, UpdaterHost, UpdaterSink},
};
use nsh_package::{App, Contents, PublicKey, SecretKey, TrustStore, build, certify, revoke};
use tempfile::tempdir;
use tokio::sync::Semaphore;

use super::{
	CallContext, Generation, Installation, RunningApp, Updates, Verification, authorize, commit_install, disconnect_commit, net, next_connection,
	policy::{Connection, Failure, HostPolicy, Manifest, SavedServer, canonical_origin, connection_json, error_json, sha256_hex, valid_digest},
	store::{self, PackageFile},
	verify_commit,
};
use crate::transport::Transport;

fn digest(byte: u8) -> String {
	sha256_hex(&[byte; 32])
}

fn saved(server: &str, sha256: &str) -> Connection {
	Connection {
		server: server.to_owned(),
		sha256: sha256.to_owned(),
		servers: vec![server.to_owned()],
		identity: sha256.to_owned(),
		build: 2,
		previous: None,
		failed: None,
	}
}

fn package_connection(server: &str, bytes: &[u8]) -> Connection {
	let mut connection = saved(server, &sha256_hex(bytes));
	connection.identity = nsh_package::identity(bytes).unwrap();
	connection.build = nsh_package::verify_signature(bytes).unwrap().app().build;
	connection
}

struct FakeUpdater {
	runs_packages: bool,
	running_build: Option<u64>,
}

impl UpdaterHost for FakeUpdater {
	fn config(&self) -> Option<Vec<u8>> {
		None
	}

	fn get(&self, _url: &str, _from: u64, _sink: UpdaterSink<'_>) -> Result<(), String> {
		Err("unused".to_owned())
	}

	fn running_package(&self) -> Option<PackageVersion> {
		self.running_build.map(|build| {
			let mut package = PackageVersion::default();
			package.build = build;
			package
		})
	}

	fn runs_packages(&self) -> bool {
		self.runs_packages
	}
}

fn system(data_dir: &Path, running_build: Option<u64>, runs_packages: bool) -> System {
	let mut sys = System::default();
	sys.data_dir = Some(data_dir.to_path_buf());
	sys.updater = Some(Arc::new(FakeUpdater { runs_packages, running_build }));
	sys
}

fn context(data_dir: &Path, build: u64) -> CallContext {
	let running = if build == 1 { None } else { Some(build) };
	CallContext::capture(&system(data_dir, running, true)).unwrap()
}

fn package_name(file: PackageFile) -> &'static str {
	match file {
		PackageFile::Next => store::NEXT,
		PackageFile::Trying => store::TRYING,
		PackageFile::Current => store::CURRENT,
	}
}

fn put_package(data_dir: &Path, file: PackageFile, bytes: &[u8]) {
	let directory = store::updates_path(data_dir);
	fs::create_dir_all(&directory).unwrap();
	fs::write(directory.join(package_name(file)), bytes).unwrap();
}

fn package_bytes(data_dir: &Path, file: PackageFile) -> Option<Vec<u8>> {
	store::read_package(data_dir, file).unwrap()
}

fn test_policy(root: &SecretKey, minimum_build: u64) -> HostPolicy {
	HostPolicy::new("dev.oxidechat.nsh".to_owned(), 1, minimum_build, vec![root.public()], &["crypto".to_owned()])
}

fn signed_package(root: &SecretKey, release: &SecretKey, app_id: &str, build_number: u64, source: &str) -> Vec<u8> {
	let certificate = certify(root, &release.public(), &["*".to_owned()], 0, u64::MAX);
	let app = App {
		id: app_id.to_owned(),
		name: "OxideChat".to_owned(),
		version: "0.1.0".to_owned(),
		build: build_number,
	};
	build(&Contents::new(app, source).min_runtime(nsh_package::RUNTIME_VERSION), release, &certificate).unwrap()
}

fn installation<'a>(server: &'a str, sha256: &'a str, package: &'a nsh_package::VerifiedPackage, bytes: &'a [u8]) -> Installation<'a> {
	Installation {
		server,
		sha256,
		identity: &package.sha256,
		build: package.app.build,
		bytes,
	}
}

fn launcher_discards_next(accepted_build: u64, next_build: u64, current: Option<&store::PackageState>) -> bool {
	accepted_build == next_build && current.is_some_and(|current| current.build == next_build)
}

#[test]
fn origins_are_canonical_and_exact() {
	for valid in ["https://example.com", "http://127.0.0.1:8080", "https://[::1]:8443"] {
		assert_eq!(canonical_origin(valid).as_deref(), Some(valid));
	}
	for invalid in [
		"",
		"example.com",
		"ftp://example.com",
		"https://example.com/",
		"https://example.com/app",
		"https://example.com?x=1",
		"https://example.com#x",
		"https://user@example.com",
		"https://example.com:443",
		"HTTPS://EXAMPLE.COM",
		"https://user:pass@example.com",
	] {
		assert_eq!(canonical_origin(invalid), None, "{invalid}");
	}
}

#[test]
fn system_directory_and_running_package_are_captured() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let shell = system(data_dir, None, true);
	let captured = CallContext::capture(&shell).unwrap();
	assert_eq!(captured.data_dir, data_dir.to_path_buf());
	assert_eq!(captured.running, Some(RunningApp::InstalledShell));

	let downloaded = system(data_dir, Some(2), true);
	assert_eq!(CallContext::capture(&downloaded).unwrap().running, Some(RunningApp::Downloaded));

	let mut absent = System::default();
	absent.data_dir = Some(data_dir.to_path_buf());
	assert_eq!(RunningApp::current(&absent), None);
	assert!(CallContext::capture(&absent).is_err());

	let non_package = system(data_dir, None, false);
	assert_eq!(RunningApp::current(&non_package), None);
	assert!(CallContext::capture(&non_package).is_err());
}

#[test]
fn disconnected_origin_selection_requires_installed_shell() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let shell = context(data_dir, 1);
	let interface = context(data_dir, 2);
	assert!(authorize(&shell, server, None).is_ok());
	assert_eq!(authorize(&interface, server, None), Err(Failure::Invalid));

	let mut unknown = context(data_dir, 1);
	unknown.running = None;
	assert_eq!(authorize(&unknown, server, None), Err(Failure::Unsupported));
	let non_package = system(data_dir, None, false);
	assert!(CallContext::capture(&non_package).is_err());
	assert!(!RunningApp::Downloaded.is_installed_shell());

	let active = saved(server, &digest(17));
	store::write_connection(data_dir, Some(&active)).unwrap();
	assert!(authorize(&interface, server, Some(&digest(17))).is_ok());
	assert_eq!(authorize(&interface, "https://other.example.com", None), Err(Failure::Invalid));
	disconnect_commit(data_dir).unwrap();
	assert_eq!(authorize(&interface, server, None), Err(Failure::Invalid));
	assert!(authorize(&shell, server, None).is_ok());
}

#[test]
fn a_damaged_record_does_not_keep_the_shell_from_connecting() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://chat.example.com";
	store::write_connection(data_dir, Some(&saved(server, &digest(30)))).unwrap();
	put_package(data_dir, PackageFile::Current, b"left over");
	fs::write(store::record_path(data_dir), "{\"server\":1}").unwrap();

	assert_eq!(authorize(&context(data_dir, 3), server, None), Err(Failure::Damaged));
	assert!(package_bytes(data_dir, PackageFile::Current).is_some());

	assert_eq!(authorize(&context(data_dir, 1), server, None), Ok(None));
	assert_eq!(package_bytes(data_dir, PackageFile::Current), None);
	assert!(!store::record_path(data_dir).exists());
}

#[tokio::test]
async fn system_host_controls_initial_connection() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let body = format!(
		"{{\"version\":\"0.1.0\",\"runtime\":\"{}\",\"sha256\":\"{}\"}}",
		nsh_package::RUNTIME_VERSION,
		digest(22)
	)
	.into_bytes();
	let (server, handle) = http_server("200 OK", "", body, true);
	let found = Updates::check(server.clone(), system(data_dir, None, true)).await;
	let manifest: Manifest = serde_json::from_str(&found).unwrap();
	assert_eq!(manifest.sha256, digest(22));
	handle.join().unwrap();

	store::write_connection(data_dir, Some(&saved(&server, &digest(23)))).unwrap();
	disconnect_commit(data_dir).unwrap();
	let downloaded = Updates::check(server.clone(), system(data_dir, Some(2), true)).await;
	assert_eq!(downloaded, error_json(Failure::Invalid));

	let mut absent = System::default();
	absent.data_dir = Some(data_dir.to_path_buf());
	assert_eq!(Updates::check(server.clone(), absent).await, error_json(Failure::Unsupported));
	let non_package = Updates::check(server, system(data_dir, None, false)).await;
	assert_eq!(non_package, error_json(Failure::Unsupported));
}

#[test]
fn disconnect_invalidates_transport() {
	let directory = tempdir().unwrap();
	let sys = system(directory.path(), None, true);
	let before = Transport::epoch();
	assert_eq!(Updates::disconnect(sys), "ok");
	assert!(Transport::epoch() > before);
}

#[test]
fn manifests_validate_shape_runtime_and_digest() {
	let valid = Manifest {
		version: "0.1.0".to_owned(),
		runtime: nsh_package::RUNTIME_VERSION.to_owned(),
		sha256: digest(1),
	};
	assert_eq!(valid.validate(), Ok(()));
	assert_eq!(
		Manifest {
			sha256: "A".repeat(64),
			..valid.clone()
		}
		.validate(),
		Err(Failure::Unsupported)
	);
	assert_eq!(
		Manifest {
			runtime: "999.0.0".to_owned(),
			..valid.clone()
		}
		.validate(),
		Err(Failure::Outdated)
	);
	assert_eq!(
		Manifest {
			runtime: "0.11".to_owned(),
			..valid.clone()
		}
		.validate(),
		Err(Failure::Unsupported)
	);
	assert_eq!(
		Manifest {
			runtime: "0.11.1+build".to_owned(),
			..valid
		}
		.validate(),
		Err(Failure::Unsupported)
	);
	assert!(valid_digest(&digest(2)));
	assert!(!valid_digest("xyz"));
}

#[test]
fn public_connection_omits_private_rollback_state() {
	let mut connection = saved("https://example.com", &digest(3));
	connection.previous = Some(Box::new(SavedServer {
		server: "https://old.example.com".to_owned(),
		sha256: digest(4),
		servers: vec!["https://old.example.com".to_owned()],
		identity: digest(4),
		build: 2,
	}));
	connection.failed = Some(digest(5));
	let value: serde_json::Value = serde_json::from_str(&connection_json(&connection)).unwrap();
	let object = value.as_object().unwrap();
	assert_eq!(object.len(), 4);
	assert!(object.contains_key("server"));
	assert!(object.contains_key("sha256"));
	assert!(object.contains_key("servers"));
	assert_eq!(object.get("failed").and_then(serde_json::Value::as_str), Some(digest(5).as_str()));
	assert!(!object.contains_key("previous"));
	assert!(!object.contains_key("identity"));
}

#[test]
fn build_floor_is_configurable_and_allows_equal_builds() {
	let root = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let app = |id: &str, build: u64| App {
		id: id.to_owned(),
		name: "OxideChat".to_owned(),
		version: "0.1.0".to_owned(),
		build,
	};
	assert_eq!(policy.check_app(&app("dev.oxidechat.nsh", 2)), Ok(()));
	assert_eq!(policy.check_app(&app("dev.oxidechat.nsh", 1)), Err(Failure::Outdated));
	assert_eq!(policy.check_app(&app("other.app", 2)), Err(Failure::Unsupported));
	assert_eq!(test_policy(&root, 3).check_app(&app("dev.oxidechat.nsh", 2)), Err(Failure::Outdated));
	let shipped = HostPolicy::new("dev.oxidechat.nsh".to_owned(), 2, 2, vec![root.public()], &[]);
	assert_eq!(shipped.check_app(&app("dev.oxidechat.nsh", 2)), Ok(()));
}

#[test]
fn record_roundtrip_and_snapshot_restore_are_atomic() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let mut original = saved("https://example.com", &digest(6));
	original.failed = Some(digest(7));
	store::write_connection(data_dir, Some(&original)).unwrap();
	put_package(data_dir, PackageFile::Next, b"old-package");
	put_package(data_dir, PackageFile::Trying, b"old-trying");
	put_package(data_dir, PackageFile::Current, b"old-current");
	store::write_fallback(data_dir, b"old-fallback").unwrap();
	let snapshot = store::Snapshot::capture(data_dir).unwrap();
	assert_eq!(store::read_connection(data_dir).unwrap(), Some(original.clone()));

	let replacement = saved("https://example.com", &digest(8));
	store::write_connection(data_dir, Some(&replacement)).unwrap();
	store::stage_package(data_dir, b"new-package").unwrap();
	put_package(data_dir, PackageFile::Trying, b"new-trying");
	put_package(data_dir, PackageFile::Current, b"new-current");
	store::write_fallback(data_dir, b"new-fallback").unwrap();
	store::restore_snapshot(data_dir, &snapshot).unwrap();
	assert_eq!(store::read_connection(data_dir).unwrap(), Some(original));
	assert_eq!(package_bytes(data_dir, PackageFile::Next), Some(b"old-package".to_vec()));
	assert_eq!(package_bytes(data_dir, PackageFile::Trying), Some(b"old-trying".to_vec()));
	assert_eq!(package_bytes(data_dir, PackageFile::Current), Some(b"old-current".to_vec()));
	assert_eq!(store::read_fallback(data_dir).unwrap(), Some(b"old-fallback".to_vec()));
	assert!(
		!fs::read_dir(store::updates_path(data_dir))
			.unwrap()
			.any(|entry| { entry.unwrap().file_name().to_str().is_some_and(|name| name.starts_with(".oxide-host-")) })
	);

	store::write_connection(data_dir, None).unwrap();
	assert_eq!(store::read_connection(data_dir).unwrap(), None);
}

#[test]
fn disconnect_clears_active_state_and_packages_but_not_trust() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let connection = saved("https://example.com", &digest(9));
	store::write_connection(data_dir, Some(&connection)).unwrap();
	for file in [PackageFile::Next, PackageFile::Trying, PackageFile::Current] {
		put_package(data_dir, file, b"package");
	}
	fs::File::create(store::updates_path(data_dir).join(store::NEXT))
		.unwrap()
		.set_len((net::MAX_PACKAGE_BYTES + 1) as u64)
		.unwrap();
	store::write_fallback(data_dir, b"fallback").unwrap();
	let trust = store::updates_path(data_dir).join("trust");
	fs::create_dir_all(&trust).unwrap();
	fs::write(trust.join("nsh-trust.json"), b"state").unwrap();
	fs::write(store::updates_path(data_dir).join("next.part"), b"partial").unwrap();
	fs::write(store::updates_path(data_dir).join(".oxide-host-interrupted.part"), b"partial").unwrap();

	disconnect_commit(data_dir).unwrap();
	let disconnected = store::read_connection(data_dir).unwrap().unwrap();
	assert!(!disconnected.active());
	assert!(disconnected.identity.is_empty());
	assert_eq!(disconnected.build, 0);
	assert!(store::read_fallback(data_dir).unwrap().is_none());
	assert_eq!(disconnected.server, connection.server);
	for file in [PackageFile::Next, PackageFile::Trying, PackageFile::Current] {
		assert_eq!(package_bytes(data_dir, file), None);
	}
	assert!(trust.join("nsh-trust.json").exists());
	assert!(!store::updates_path(data_dir).join("next.part").exists());
	assert!(!store::updates_path(data_dir).join(".oxide-host-interrupted.part").exists());
}

#[test]
fn verify_matches_raw_identity_and_allows_explicit_retry() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let old = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"old".repeat(1024));
	let new = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"new".repeat(1024));
	let old_raw = nsh_package::decompress(&old).unwrap();
	let new_raw = nsh_package::decompress(&new).unwrap();
	assert_ne!(old, old_raw);
	let old_connection = package_connection(server, &old);
	let new_connection = package_connection(server, &new);
	let old_digest = old_connection.sha256.clone();
	let new_digest = new_connection.sha256.clone();
	let old_identity = old_connection.identity.clone();
	let new_identity = new_connection.identity.clone();
	assert_ne!(old_digest, old_identity);
	assert_eq!(old_identity, nsh_package::identity(&old_raw).unwrap());
	let mut connection = new_connection;
	connection.previous = Some(Box::new(old_connection.saved()));
	store::write_connection(data_dir, Some(&connection)).unwrap();
	put_package(data_dir, PackageFile::Current, &old_raw);

	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
	let restored = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(restored.sha256, old_digest);
	assert_eq!(restored.identity, old_identity);
	assert_eq!(restored.failed.as_deref(), Some(new_digest.as_str()));
	let call = context(data_dir, 2);
	assert!(authorize(&call, server, Some(&new_digest)).is_ok());
	assert!(authorize(&call, server, Some(&old_digest)).is_ok());

	put_package(data_dir, PackageFile::Trying, &old_raw);
	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
	let healthy = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(healthy.failed.as_deref(), Some(new_digest.as_str()));
	assert_eq!(healthy.previous, None);

	let installation = Installation {
		server,
		sha256: &new_digest,
		identity: &new_identity,
		build: 2,
		bytes: &new,
	};
	let rollback = healthy.saved();
	let retry = next_connection(Some(&healthy), Some(&rollback), &installation);
	assert_eq!(retry.failed, None);
	store::write_connection(data_dir, Some(&retry)).unwrap();
	put_package(data_dir, PackageFile::Current, &new_raw);
	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
	let verified = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(verified.failed, None);
	assert_eq!(verified.previous, None);
}

#[test]
fn verify_preserves_rollback_until_trial_is_healthy() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let old = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"old".repeat(1024));
	let new = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"new".repeat(1024));
	let old_raw = nsh_package::decompress(&old).unwrap();
	let new_raw = nsh_package::decompress(&new).unwrap();
	let old_connection = package_connection(server, &old);
	let mut connection = package_connection(server, &new);
	connection.previous = Some(Box::new(old_connection.saved()));
	store::write_connection(data_dir, Some(&connection)).unwrap();
	put_package(data_dir, PackageFile::Trying, &new_raw);
	put_package(data_dir, PackageFile::Current, &old_raw);

	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
	let trial = store::read_connection(data_dir).unwrap().unwrap();
	assert!(trial.previous.is_some());

	fs::remove_file(store::updates_path(data_dir).join(store::TRYING)).unwrap();
	put_package(data_dir, PackageFile::Current, &new_raw);
	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
	let healthy = store::read_connection(data_dir).unwrap().unwrap();
	assert!(healthy.previous.is_none());
}

#[test]
fn verify_rejects_foreign_package_without_reactivating_origin() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let previous_failure = digest(19);
	let mut connection = saved(server, &digest(18));
	connection.failed = Some(previous_failure.clone());
	store::write_connection(data_dir, Some(&connection)).unwrap();
	let foreign = signed_package(&root, &release, "other.app", 2, "foreign");
	put_package(data_dir, PackageFile::Current, &foreign);

	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Rejected));
	let rejected = store::read_connection(data_dir).unwrap().unwrap();
	assert!(!rejected.active());
	assert!(rejected.identity.is_empty());
	assert_eq!(rejected.failed.as_deref(), Some(previous_failure.as_str()));
	assert_eq!(package_bytes(data_dir, PackageFile::Current), None);
}

#[test]
fn verify_rejects_cross_origin_rollback() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let old = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"old".repeat(1024));
	let old_raw = nsh_package::decompress(&old).unwrap();
	let old_connection = package_connection("https://old.example.com", &old);
	let failed = digest(20);
	let mut connection = saved("https://new.example.com", &failed);
	connection.previous = Some(Box::new(old_connection.saved()));
	store::write_connection(data_dir, Some(&connection)).unwrap();
	put_package(data_dir, PackageFile::Current, &old_raw);

	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Rejected));
	let rejected = store::read_connection(data_dir).unwrap().unwrap();
	assert!(!rejected.active());
	assert!(rejected.sha256.is_empty());
	assert_eq!(rejected.failed.as_deref(), Some(failed.as_str()));
	assert_eq!(package_bytes(data_dir, PackageFile::Current), None);
}

#[test]
fn verify_rejects_unexpected_signed_package() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	store::write_connection(data_dir, Some(&saved(server, &digest(21)))).unwrap();
	let unexpected = signed_package(&root, &release, "dev.oxidechat.nsh", 2, "unexpected");
	put_package(data_dir, PackageFile::Current, &unexpected);

	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Rejected));
	let rejected = store::read_connection(data_dir).unwrap().unwrap();
	assert!(!rejected.active());
	assert!(rejected.identity.is_empty());
	assert_eq!(package_bytes(data_dir, PackageFile::Current), None);
}

#[test]
fn verify_marks_missing_active_package_empty() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let failed = digest(10);
	store::write_connection(data_dir, Some(&saved(server, &failed))).unwrap();
	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Empty));
	let connection = store::read_connection(data_dir).unwrap().unwrap();
	assert!(!connection.active());
	assert!(connection.identity.is_empty());
	assert_eq!(connection.failed.as_deref(), Some(failed.as_str()));
}

#[test]
fn stale_commit_never_restages_a_package() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let original = saved(server, &digest(11));
	store::write_connection(data_dir, Some(&original)).unwrap();
	put_package(data_dir, PackageFile::Next, b"old");
	let before = store::Snapshot::capture(data_dir).unwrap();
	let calls = Cell::new(0);
	let sha256 = digest(12);
	let installation = Installation {
		server,
		sha256: &sha256,
		identity: &sha256,
		build: 2,
		bytes: b"new",
	};
	let call = context(data_dir, 2);
	let root = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let result = commit_install(&call, &policy, &installation, || {
		calls.set(calls.get() + 1);
		calls.get() >= 2
	});
	assert_eq!(result, Err(Failure::Stale));
	assert_eq!(store::read_connection(data_dir).unwrap(), Some(original));
	assert_eq!(package_bytes(data_dir, PackageFile::Next), Some(b"old".to_vec()));
	assert_eq!(before.next, Some(b"old".to_vec()));
}

#[test]
fn next_connection_preserves_recent_servers_and_rollback() {
	let mut previous = saved("https://old.example.com", &digest(13));
	previous.servers.push("https://other.example.com".to_owned());
	let rollback = previous.saved();
	let sha256 = digest(14);
	let identity = digest(15);
	let installation = Installation {
		server: "https://old.example.com",
		sha256: &sha256,
		identity: &identity,
		build: 2,
		bytes: b"new",
	};
	let next = next_connection(Some(&previous), Some(&rollback), &installation);
	assert_eq!(next.server, "https://old.example.com");
	assert_eq!(next.servers[0], "https://old.example.com");
	assert!(next.servers.contains(&"https://other.example.com".to_owned()));
	assert_eq!(next.identity, identity);
	assert_eq!(next.build, 2);
	assert_eq!(next.previous.as_ref().unwrap().sha256, digest(13));
	assert_eq!(next.failed, None);

	let cross_installation = Installation {
		server: "https://new.example.com",
		sha256: &sha256,
		identity: &identity,
		build: 2,
		bytes: b"new",
	};
	let cross = next_connection(Some(&previous), Some(&rollback), &cross_installation);
	assert!(cross.previous.is_none());
}

#[test]
fn equal_build_backup_avoids_launcher_duplicate_and_success_clears_it() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let a = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"a".repeat(1024));
	let b = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"b".repeat(1024));
	let a_connection = package_connection(server, &a);
	let b_connection = package_connection(server, &b);
	store::write_connection(data_dir, Some(&a_connection)).unwrap();
	put_package(data_dir, PackageFile::Current, &a);
	put_package(data_dir, PackageFile::Next, &b);
	let current_before = store::verified_package_state(&policy, data_dir, PackageFile::Current).unwrap();
	let next_before = store::verified_package_state(&policy, data_dir, PackageFile::Next).unwrap().unwrap();
	assert!(launcher_discards_next(a_connection.build, next_before.build, current_before.as_ref()));

	let verified_b = store::verify_package(&policy, data_dir, &b).unwrap();
	let installation = installation(server, &b_connection.sha256, &verified_b, &b);
	let call = context(data_dir, 2);
	commit_install(&call, &policy, &installation, || false).unwrap();
	assert_eq!(package_bytes(data_dir, PackageFile::Current), None);
	assert_eq!(package_bytes(data_dir, PackageFile::Next), Some(b.clone()));
	let fallback = store::read_fallback(data_dir).unwrap().unwrap();
	assert_eq!(nsh_package::identity(&fallback).unwrap(), a_connection.identity);
	let saved = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(saved.identity, b_connection.identity);
	assert_eq!(saved.previous.as_ref().unwrap().identity, a_connection.identity);
	let current_after = store::verified_package_state(&policy, data_dir, PackageFile::Current).unwrap();
	let next_after = store::verified_package_state(&policy, data_dir, PackageFile::Next).unwrap().unwrap();
	assert!(!launcher_discards_next(a_connection.build, next_after.build, current_after.as_ref()));

	store::remove_package(data_dir, PackageFile::Next).unwrap();
	put_package(data_dir, PackageFile::Current, &b);
	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
	assert!(store::read_fallback(data_dir).unwrap().is_none());
	let healthy = store::read_connection(data_dir).unwrap().unwrap();
	assert!(healthy.previous.is_none());
}

#[test]
fn pending_equal_build_verify_preserves_fallback_for_shell() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let a = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"a".repeat(1024));
	let b = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"b".repeat(1024));
	let a_connection = package_connection(server, &a);
	let b_connection = package_connection(server, &b);
	store::write_connection(data_dir, Some(&a_connection)).unwrap();
	put_package(data_dir, PackageFile::Current, &a);
	let verified_b = store::verify_package(&policy, data_dir, &b).unwrap();
	let installation = installation(server, &b_connection.sha256, &verified_b, &b);
	let call = context(data_dir, 2);
	commit_install(&call, &policy, &installation, || false).unwrap();
	assert_eq!(package_bytes(data_dir, PackageFile::Next), Some(b.clone()));

	let interface = context(data_dir, 2);
	assert_eq!(verify_commit(data_dir, &policy, interface.running.as_ref()), Ok(Verification::Rejected));
	assert_eq!(package_bytes(data_dir, PackageFile::Next), Some(b.clone()));
	assert_eq!(package_bytes(data_dir, PackageFile::Current), None);
	assert_eq!(
		nsh_package::identity(&store::read_fallback(data_dir).unwrap().unwrap()).unwrap(),
		a_connection.identity
	);
	let pending = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(pending.identity, b_connection.identity);
	assert_eq!(pending.previous.as_ref().unwrap().identity, a_connection.identity);

	let shell = context(data_dir, 1);
	assert_eq!(verify_commit(data_dir, &policy, shell.running.as_ref()), Ok(Verification::Restored));
	assert_eq!(package_bytes(data_dir, PackageFile::Next), None);
	assert_eq!(
		nsh_package::identity(&package_bytes(data_dir, PackageFile::Current).unwrap()).unwrap(),
		a_connection.identity
	);
	assert!(store::read_fallback(data_dir).unwrap().is_none());
	let restored = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(restored.identity, a_connection.identity);
	assert_eq!(restored.failed.as_deref(), Some(b_connection.sha256.as_str()));
	assert!(restored.previous.is_none());
	assert_eq!(verify_commit(data_dir, &policy, shell.running.as_ref()), Ok(Verification::Verified));
}

#[test]
fn failed_equal_build_trial_restores_a_exactly_once() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let a = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"a".repeat(1024));
	let b = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"b".repeat(1024));
	let a_connection = package_connection(server, &a);
	let b_connection = package_connection(server, &b);
	store::write_connection(data_dir, Some(&a_connection)).unwrap();
	put_package(data_dir, PackageFile::Current, &a);
	let verified_b = store::verify_package(&policy, data_dir, &b).unwrap();
	let installation = installation(server, &b_connection.sha256, &verified_b, &b);
	let call = context(data_dir, 2);
	commit_install(&call, &policy, &installation, || false).unwrap();
	store::remove_package(data_dir, PackageFile::Next).unwrap();
	put_package(data_dir, PackageFile::Trying, &b);

	let interface = context(data_dir, 2);
	assert_eq!(verify_commit(data_dir, &policy, interface.running.as_ref()), Ok(Verification::Verified));
	assert!(store::read_fallback(data_dir).unwrap().is_some());
	store::remove_package(data_dir, PackageFile::Trying).unwrap();
	let shell = context(data_dir, 1);
	assert_eq!(verify_commit(data_dir, &policy, shell.running.as_ref()), Ok(Verification::Restored));
	let restored_bytes = package_bytes(data_dir, PackageFile::Current).unwrap();
	assert_eq!(nsh_package::identity(&restored_bytes).unwrap(), a_connection.identity);
	assert!(store::read_fallback(data_dir).unwrap().is_none());
	let restored = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(restored.sha256, a_connection.sha256);
	assert_eq!(restored.identity, a_connection.identity);
	assert_eq!(restored.failed.as_deref(), Some(b_connection.sha256.as_str()));
	assert!(restored.previous.is_none());

	assert_eq!(verify_commit(data_dir, &policy, shell.running.as_ref()), Ok(Verification::Verified));
	assert!(authorize(&interface, server, Some(&b_connection.sha256)).is_ok());
}

#[test]
fn explicit_a_rollback_consumes_fallback() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let a = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"a".repeat(1024));
	let b = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"b".repeat(1024));
	let a_connection = package_connection(server, &a);
	let b_connection = package_connection(server, &b);
	store::write_connection(data_dir, Some(&a_connection)).unwrap();
	put_package(data_dir, PackageFile::Current, &a);
	let verified_b = store::verify_package(&policy, data_dir, &b).unwrap();
	let installation_b = installation(server, &b_connection.sha256, &verified_b, &b);
	let call = context(data_dir, 2);
	commit_install(&call, &policy, &installation_b, || false).unwrap();
	store::remove_package(data_dir, PackageFile::Next).unwrap();
	put_package(data_dir, PackageFile::Trying, &b);

	let verified_a = store::verify_package(&policy, data_dir, &a).unwrap();
	let installation_a = installation(server, &a_connection.sha256, &verified_a, &a);
	commit_install(&call, &policy, &installation_a, || false).unwrap();
	assert_eq!(package_bytes(data_dir, PackageFile::Trying), None);
	assert!(store::read_fallback(data_dir).unwrap().is_none());
	let restored_bytes = package_bytes(data_dir, PackageFile::Current).unwrap();
	assert_eq!(nsh_package::identity(&restored_bytes).unwrap(), a_connection.identity);
	let restored = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(restored.failed, None);
	assert!(restored.previous.is_none());
	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
}

#[test]
fn update_during_trial_keeps_original_fallback() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let a = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"a".repeat(1024));
	let b = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"b".repeat(1024));
	let c = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"c".repeat(1024));
	let a_connection = package_connection(server, &a);
	let b_connection = package_connection(server, &b);
	let c_connection = package_connection(server, &c);
	store::write_connection(data_dir, Some(&a_connection)).unwrap();
	put_package(data_dir, PackageFile::Current, &a);
	let verified_b = store::verify_package(&policy, data_dir, &b).unwrap();
	let installation_b = installation(server, &b_connection.sha256, &verified_b, &b);
	let call = context(data_dir, 2);
	commit_install(&call, &policy, &installation_b, || false).unwrap();
	store::remove_package(data_dir, PackageFile::Next).unwrap();
	put_package(data_dir, PackageFile::Trying, &b);

	let verified_c = store::verify_package(&policy, data_dir, &c).unwrap();
	let installation_c = installation(server, &c_connection.sha256, &verified_c, &c);
	commit_install(&call, &policy, &installation_c, || false).unwrap();
	let saved = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(saved.identity, c_connection.identity);
	assert_eq!(saved.previous.as_ref().unwrap().identity, a_connection.identity);
	assert_ne!(saved.previous.as_ref().unwrap().identity, b_connection.identity);
	let fallback = store::read_fallback(data_dir).unwrap().unwrap();
	assert_eq!(nsh_package::identity(&fallback).unwrap(), a_connection.identity);
	assert_eq!(package_bytes(data_dir, PackageFile::Current), None);
	assert_eq!(
		nsh_package::identity(&package_bytes(data_dir, PackageFile::Trying).unwrap()).unwrap(),
		b_connection.identity
	);
	assert_eq!(
		nsh_package::identity(&package_bytes(data_dir, PackageFile::Next).unwrap()).unwrap(),
		c_connection.identity
	);

	store::remove_package(data_dir, PackageFile::Trying).unwrap();
	store::remove_package(data_dir, PackageFile::Next).unwrap();
	put_package(data_dir, PackageFile::Trying, &c);
	let interface = context(data_dir, 2);
	assert_eq!(verify_commit(data_dir, &policy, interface.running.as_ref()), Ok(Verification::Verified));
	let trial = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(trial.previous.as_ref().unwrap().identity, a_connection.identity);
	assert_eq!(
		nsh_package::identity(&store::read_fallback(data_dir).unwrap().unwrap()).unwrap(),
		a_connection.identity
	);

	store::remove_package(data_dir, PackageFile::Trying).unwrap();
	let shell = context(data_dir, 1);
	assert_eq!(verify_commit(data_dir, &policy, shell.running.as_ref()), Ok(Verification::Restored));
	assert_eq!(
		nsh_package::identity(&package_bytes(data_dir, PackageFile::Current).unwrap()).unwrap(),
		a_connection.identity
	);
	assert!(store::read_fallback(data_dir).unwrap().is_none());
	let restored = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(restored.identity, a_connection.identity);
	assert_eq!(restored.failed.as_deref(), Some(c_connection.sha256.as_str()));
	assert!(restored.previous.is_none());
	assert_eq!(verify_commit(data_dir, &policy, shell.running.as_ref()), Ok(Verification::Verified));
}

#[test]
fn crash_after_record_before_current_remove_restores_record_without_restart_status() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let server = "https://example.com";
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let a = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"a".repeat(1024));
	let b = signed_package(&root, &release, "dev.oxidechat.nsh", 2, &"b".repeat(1024));
	let a_connection = package_connection(server, &a);
	let b_connection = package_connection(server, &b);
	let mut connection = b_connection.clone();
	connection.previous = Some(Box::new(a_connection.saved()));
	store::write_connection(data_dir, Some(&connection)).unwrap();
	put_package(data_dir, PackageFile::Current, &a);
	store::write_fallback(data_dir, &a).unwrap();

	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
	let restored = store::read_connection(data_dir).unwrap().unwrap();
	assert_eq!(restored.identity, a_connection.identity);
	assert_eq!(restored.failed.as_deref(), Some(b_connection.sha256.as_str()));
	assert!(store::read_fallback(data_dir).unwrap().is_none());
	assert_eq!(
		nsh_package::identity(&package_bytes(data_dir, PackageFile::Current).unwrap()).unwrap(),
		a_connection.identity
	);
	assert_eq!(verify_commit(data_dir, &policy, None), Ok(Verification::Verified));
}

#[test]
fn generation_and_commit_gate_are_exclusive() {
	let generation = Generation(0.into());
	let attempt = generation.next();
	assert!(!generation.stale(attempt));
	let _newer = generation.next();
	assert!(generation.stale(attempt));

	let runtime = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
	runtime.block_on(async {
		let gate = Semaphore::const_new(1);
		let permit = gate.acquire().await.unwrap();
		assert!(gate.try_acquire().is_err());
		drop(permit);
		assert!(gate.try_acquire().is_ok());
	});
}

#[test]
fn stock_verification_accepts_equal_builds_and_enforces_revocation() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let first = signed_package(&root, &release, "dev.oxidechat.nsh", 2, "first");
	let second = signed_package(&root, &release, "dev.oxidechat.nsh", 2, "second");
	assert_eq!(store::verify_package(&policy, data_dir, &first).unwrap().app.build, 2);
	assert_eq!(store::verify_package(&policy, data_dir, &second).unwrap().app.build, 2);

	let identity = nsh_package::identity(&first).unwrap();
	let mut trust = TrustStore::open(store::updates_path(data_dir).join("trust")).unwrap();
	trust.add_root(root.public());
	trust.update_revocations(revoke(&root, 1, &[], &[identity])).unwrap();
	assert_eq!(store::verify_package(&policy, data_dir, &first).unwrap_err(), Failure::Unsupported);
}

#[test]
fn stock_verification_rejects_tampering_wrong_app_and_old_build() {
	let directory = tempdir().unwrap();
	let data_dir = directory.path();
	let root = SecretKey::generate().unwrap();
	let release = SecretKey::generate().unwrap();
	let policy = test_policy(&root, 2);
	let package = signed_package(&root, &release, "dev.oxidechat.nsh", 2, "source");
	let mut tampered = package.clone();
	let last = tampered.len() - 1;
	tampered[last] ^= 1;
	assert_eq!(store::verify_package(&policy, data_dir, &tampered).unwrap_err(), Failure::Damaged);
	let wrong = signed_package(&root, &release, "other.app", 2, "source");
	assert_eq!(store::verify_package(&policy, data_dir, &wrong).unwrap_err(), Failure::Unsupported);
	let old = signed_package(&root, &release, "dev.oxidechat.nsh", 1, "source");
	assert_eq!(store::verify_package(&policy, data_dir, &old).unwrap_err(), Failure::Outdated);
}

fn http_server(status: &str, headers: &str, body: Vec<u8>, announce: bool) -> (String, thread::JoinHandle<()>) {
	let listener = TcpListener::bind("127.0.0.1:0").unwrap();
	let address = listener.local_addr().unwrap();
	let status = status.to_owned();
	let headers = headers.to_owned();
	let handle = thread::spawn(move || {
		let (mut stream, _) = listener.accept().unwrap();
		let mut request = [0; 4096];
		let _ = stream.read(&mut request);
		let length = if announce { format!("Content-Length: {}\r\n", body.len()) } else { String::new() };
		let head = format!("HTTP/1.1 {status}\r\n{length}{headers}Connection: close\r\n\r\n");
		let _ = stream.write_all(head.as_bytes());
		let _ = stream.write_all(&body);
	});
	(format!("http://{address}"), handle)
}

#[tokio::test]
async fn http_manifest_success_and_redirect_refusal() {
	let body = format!(
		"{{\"version\":\"0.1.0\",\"runtime\":\"{}\",\"sha256\":\"{}\"}}",
		nsh_package::RUNTIME_VERSION,
		digest(15)
	)
	.into_bytes();
	let (server, handle) = http_server("200 OK", "", body, true);
	let found = net::manifest(&server, None).await.unwrap();
	assert_eq!(found.sha256, digest(15));
	handle.join().unwrap();

	let (server, handle) = http_server("302 Found", "Location: https://other.example.com/app/interface.json\r\n", Vec::new(), true);
	assert_eq!(net::manifest(&server, None).await, Err(Failure::Unreachable));
	handle.join().unwrap();

	let (server, handle) = http_server("404 Not Found", "", Vec::new(), true);
	assert_eq!(net::manifest(&server, None).await, Err(Failure::Unsupported));
	handle.join().unwrap();
}

#[tokio::test]
async fn http_limits_announced_and_streamed_bodies() {
	let (server, handle) = http_server("200 OK", "", vec![b'x'; net::MAX_MANIFEST_BYTES + 1], true);
	assert_eq!(net::manifest(&server, None).await, Err(Failure::Damaged));
	handle.join().unwrap();

	let (server, handle) = http_server("200 OK", "", vec![b'x'; net::MAX_MANIFEST_BYTES + 1], false);
	assert_eq!(net::manifest(&server, None).await, Err(Failure::Damaged));
	handle.join().unwrap();
}

#[tokio::test]
async fn http_package_hash_mismatch_is_damaged() {
	let (server, handle) = http_server("200 OK", "", b"package".to_vec(), true);
	assert_eq!(net::package(&server, &digest(16), None).await, Err(Failure::Damaged));
	handle.join().unwrap();
}

#[test]
fn compiled_roots_are_public_keys() {
	let policy = super::policy::compiled_policy().unwrap();
	assert_eq!(policy.app_id, "dev.oxidechat.nsh");
	assert!(policy.minimum_build >= 3);
	assert!(!policy.roots.is_empty());
	assert!(policy.roots.iter().all(|root: &PublicKey| root.to_base64().len() == 44));
}
