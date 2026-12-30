use std::sync::OnceLock;

use nsh_package::{App, HostProfile, LinkedNshm, PublicKey, RUNTIME_VERSION};
use serde::{Deserialize, Serialize};
use sha2::{Digest as _, Sha256};
use url::Url;

pub(crate) const DEFAULT_MINIMUM_BUILD: u64 = 3;
pub(crate) const MAX_RECORD_BYTES: usize = 64 * 1024;
pub(crate) const MAX_SERVERS: usize = 32;

const HOST_PARTS: &[&str] = &[
	"editor",
	"diff",
	"rich-editor",
	"plot",
	"term",
	"emoji-picker",
	"zlib",
	"crypto",
	"extra-camera",
	"extra-location",
	"extra-photos",
	"extra-push",
	"extra-share",
	"extra-speech",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Failure {
	Invalid,
	Unreachable,
	Damaged,
	Unsupported,
	Outdated,
	Stale,
}

impl Failure {
	pub(crate) fn code(self) -> &'static str {
		match self {
			Self::Invalid => "invalid",
			Self::Unreachable => "unreachable",
			Self::Damaged => "damaged",
			Self::Unsupported => "unsupported",
			Self::Outdated => "outdated",
			Self::Stale => "stale",
		}
	}

	pub(crate) fn check_code(self) -> &'static str {
		match self {
			Self::Stale => "unreachable",
			other => other.code(),
		}
	}
}

pub(crate) type Result<T> = std::result::Result<T, Failure>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Manifest {
	pub(crate) version: String,
	pub(crate) runtime: String,
	pub(crate) sha256: String,
}

