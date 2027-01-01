//! Global application configuration for `OxideChat`.
//!
//! Provides a global configuration store that:
//! - Loads configuration from database once at startup
//! - Can be accessed globally via `Config::get()`
//! - Supports reloading configuration at runtime

use crate::i18n::Language;
use crate::logging::AuditLog;
use crate::types::config_file::ConfigFileEntries;
use crate::utils::response::ErrorCode;
use crate::types::{
	AppError, AssignmentKind, AssignmentTarget, AssignmentsResponse, AttachmentSettings, Chat, GuardSettings, ImageSettings, ImagesPageAccess, ImagesStatus, InteractiveUiSettings, ProviderRoutingSettings, Registration, ReplaceAssignmentsRequest,
	StorageSettings, SubagentSettings, TemporaryChatSettings, ThemeCssVars, TitleGeneration, UpdateGlobalConfigRequest,
};
use arc_swap::ArcSwap;
use sqlx::PgPool;
use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};
use uuid::Uuid;

/// Global config instance
static CONFIG: OnceLock<Config> = OnceLock::new();

/// Database row for application configuration
#[derive(sqlx::FromRow)]
struct ConfigRow {
	key: String,
	value: String,
}

/// Setting whose change also moves the expiry of existing chats.
const GUARD_RETENTION: &str = "guard_event_retention_days";
const TEMPORARY_CHAT_RETENTION: &str = "temporary_chat_retention_hours";

/// What a setting was stored as and is stored as now; `None` is the default.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct SettingChange {
	pub before: Option<String>,
	pub after: Option<String>,
}

/// Configuration values loaded from database
#[derive(Debug, Clone)]
pub struct ConfigValues {
	pub language: Language,
	pub default_theme: ThemeCssVars,
	/// Chat provider selector and upstream provider allowlist; teams may override both.
	pub provider_routing: ProviderRoutingSettings,
	/// Instance-wide default model. Applied when neither user nor team default is set.
	pub default_model_id: Option<Uuid>,
	/// Instance name shown instead of `OxideChat`.
	pub instance_name: Option<String>,
	/// Image shown as the favicon and app icon instead of the `OxideChat` logo.
	pub instance_icon_id: Option<Uuid>,
	/// Generated chat titles; off by default.
	pub title_generation: TitleGeneration,
	/// Subagent limits and default model.
	pub subagents: SubagentSettings,
	/// Local sign-up with email and password.
	pub registration: Registration,
	/// The storage quota for users' files; unlimited by default.
	pub storage: StorageSettings,
	/// Whether original PDFs are kept and sent to models that read them; off by default.
	pub attachments: AttachmentSettings,
	/// How long temporary chats are kept.
	pub temporary_chats: TemporaryChatSettings,
	/// Where native interactive UI answers are enabled in web chat.
	pub interactive_ui: InteractiveUiSettings,
	/// Global default conversation starters for regular models; `None` uses the built-in ones, an empty list (the default) shows none.
	pub default_starters: Option<Vec<String>>,
	/// How long guard events are kept.
	pub guard: GuardSettings,
	/// The Images page; on by default.
	pub images: ImageSettings,
	/// Who may use the Images page while it is on.
	pub image_access: ImagesPageAccess,
}

impl Default for ConfigValues {
	fn default() -> Self {
		Self {
			language: Language::En,
			default_theme: ThemeCssVars::default(),
			provider_routing: ProviderRoutingSettings::default(),
			default_model_id: None,
			instance_name: None,
			instance_icon_id: None,
			title_generation: TitleGeneration::default(),
			subagents: SubagentSettings::default(),
			registration: Registration::default(),
			storage: StorageSettings::default(),
			attachments: AttachmentSettings::default(),
			temporary_chats: TemporaryChatSettings::default(),
			interactive_ui: InteractiveUiSettings::default(),
			default_starters: Some(Vec::new()),
			guard: GuardSettings::default(),
			images: ImageSettings::default(),
			image_access: ImagesPageAccess::default(),
		}
	}
}

/// Global configuration service.
///
/// Initialize once at startup with `Config::init()`, then access via `Config::get()`.
pub struct Config {
	values: ArcSwap<ConfigValues>,
}

impl std::fmt::Debug for Config {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("Config").finish()
	}
}

