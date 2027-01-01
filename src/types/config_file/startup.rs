use super::apply::{Applied, ApplyError};
use super::check::{ResolvedAdmin, ResolvedConfig, read};
use super::entries::ConfigFileEntries;
use super::problem::{Problem, Segment, Severity};
use super::reference::References;
use crate::logging::{AuditLog, EntityType, LogEvent};
use crate::types::User;
use crate::utils::auth::hash_password_async;
use crate::utils::response::ErrorCode;
use chrono::{DateTime, Utc};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

/// Environment variable with the path of the configuration file.
pub const PATH_VARIABLE: &str = "OXIDECHAT_CONFIG";

/// Why the server cannot start with the configuration file.
#[derive(Debug, thiserror::Error)]
pub enum StartupError {
	#[error("{path} could not be read: {error}")]
	Unreadable { path: String, error: std::io::Error },
	#[error("{path} is not valid. Errors: {errors}. Nothing was changed.")]
	Invalid { path: String, errors: usize },
	#[error("{path} could not be applied, nothing was changed: {error}")]
	Apply { path: String, error: ApplyError },
	#[error("the first administrator could not be created: {0:?}")]
	Password(ErrorCode),
	#[error("the database could not be read or changed: {0}")]
	Database(#[from] sqlx::Error),
}

/// The configuration file that the server started with.
#[derive(Debug, Clone)]
pub struct LoadedConfigFile {
	pub path: String,
	pub loaded_at: DateTime<Utc>,
	/// What the server logged when it applied the file, apart from names it did not know yet.
	pub warnings: Vec<String>,
	hash: [u8; 32],
}

impl LoadedConfigFile {
	fn new(path: &str, text: &str, warnings: Vec<String>) -> Self {
		Self {
			path: path.to_owned(),
			loaded_at: Utc::now(),
			warnings,
			hash: Sha256::digest(text).into(),
		}
	}

	/// Whether the server started with this text.
	#[must_use]
	pub fn has_text(&self, text: &str) -> bool {
		self.hash == <[u8; 32]>::from(Sha256::digest(text))
	}
}

/// Applies the configuration file at `path` before the server starts, and prints what is wrong with it and what changed.
/// Without a file, everything an earlier file managed is left to the settings pages.
///
/// # Errors
/// Returns an error when the file cannot be read, has errors or cannot be applied; the server must not start then.
pub async fn load(pool: &PgPool, path: Option<&str>, variable: &(dyn Fn(&str) -> Option<String> + Sync)) -> Result<Option<LoadedConfigFile>, StartupError> {
	let Some(path) = path.filter(|path| !path.is_empty()) else {
		if ConfigFileEntries::release_all(pool).await? > 0 {
			println!("[CONFIG] {PATH_VARIABLE} is not set. What the configuration file managed can be changed in the settings pages again.");
		}
		return Ok(None);
	};
	let text = std::fs::read_to_string(path).map_err(|error| StartupError::Unreadable { path: path.to_owned(), error })?;
	let has_users = User::any_exist(pool).await?;
	let config = resolve(path, &text, variable, has_users)?;
	let applied = config.apply(pool).await.map_err(|error| StartupError::Apply { path: path.to_owned(), error })?;
	report(path, &applied);
	let loaded = LoadedConfigFile::new(path, &text, warnings_of(&applied));
	for warning in &loaded.warnings {
		eprintln!("[CONFIG] {warning}");
	}
	for (place, name) in &applied.unknown {
		eprintln!("[CONFIG] `{name}` ({place}) is not known yet. It is looked up again after every model sync.");
	}
	if let Some(admin) = config.first_admin.filter(|_| !has_users) {
		create_first_admin(pool, admin).await?;
	}
	Ok(Some(loaded))
}

/// Checks the file and prints its problems. The password of the first administrator may be gone once there are users.
fn resolve(path: &str, text: &str, variable: &dyn Fn(&str) -> Option<String>, has_users: bool) -> Result<ResolvedConfig, StartupError> {
	let (config, mut problems) = read(text, &References::required(variable));
	problems.retain(|problem| !has_users || !concerns_first_admin(problem));
	for problem in &problems {
		eprintln!("[CONFIG] {}", problem.describe(path));
	}
	let errors = problems.iter().filter(|problem| problem.severity == Severity::Error).count();
	if errors > 0 {
		return Err(StartupError::Invalid { path: path.to_owned(), errors });
	}
	Ok(config)
}

/// Whether the problem is only that the secrets of the first administrator are gone, which no longer matters once there
/// are users.
pub(super) fn concerns_first_admin(problem: &Problem) -> bool {
	matches!(problem.code, "env_not_set" | "file_not_readable") && problem.path.0.first() == Some(&Segment::from("first_admin"))
}

fn report(path: &str, applied: &Applied) {
	println!("[CONFIG] Applied {path}");
	if !applied.settings.is_empty() {
		println!("[CONFIG] Changed settings: {}", applied.settings.join(", "));
	}
	for (kind, changes) in &applied.changes {
		let label = kind.label();
		let removed = if kind.is_disabled_when_removed() { "No longer in the file and disabled" } else { "No longer in the file" };
		let lines = [
			("Created", &changes.created),
			("Taken over from the settings pages", &changes.adopted),
			("Updated", &changes.updated),
			(removed, &changes.removed),
		];
		for (action, names) in lines.iter().filter(|(_, names)| !names.is_empty()) {
			println!("[CONFIG] {action} ({label}): {}", names.join(", "));
		}
	}
}

/// What an administrator should know about the file besides unknown names, as sentences.
fn warnings_of(applied: &Applied) -> Vec<String> {
	let duplicates = applied
		.duplicates
		.iter()
		.map(|name| format!("Another provider outside the file is also named `{name}`. Rename or delete it in the settings pages."));
	let unpriced = applied
		.unpriced
		.iter()
		.map(|model| format!("The price of `{model}` does not count yet. No price is known for the model, so `price` needs both `input` and `output`."));
	let unreachable = applied.unreachable.iter().map(|(slug, error)| {
		format!("`sign_in.{slug}` was not changed, because its issuer could not be asked for its addresses ({error}). It is tried again at the next start.")
	});
	duplicates.chain(unpriced).chain(applied.notes.iter().cloned()).chain(unreachable).collect()
}

async fn create_first_admin(pool: &PgPool, admin: ResolvedAdmin) -> Result<(), StartupError> {
	let password_hash = hash_password_async(admin.password).await.map_err(StartupError::Password)?;
	let Some(user) = User::create_first_admin(pool, &admin.email, &admin.username, &password_hash).await? else {
		return Ok(());
	};
	user.initialize_defaults(&mut *pool.acquire().await?).await?;
	AuditLog::log(pool, LogEvent::AdminSetup, Some(user.id), Some(EntityType::User), Some(user.id));
	println!("[CONFIG] Created the first administrator");
	Ok(())
}