impl Manifest {
	pub(crate) fn validate(&self) -> Result<()> {
		if self.version.is_empty() || self.version.len() > 128 || self.version.trim() != self.version || !valid_runtime(&self.runtime) || !valid_digest(&self.sha256) {
			return Err(Failure::Unsupported);
		}
		if !nsh_package::version_at_least(RUNTIME_VERSION, &self.runtime) {
			return Err(Failure::Outdated);
		}
		Ok(())
	}
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SavedServer {
	pub(crate) server: String,
	pub(crate) sha256: String,
	pub(crate) servers: Vec<String>,
	pub(crate) identity: String,
	pub(crate) build: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Connection {
	pub(crate) server: String,
	pub(crate) sha256: String,
	pub(crate) servers: Vec<String>,
	pub(crate) identity: String,
	pub(crate) build: u64,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub(crate) previous: Option<Box<SavedServer>>,
	#[serde(default, skip_serializing_if = "Option::is_none")]
	pub(crate) failed: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct PublicConnection<'a> {
	pub(crate) server: &'a str,
	pub(crate) sha256: &'a str,
	pub(crate) servers: &'a [String],
	#[serde(skip_serializing_if = "Option::is_none")]
	pub(crate) failed: Option<&'a str>,
}

impl Connection {
	pub(crate) fn active(&self) -> bool {
		!self.sha256.is_empty()
	}

	pub(crate) fn public(&self) -> PublicConnection<'_> {
		PublicConnection {
			server: &self.server,
			sha256: &self.sha256,
			servers: &self.servers,
			failed: self.failed.as_deref(),
		}
	}

	pub(crate) fn saved(&self) -> SavedServer {
		SavedServer {
			server: self.server.clone(),
			sha256: self.sha256.clone(),
			servers: self.servers.clone(),
			identity: self.identity.clone(),
			build: self.build,
		}
	}

	pub(crate) fn from_saved(saved: SavedServer) -> Self {
		Self {
			server: saved.server,
			sha256: saved.sha256,
			servers: saved.servers,
			identity: saved.identity,
			build: saved.build,
			previous: None,
			failed: None,
		}
	}

	/// Forgets the interface and keeps the server and the list of servers.
	pub(crate) fn deactivate(&mut self) {
		self.sha256.clear();
		self.identity.clear();
		self.build = 0;
		self.previous = None;
	}

	pub(crate) fn validate(&self) -> Result<()> {
		validate_saved_fields(&self.server, &self.sha256, &self.servers, &self.identity, self.active())?;
		validate_build(self.build, self.active())?;
		if let Some(previous) = &self.previous {
			validate_saved(previous, true)?;
		}
		if self.failed.as_ref().is_some_and(|digest| !valid_digest(digest)) {
			return Err(Failure::Damaged);
		}
		Ok(())
	}
}

fn validate_saved(saved: &SavedServer, active: bool) -> Result<()> {
	validate_saved_fields(&saved.server, &saved.sha256, &saved.servers, &saved.identity, active)?;
	validate_build(saved.build, active)
}

fn validate_build(build: u64, active: bool) -> Result<()> {
	if active && build == 0 || !active && build != 0 {
		return Err(Failure::Damaged);
	}
	Ok(())
}

fn validate_saved_fields(server: &str, sha256: &str, servers: &[String], identity: &str, active: bool) -> Result<()> {
	if server.is_empty() {
		if active || !sha256.is_empty() || !identity.is_empty() || !servers.is_empty() {
			return Err(Failure::Damaged);
		}
		return Ok(());
	}
	if canonical_origin(server).as_deref() != Some(server) {
		return Err(Failure::Damaged);
	}
	if active && (!valid_digest(sha256) || !valid_digest(identity)) {
		return Err(Failure::Damaged);
	}
	if !active && (!sha256.is_empty() || !identity.is_empty()) {
		return Err(Failure::Damaged);
	}
	validate_servers(servers)?;
	if !servers.iter().any(|candidate| candidate == server) {
		return Err(Failure::Damaged);
	}
	Ok(())
}

fn validate_servers(servers: &[String]) -> Result<()> {
	if servers.len() > MAX_SERVERS {
		return Err(Failure::Damaged);
	}
	for (index, server) in servers.iter().enumerate() {
		if canonical_origin(server).as_deref() != Some(server.as_str()) || servers[..index].contains(server) {
			return Err(Failure::Damaged);
		}
	}
	Ok(())
}

pub(crate) fn connection_json(connection: &Connection) -> String {
	json(&connection.public())
}

pub(crate) fn error_json(error: Failure) -> String {
	json(&serde_json::json!({"error": error.check_code()}))
}

pub(crate) fn json<T: Serialize>(value: &T) -> String {
	serde_json::to_string(value).unwrap_or_else(|_| "null".to_owned())
}

pub(crate) fn canonical_origin(text: &str) -> Option<String> {
	let url = Url::parse(text).ok()?;
	if !matches!(url.scheme(), "http" | "https")
		|| url.host_str().is_none_or(str::is_empty)
		|| !url.username().is_empty()
		|| url.password().is_some()
		|| url.path() != "/"
		|| url.query().is_some()
		|| url.fragment().is_some()
	{
		return None;
	}
	let origin = url.origin().ascii_serialization();
	(origin == text).then_some(origin)
}

pub(crate) fn valid_digest(text: &str) -> bool {
	text.len() == 64 && text.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
	Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn valid_runtime(text: &str) -> bool {
	let core_end = text.find('-').unwrap_or(text.len());
	let core = &text[..core_end];
	let suffix = &text[core_end..];
	let mut parts = core.split('.');
	for _ in 0..3 {
		if !parts.next().is_some_and(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit())) {
			return false;
		}
	}
	if parts.next().is_some() {
		return false;
	}
	if suffix.is_empty() {
		return true;
	}
	let bytes = suffix.as_bytes();
	matches!(bytes.first(), Some(b'-')) && bytes.len() > 1 && bytes[1..].iter().all(|byte| byte.is_ascii_alphanumeric() || matches!(*byte, b'.' | b'-' | b'_'))
}

#[derive(Debug, Clone)]
pub(crate) struct HostPolicy {
	pub(crate) app_id: String,
	pub(crate) shipped_build: u64,
	pub(crate) minimum_build: u64,
	pub(crate) roots: Vec<PublicKey>,
	pub(crate) profile: HostProfile,
}

#[derive(Deserialize)]
struct Config {
	id: String,
	build: u64,
	#[serde(default)]
	features: Vec<String>,
	updater: UpdaterConfig,
}

#[derive(Deserialize)]
struct UpdaterConfig {
	packages: Option<PackagesConfig>,
}

#[derive(Deserialize)]
struct PackagesConfig {
	roots: Vec<String>,
}

impl HostPolicy {
	pub(crate) fn from_json(json: &str, minimum_build: u64) -> Result<Self> {
		let config: Config = serde_json::from_str(json).map_err(|_| Failure::Unsupported)?;
		if config.id.is_empty() || config.id == "." || config.id == ".." || config.id.contains(['/', '\\', ':', '\0']) {
			return Err(Failure::Unsupported);
		}
		let roots = config
			.updater
			.packages
			.ok_or(Failure::Unsupported)?
			.roots
			.iter()
			.map(|root| PublicKey::from_base64(root).map_err(|_| Failure::Unsupported))
			.collect::<Result<Vec<_>>>()?;
		if roots.is_empty() {
			return Err(Failure::Unsupported);
		}
		Ok(Self::new(config.id, config.build, minimum_build, roots, &config.features))
	}

	pub(crate) fn new(app_id: String, shipped_build: u64, minimum_build: u64, roots: Vec<PublicKey>, features: &[String]) -> Self {
		let mut profile = HostProfile::new(RUNTIME_VERSION);
		for part in HOST_PARTS {
			if features.iter().any(|feature| feature == part) {
				profile.parts.insert((*part).to_owned());
			}
		}
		profile.nshm.push(LinkedNshm::new(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION")));
		Self {
			app_id,
			shipped_build,
			minimum_build: minimum_build.max(shipped_build),
			roots,
			profile,
		}
	}

	pub(crate) fn check_app(&self, app: &App) -> Result<()> {
		if app.id != self.app_id {
			return Err(Failure::Unsupported);
		}
		if app.build < self.minimum_build || app.build < self.shipped_build {
			return Err(Failure::Outdated);
		}
		Ok(())
	}
}

pub(crate) fn compiled_policy() -> Result<&'static HostPolicy> {
	static POLICY: OnceLock<Result<HostPolicy>> = OnceLock::new();
	match POLICY.get_or_init(|| HostPolicy::from_json(super::NSH_CONFIG, DEFAULT_MINIMUM_BUILD)) {
		Ok(policy) => Ok(policy),
		Err(error) => Err(*error),
	}
}