impl Config {
	/// Initialize the global config instance.
	///
	/// Call this once at startup after database connection is established.
	///
	/// Later calls are ignored; the first initialization wins.
	///
	/// # Errors
	/// Returns an error when the configuration cannot be read or a stored setting is invalid.
	pub async fn init(pool: &PgPool) -> Result<(), sqlx::Error> {
		let values = Self::load_from_db(pool).await?;
		let instance = Self {
			values: ArcSwap::new(Arc::new(values)),
		};
		let _ = CONFIG.set(instance);
		Ok(())
	}

	/// Reload configuration from the database.
	///
	/// Use this when configuration has been modified via admin endpoints.
	///
	/// # Errors
	/// Returns an error when the configuration cannot be read or a stored setting is invalid; the
	/// previous configuration stays active then.
	pub async fn reload(&self, pool: &PgPool) -> Result<(), sqlx::Error> {
		let values = Self::load_from_db(pool).await?;
		self.values.store(Arc::new(values));
		Ok(())
	}

	/// Get the global config instance.
	///
	/// Panics if `init()` hasn't been called yet.
	#[must_use]
	pub fn get() -> &'static Self {
		CONFIG.get().expect("Config not initialized. Call Config::init() at startup.")
	}

	/// Get the default language.
	#[must_use]
	pub fn language(&self) -> Language {
		self.values.load().language
	}

	/// Get the default theme.
	#[must_use]
	pub fn default_theme(&self) -> ThemeCssVars {
		self.values.load().default_theme.clone()
	}

	/// Get the installation's upstream provider routing settings.
	#[must_use]
	pub fn provider_routing(&self) -> ProviderRoutingSettings {
		self.values.load().provider_routing.clone()
	}

	/// Get the instance-wide default model ID, if configured.
	#[must_use]
	pub fn default_model_id(&self) -> Option<Uuid> {
		self.values.load().default_model_id
	}

	/// Get the instance name, if an admin set one.
	#[must_use]
	pub fn instance_name(&self) -> Option<String> {
		self.values.load().instance_name.clone()
	}

	/// Get the image ID of the instance icon, if an admin set one.
	#[must_use]
	pub fn instance_icon_id(&self) -> Option<Uuid> {
		self.values.load().instance_icon_id
	}

	/// Get the chat title generation setting.
	#[must_use]
	pub fn title_generation(&self) -> TitleGeneration {
		self.values.load().title_generation
	}

	/// Get the subagent limits and default model.
	#[must_use]
	pub fn subagents(&self) -> SubagentSettings {
		self.values.load().subagents
	}

	/// Get the local registration setting.
	#[must_use]
	pub fn registration(&self) -> Registration {
		self.values.load().registration
	}

	/// Get the storage quota for users' files.
	#[must_use]
	pub fn storage(&self) -> StorageSettings {
		self.values.load().storage
	}

	/// Get the chat attachment settings.
	#[must_use]
	pub fn attachments(&self) -> AttachmentSettings {
		self.values.load().attachments
	}

	/// Get the temporary chat settings.
	#[must_use]
	pub fn temporary_chats(&self) -> TemporaryChatSettings {
		self.values.load().temporary_chats
	}

	/// Get the interactive UI scope settings.
	#[must_use]
	pub fn interactive_ui(&self) -> InteractiveUiSettings {
		self.values.load().interactive_ui.clone()
	}

	/// Get the global default conversation starters; `None` means the localized built-in ones.
	#[must_use]
	pub fn default_starters(&self) -> Option<Vec<String>> {
		self.values.load().default_starters.clone()
	}

	/// Whether interactive UI answers are enabled for a model on `provider_id`, read without copying the scope.
	#[must_use]
	pub fn interactive_ui_applies(&self, provider_id: &Uuid, model_id: &Uuid) -> bool {
		self.values.load().interactive_ui.applies_to(provider_id, model_id)
	}

	/// Lists the providers and models that have interactive UI enabled, resolved against existing rows.
	///
	/// # Errors
	/// Returns a database error when the lookup fails.
	pub async fn interactive_ui_assignments(pool: &PgPool, settings: &InteractiveUiSettings) -> Result<AssignmentsResponse, sqlx::Error> {
		let mut targets: Vec<AssignmentTarget> = Vec::with_capacity(settings.provider_ids.len() + settings.model_ids.len());
		if !settings.provider_ids.is_empty() {
			let providers: Vec<(Uuid, String)> = sqlx::query_as("SELECT id, name FROM providers WHERE owner_id IS NULL AND id = ANY($1) ORDER BY lower(name), id")
				.bind(&settings.provider_ids)
				.fetch_all(pool)
				.await?;
			targets.extend(providers.into_iter().map(|(id, label)| (AssignmentKind::Provider, id, label, false).into()));
		}
		if !settings.model_ids.is_empty() {
			let models: Vec<(Uuid, String)> = sqlx::query_as(
				r#"
				SELECT m.id, p.name || ' / ' || m.display_name
				FROM models m
				JOIN providers p ON p.id = m.provider_id AND p.owner_id IS NULL
				WHERE m.id = ANY($1)
				ORDER BY lower(p.name || ' / ' || m.display_name), m.id
				"#,
			)
			.bind(&settings.model_ids)
			.fetch_all(pool)
			.await?;
			targets.extend(models.into_iter().map(|(id, label)| (AssignmentKind::Model, id, label, false).into()));
		}
		Ok(AssignmentsResponse {
			kinds: InteractiveUiSettings::ASSIGNMENT_KINDS.to_vec(),
			single: false,
			roles: Vec::new(),
			targets,
		})
	}

	/// Replaces the providers and models enabled for interactive UI in one transaction and reloads config when initialized.
	///
	/// # Errors
	/// Returns `ValidationFailed` if any target ID does not exist, `ManagedByConfigFile` when the list that changes comes
	/// from the configuration file, or a database error.
	pub async fn replace_interactive_ui_assignments(pool: &PgPool, actor_id: &Uuid, req: &ReplaceAssignmentsRequest) -> Result<InteractiveUiSettings, AppError> {
		let (mut provider_ids, mut model_ids) = (req.ids(AssignmentKind::Provider), req.ids(AssignmentKind::Model));
		provider_ids.sort_unstable();
		model_ids.sort_unstable();
		let mut tx = pool.begin().await?;
		let before: Vec<(String, String)> =
			sqlx::query_as("SELECT key, value FROM app_config WHERE key IN ('interactive_ui_providers', 'interactive_ui_models') FOR UPDATE")
				.fetch_all(&mut *tx)
				.await?;
		if !provider_ids.is_empty() {
			let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM providers WHERE owner_id IS NULL AND id = ANY($1)")
				.bind(&provider_ids)
				.fetch_one(&mut *tx)
				.await?;
			if count != provider_ids.len() as i64 {
				return Err(ErrorCode::ValidationFailed.into());
			}
		}
		if !model_ids.is_empty() {
			let count: i64 = sqlx::query_scalar(
				r#"
				SELECT COUNT(*) FROM models m
				JOIN providers p ON p.id = m.provider_id AND p.owner_id IS NULL
				LEFT JOIN model_configs mc ON mc.model_id = m.id AND mc.owner_id IS NULL
				WHERE m.id = ANY($1)
				  AND model_serves_chat(COALESCE(mc.capabilities, m.capabilities, '[]'::jsonb), COALESCE(mc.output_modalities, m.output_modalities, '[]'::jsonb))
				"#,
			)
			.bind(&model_ids)
			.fetch_one(&mut *tx)
			.await?;
			if count != model_ids.len() as i64 {
				return Err(ErrorCode::ValidationFailed.into());
			}
		}
		let stored = |key: &str| -> Vec<Uuid> { before.iter().find(|(k, _)| k == key).and_then(|(_, v)| serde_json::from_str(v).ok()).unwrap_or_default() };
		let lists = [("interactive_ui_providers", &provider_ids), ("interactive_ui_models", &model_ids)];
		let changed: Vec<&str> = lists.iter().filter(|(key, ids)| !same_ids(stored(key), ids)).map(|(key, _)| *key).collect();
		if ConfigFileEntries::manages_settings(&mut *tx, &changed).await? {
			return Err(ErrorCode::ManagedByConfigFile.into());
		}
		let providers_json = serde_json::to_string(&provider_ids).map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
		let models_json = serde_json::to_string(&model_ids).map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
		Self::upsert_config(&mut *tx, "interactive_ui_providers", &providers_json).await?;
		Self::upsert_config(&mut *tx, "interactive_ui_models", &models_json).await?;
		let metadata = serde_json::json!({
			"setting": "interactive_ui",
			"before": {"provider_ids": stored("interactive_ui_providers"), "model_ids": stored("interactive_ui_models")},
			"after": {"provider_ids": provider_ids, "model_ids": model_ids},
		});
		AuditLog::write_config(&mut tx, Some(actor_id), &metadata).await?;
		tx.commit().await?;
		let values = Self::load_from_db(pool).await?;
		if let Some(config) = CONFIG.get() {
			config.values.store(Arc::new(values.clone()));
		}
		Ok(values.interactive_ui)
	}

	/// Get the Images page setting.
	#[must_use]
	pub fn images(&self) -> ImageSettings {
		self.values.load().images
	}

	/// Get who may use the Images page while it is on.
	#[must_use]
	pub fn image_access(&self) -> ImagesPageAccess {
		self.values.load().image_access.clone()
	}

	/// Whether the Images page is on and the user may use it.
	///
	/// # Errors
	/// Returns a database error when the user's teams cannot be read.
	pub async fn allows_images(&self, pool: &PgPool, user_id: &Uuid) -> Result<bool, sqlx::Error> {
		let values = self.values.load_full();
		Ok(values.images.enabled && values.image_access.includes(pool, user_id).await?)
	}

	/// The Images page as `user_id` gets it, or a visitor who is not signed in.
	///
	/// # Errors
	/// Returns a database error when the user's teams cannot be read.
	pub async fn images_status(&self, pool: &PgPool, user_id: Option<&Uuid>) -> Result<ImagesStatus, sqlx::Error> {
		Ok(ImagesStatus {
			enabled: self.images().enabled,
			available: match user_id {
				Some(user_id) => self.allows_images(pool, user_id).await?,
				None => false,
			},
		})
	}

	/// Stores who may use the Images page, audited in the same transaction, and reloads config.
	///
	/// # Errors
	/// Returns `ValidationFailed` when a team or user does not exist, `ManagedByConfigFile` when the configuration file sets who
	/// may use the page, and database errors.
	pub async fn replace_image_access(&self, pool: &PgPool, actor_id: &Uuid, access: &ImagesPageAccess) -> Result<(), AppError> {
		let mut tx = pool.begin().await?;
		let existing: i64 = sqlx::query_scalar("SELECT (SELECT COUNT(*) FROM teams WHERE id = ANY($1)) + (SELECT COUNT(*) FROM users WHERE id = ANY($2))")
			.bind(&access.team_ids)
			.bind(&access.user_ids)
			.fetch_one(&mut *tx)
			.await?;
		if usize::try_from(existing).ok() != Some(access.team_ids.len() + access.user_ids.len()) {
			return Err(ErrorCode::ValidationFailed.into());
		}
		let stored: Option<String> = sqlx::query_scalar("SELECT value FROM app_config WHERE key = 'image_access' FOR UPDATE").fetch_optional(&mut *tx).await?;
		let before: ImagesPageAccess = stored.and_then(|value| serde_json::from_str(&value).ok()).unwrap_or_default();
		if !before.is_same(access) && ConfigFileEntries::manages_settings(&mut *tx, &["image_access"]).await? {
			return Err(ErrorCode::ManagedByConfigFile.into());
		}
		let json = serde_json::to_string(access).map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
		Self::upsert_config(&mut *tx, "image_access", &json).await?;
		let metadata = serde_json::json!({"setting": "image_access", "before": before, "after": access});
		AuditLog::write_config(&mut tx, Some(actor_id), &metadata).await?;
		tx.commit().await?;
		Ok(self.reload(pool).await?)
	}

	/// Get the guard settings.
	#[must_use]
	pub fn guard(&self) -> GuardSettings {
		self.values.load().guard
	}

	/// Stores the guard settings and reloads config.
	///
	/// # Errors
	/// Returns `ManagedByConfigFile` when the configuration file sets them, and an error if the database write fails.
	pub async fn set_guard(&self, pool: &PgPool, settings: GuardSettings) -> Result<(), AppError> {
		let mut tx = pool.begin().await?;
		Self::upsert_config(&mut *tx, GUARD_RETENTION, &settings.retention_days.to_string()).await?;
		if ConfigFileEntries::manages_settings(&mut *tx, &[GUARD_RETENTION]).await? {
			return Err(ErrorCode::ManagedByConfigFile.into());
		}
		tx.commit().await?;
		Ok(self.reload(pool).await?)
	}

	/// Store the given settings and an audit row with what changed in one transaction and reload config.
	///
	/// # Errors
	/// Returns `ManagedByConfigFile` when a setting would change that the configuration file sets, and an error if
	/// serialization or a database write fails; nothing is changed then.
	pub async fn apply_update(&self, pool: &PgPool, actor_id: &Uuid, req: &UpdateGlobalConfigRequest) -> Result<(), AppError> {
		let mut tx = pool.begin().await?;
		let before = Self::lock_stored(&mut tx).await?;
		Self::store_update(&mut tx, req).await?;
		let after = Self::lock_stored(&mut tx).await?;
		let (old, new) = (Self::differing(&before, &after), Self::differing(&after, &before));
		let changed: Vec<&str> = old.keys().chain(new.keys()).map(|key| key.as_str()).collect();
		if ConfigFileEntries::manages_settings(&mut *tx, &changed).await? {
			return Err(ErrorCode::ManagedByConfigFile.into());
		}
		let metadata = serde_json::json!({"before": old, "after": new});
		AuditLog::write_config(&mut tx, Some(actor_id), &metadata).await?;
		tx.commit().await?;
		Ok(self.reload(pool).await?)
	}

	async fn store_update(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, req: &UpdateGlobalConfigRequest) -> Result<(), sqlx::Error> {
		Self::store_settings(tx, req).await?;
		Self::store_chat_settings(tx, req).await?;
		Self::store_registration(tx, req.registration).await?;
		if let Some(images) = req.images {
			Self::upsert_config(&mut **tx, "images_enabled", if images.enabled { "true" } else { "false" }).await?;
		}
		if let Some(storage) = req.storage {
			Self::set_or_clear(tx, "storage_quota_mb", Some(&storage.quota_mb.map(|mb| mb.to_string()))).await?;
		}
		Ok(())
	}

	/// Stores settings the configuration file sets, by their key, where `None` clears one, and returns the settings that
	/// changed with their old and new value.
	///
	/// # Errors
	/// Returns a database error when a read or write fails.
	pub async fn store_managed(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, settings: &BTreeMap<String, Option<String>>) -> Result<BTreeMap<String, SettingChange>, sqlx::Error> {
		let before = Self::lock_stored(tx).await?;
		let mut changes = BTreeMap::new();
		for (key, value) in settings {
			if before.get(key) == value.as_ref() {
				continue;
			}
			Self::set_or_clear(tx, key, Some(value)).await?;
			if key == TEMPORARY_CHAT_RETENTION
				&& let Some(retention_hours) = value.as_ref().and_then(|value| value.parse().ok())
			{
				Chat::shorten_temporary(&mut **tx, TemporaryChatSettings { retention_hours }).await?;
			}
			changes.insert(
				key.clone(),
				SettingChange {
					before: before.get(key).cloned(),
					after: value.clone(),
				},
			);
		}
		Ok(changes)
	}

	/// The image ID of the app icon as stored, read before the configuration is loaded.
	///
	/// # Errors
	/// Returns a database error when the query fails.
	pub async fn stored_icon(pool: &PgPool) -> Result<Option<Uuid>, sqlx::Error> {
		let id: Option<String> = sqlx::query_scalar("SELECT value FROM app_config WHERE key = 'instance_icon_id'").fetch_optional(pool).await?;
		Ok(id.and_then(|id| Uuid::parse_str(&id).ok()))
	}

	/// The entries of `settings` that `other` lacks or stores with another value.
	fn differing<'a>(settings: &'a BTreeMap<String, String>, other: &BTreeMap<String, String>) -> BTreeMap<&'a String, &'a String> {
		settings.iter().filter(|(key, value)| other.get(*key) != Some(*value)).collect()
	}

	/// Every stored setting, locked until the transaction ends.
	async fn lock_stored(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>) -> Result<BTreeMap<String, String>, sqlx::Error> {
		let rows: Vec<(String, String)> = sqlx::query_as("SELECT key, value FROM app_config ORDER BY key FOR UPDATE").fetch_all(&mut **tx).await?;
		Ok(rows.into_iter().collect())
	}

	async fn store_chat_settings(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, req: &UpdateGlobalConfigRequest) -> Result<(), sqlx::Error> {
		Self::store_title_generation(tx, req.title_generation.as_ref()).await?;
		if let Some(subagents) = req.subagents {
			Self::store_subagents(tx, subagents).await?;
		}
		if let Some(attachments) = req.attachments {
			Self::upsert_config(&mut **tx, "attachments_native_pdf", if attachments.native_pdf { "true" } else { "false" }).await?;
		}
		if let Some(temporary) = req.temporary_chats {
			Self::upsert_config(&mut **tx, TEMPORARY_CHAT_RETENTION, &temporary.retention_hours.to_string()).await?;
			Chat::shorten_temporary(&mut **tx, temporary).await?;
		}
		if let Some(interactive_ui) = req.interactive_ui {
			Self::upsert_config(&mut **tx, "interactive_ui_all_models", if interactive_ui.all_models { "true" } else { "false" }).await?;
		}
		if let Some(starters) = &req.default_starters {
			let json = serde_json::to_string(starters).map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
			Self::upsert_config(&mut **tx, "default_starters", &json).await?;
		}
		Ok(())
	}

	async fn store_settings(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, req: &UpdateGlobalConfigRequest) -> Result<(), sqlx::Error> {
		if let Some(theme) = &req.default_theme {
			let json = serde_json::to_string(theme).map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
			Self::upsert_config(&mut **tx, "default_theme", &json).await?;
		}
		if let Some(routing) = &req.provider_routing {
			Self::upsert_config(&mut **tx, "enable_provider_selector", if routing.selector_enabled { "true" } else { "false" }).await?;
			let allowed = Some(&routing.allowed_providers)
				.filter(|lists| !lists.is_empty())
				.map(serde_json::to_string)
				.transpose()
				.map_err(|e| sqlx::Error::Protocol(e.to_string()))?;
			Self::set_or_clear(tx, "allowed_upstream_providers", Some(&allowed)).await?;
		}
		if let Some(language) = req.language {
			Self::upsert_config(&mut **tx, "language", language.as_str()).await?;
		}
		if let Some(instance) = &req.instance {
			Self::set_or_clear(tx, "instance_name", instance.name.as_ref()).await?;
			let icon_id = instance.icon_id.map(|id| id.map(|id| id.to_string()));
			Self::set_or_clear(tx, "instance_icon_id", icon_id.as_ref()).await?;
		}
		let default_model_id = req.default_model_id.map(|id| id.map(|id| id.to_string()));
		Self::set_or_clear(tx, "default_model_id", default_model_id.as_ref()).await
	}

	async fn store_registration(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, registration: Option<Registration>) -> Result<(), sqlx::Error> {
		let Some(registration) = registration else {
			return Ok(());
		};
		Self::upsert_config(&mut **tx, "registration_enabled", if registration.enabled { "true" } else { "false" }).await
	}

	async fn store_title_generation(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, title: Option<&TitleGeneration>) -> Result<(), sqlx::Error> {
		let Some(title) = title else {
			return Ok(());
		};
		Self::upsert_config(&mut **tx, "title_generation_enabled", if title.enabled { "true" } else { "false" }).await?;
		Self::set_or_clear(tx, "title_model_id", Some(&title.model_id.map(|id| id.to_string()))).await
	}

	async fn store_subagents(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, subagents: SubagentSettings) -> Result<(), sqlx::Error> {
		Self::upsert_config(&mut **tx, "subagents_max_concurrent", &subagents.max_concurrent.to_string()).await?;
		Self::upsert_config(&mut **tx, "subagents_max_per_turn", &subagents.max_per_turn.to_string()).await?;
		Self::upsert_config(&mut **tx, "subagents_generate_titles", if subagents.generate_titles { "true" } else { "false" }).await?;
		Self::set_or_clear(tx, "subagents_default_model_id", Some(&subagents.default_model_id.map(|id| id.to_string()))).await
	}

	async fn set_or_clear(tx: &mut sqlx::Transaction<'_, sqlx::Postgres>, key: &str, value: Option<&Option<String>>) -> Result<(), sqlx::Error> {
		match value {
			None => Ok(()),
			Some(Some(value)) if !value.trim().is_empty() => Self::upsert_config(&mut **tx, key, value.trim()).await,
			Some(_) => {
				sqlx::query("DELETE FROM app_config WHERE key = $1").bind(key).execute(&mut **tx).await?;
				Ok(())
			}
		}
	}

	async fn upsert_config<'e, E: sqlx::PgExecutor<'e>>(executor: E, key: &str, value: &str) -> Result<(), sqlx::Error> {
		sqlx::query(
			r#"
			INSERT INTO app_config (key, value)
			VALUES ($1, $2)
			ON CONFLICT (key) DO UPDATE SET value = $2
			"#,
		)
		.bind(key)
		.bind(value)
		.execute(executor)
		.await?;
		Ok(())
	}

	/// Load configuration from database.
	#[allow(clippy::cognitive_complexity)]
	async fn load_from_db(pool: &PgPool) -> Result<ConfigValues, sqlx::Error> {
		let rows: Vec<ConfigRow> = sqlx::query_as("SELECT key, value FROM app_config").fetch_all(pool).await?;

		let mut values = ConfigValues::default();

		for row in rows {
			match row.key.as_str() {
				"language" => values.language = Language::from_str(&row.value),
				"default_theme" => {
					if let Ok(theme) = serde_json::from_str(&row.value) {
						values.default_theme = theme;
					}
				}
				"enable_provider_selector" => values.provider_routing.selector_enabled = row.value == "true",
				"allowed_upstream_providers" => {
					values.provider_routing.allowed_providers = serde_json::from_str(&row.value).map_err(|e| sqlx::Error::Decode(Box::new(e)))?;
				}
				"default_model_id" => values.default_model_id = Uuid::parse_str(&row.value).ok(),
				"instance_name" => values.instance_name = Some(row.value),
				"instance_icon_id" => values.instance_icon_id = Uuid::parse_str(&row.value).ok(),
				"title_generation_enabled" => values.title_generation.enabled = row.value == "true",
				"registration_enabled" => values.registration.enabled = row.value == "true",
				"attachments_native_pdf" => values.attachments.native_pdf = row.value == "true",
				TEMPORARY_CHAT_RETENTION => values.temporary_chats.retention_hours = row.value.parse().unwrap_or(values.temporary_chats.retention_hours),
				"images_enabled" => values.images.enabled = row.value == "true",
				"image_access" => values.image_access = serde_json::from_str(&row.value).map_err(|e| sqlx::Error::Decode(Box::new(e)))?,
				"interactive_ui_all_models" => values.interactive_ui.all_models = row.value == "true",
				"interactive_ui_providers" => {
					if let Ok(ids) = serde_json::from_str(&row.value) {
						values.interactive_ui.provider_ids = ids;
					}
				}
				"interactive_ui_models" => {
					if let Ok(ids) = serde_json::from_str(&row.value) {
						values.interactive_ui.model_ids = ids;
					}
				}
				"default_starters" => {
					if let Ok(starters) = serde_json::from_str(&row.value) {
						values.default_starters = starters;
					}
				}
				"storage_quota_mb" => values.storage.quota_mb = row.value.parse().ok(),
				GUARD_RETENTION => values.guard.retention_days = row.value.parse().unwrap_or(values.guard.retention_days),
				"subagents_max_concurrent" => values.subagents.max_concurrent = row.value.parse().unwrap_or(values.subagents.max_concurrent),
				"subagents_max_per_turn" => values.subagents.max_per_turn = row.value.parse().unwrap_or(values.subagents.max_per_turn),
				"subagents_generate_titles" => values.subagents.generate_titles = row.value == "true",
				"subagents_default_model_id" => values.subagents.default_model_id = Uuid::parse_str(&row.value).ok(),
				"title_model_id" => values.title_generation.model_id = Uuid::parse_str(&row.value).ok(),
				_ => {}
			}
		}

		Ok(values)
	}
}

/// Whether `stored` holds the IDs of `sorted` in any order.
fn same_ids(mut stored: Vec<Uuid>, sorted: &[Uuid]) -> bool {
	stored.sort_unstable();
	stored == sorted
}
