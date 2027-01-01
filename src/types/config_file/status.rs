use super::entries::{ConfigFileEntries, EntityKind};
use super::reference::References;
use super::responses::ConfigFileProblem;
use super::settings::setting_path;
use super::startup::{LoadedConfigFile, concerns_first_admin};
use crate::types::User;
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::{PgConnection, PgPool};
use std::collections::{BTreeMap, BTreeSet};

/// Which configuration file the server uses and what came of it.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ConfigFileStatus {
	/// `None` when the server started without one.
	pub file: Option<ConfigFileInUse>,
	/// What the file sets, which is read-only in the settings pages.
	pub managed: Vec<ManagedSection>,
	/// What the file names that does not exist, such as a model that no sync added yet.
	pub unknown: Vec<UnknownName>,
}

/// The file the server started with.
#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ConfigFileInUse {
	pub path: String,
	#[cfg_attr(test, ts(type = "string"))]
	pub loaded_at: DateTime<Utc>,
	pub state: ConfigFileState,
	/// What the server logged when it applied the file.
	pub warnings: Vec<String>,
	/// What is wrong with the file as it is on the disk now.
	pub problems: Vec<ConfigFileProblem>,
}

/// How the file on the disk compares with the one the server started with.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum ConfigFileState {
	Current,
	/// Its changes count after a restart.
	Changed,
	/// The server would not start with it.
	Unreadable,
}

/// A section of the file and the keys in it.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ManagedSection {
	pub section: &'static str,
	pub keys: Vec<String>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct UnknownName {
	pub name: String,
	/// Where the file uses the name, such as `teams.support`.
	pub places: Vec<String>,
}

impl ConfigFileStatus {
	/// Compares the file the server started with with the one on the disk and looks up what it names.
	///
	/// # Errors
	/// Returns a database error when a query fails.
	pub async fn load(pool: &PgPool, loaded: Option<&LoadedConfigFile>) -> Result<Self, sqlx::Error> {
		let Some(loaded) = loaded else {
			return Ok(Self {
				file: None,
				managed: Vec::new(),
				unknown: Vec::new(),
			});
		};
		let has_users = User::any_exist(pool).await?;
		let on_disk = loaded.clone();
		let file = tokio::task::spawn_blocking(move || ConfigFileInUse::of(on_disk, has_users))
			.await
			.map_err(|error| sqlx::Error::Protocol(error.to_string()))?;
		let managed = ConfigFileEntries::by_section(pool).await?;
		let mut connection = pool.acquire().await?;
		Ok(Self {
			file: Some(file),
			managed: managed.into_iter().map(|(section, keys)| ManagedSection { section, keys }).collect(),
			unknown: unknown_names(&mut connection).await?,
		})
	}
}

impl ConfigFileInUse {
	fn of(loaded: LoadedConfigFile, has_users: bool) -> Self {
		let text = std::fs::read_to_string(&loaded.path).ok();
		let state = match &text {
			Some(text) if loaded.has_text(text) => ConfigFileState::Current,
			Some(_) => ConfigFileState::Changed,
			None => ConfigFileState::Unreadable,
		};
		let problems = text.map(|text| super::check(&text, &References::optional(&|name| std::env::var(name).ok()))).unwrap_or_default();
		Self {
			path: loaded.path,
			loaded_at: loaded.loaded_at,
			state,
			warnings: loaded.warnings,
			problems: problems.into_iter().filter(|problem| !has_users || !concerns_first_admin(problem)).map(Into::into).collect(),
		}
	}
}

/// Every name in the file that nothing is known for now.
pub(super) async fn unknown_names(connection: &mut PgConnection) -> Result<Vec<UnknownName>, sqlx::Error> {
	let mut names = UnknownNames::default();
	for setting in ConfigFileEntries::resolve_settings(connection).await? {
		for name in setting.unknown {
			names.add_place(setting_path(&setting.key).to_owned(), name);
		}
	}
	for team in ConfigFileEntries::resolve_teams(connection).await? {
		names.add(EntityKind::Team.section(), &team.key, team.unknown);
	}
	for budget in ConfigFileEntries::resolve_budgets(connection).await? {
		names.add(EntityKind::Budget.section(), &budget.key, budget.unknown);
	}
	names.add_models(connection).await?;
	for tool in ConfigFileEntries::resolve_tool_models(connection).await?.into_iter().filter(|tool| tool.model_id.is_none()) {
		names.add(EntityKind::Tool.section(), &tool.key, [tool.model]);
	}
	names.add_knowledge(connection).await?;
	names.add_content(connection).await?;
	let names = names.0.into_iter().map(|(name, places)| UnknownName {
		name,
		places: places.into_iter().collect(),
	});
	Ok(names.collect())
}

/// The places of each name.
#[derive(Default)]
struct UnknownNames(BTreeMap<String, BTreeSet<String>>);

impl UnknownNames {
	fn add(&mut self, section: &str, key: &str, names: impl IntoIterator<Item = String>) {
		for name in names {
			self.add_place(format!("{section}.{key}"), name);
		}
	}

	fn add_place(&mut self, place: String, name: String) {
		self.0.entry(name).or_default().insert(place);
	}

	async fn add_models(&mut self, connection: &mut PgConnection) -> Result<(), sqlx::Error> {
		for model in ConfigFileEntries::resolve_models(connection).await?.into_iter().filter(|model| model.model_id.is_none()) {
			self.add_place(EntityKind::Model.section().to_owned(), model.key);
		}
		for model in ConfigFileEntries::resolve_gateway_models(connection).await? {
			self.add(EntityKind::GatewayModel.section(), &model.key, model.unknown);
		}
		for alias in ConfigFileEntries::resolve_gateway_aliases(connection).await?.into_iter().filter(|alias| alias.model_id.is_none()) {
			self.add(EntityKind::GatewayAlias.section(), &alias.alias, [alias.model]);
		}
		Ok(())
	}

	async fn add_knowledge(&mut self, connection: &mut PgConnection) -> Result<(), sqlx::Error> {
		let (_, unknown) = ConfigFileEntries::resolve_knowledge_settings(connection).await?;
		for (place, name) in unknown {
			self.add_place(place, name);
		}
		for storage in ConfigFileEntries::resolve_storage_embeddings(connection).await?.into_iter().filter(|storage| storage.model_id.is_none()) {
			self.add(EntityKind::KnowledgeConnection.section(), &storage.key, [storage.section.model]);
		}
		for base in ConfigFileEntries::resolve_knowledge_bases(connection).await? {
			self.add(EntityKind::KnowledgeBase.section(), &base.key, base.unknown);
		}
		Ok(())
	}

	async fn add_content(&mut self, connection: &mut PgConnection) -> Result<(), sqlx::Error> {
		for preset in ConfigFileEntries::resolve_presets(connection).await? {
			self.add(preset.kind.section(), &preset.key, preset.unknown.into_iter().chain(preset.unknown_server_tools));
		}
		for guardrail in ConfigFileEntries::resolve_guardrails(connection).await? {
			self.add(EntityKind::Guardrail.section(), &guardrail.key, guardrail.unknown);
		}
		for notice in ConfigFileEntries::resolve_notices(connection).await? {
			self.add(EntityKind::Notice.section(), &notice.key, notice.unknown);
		}
		Ok(())
	}
}
