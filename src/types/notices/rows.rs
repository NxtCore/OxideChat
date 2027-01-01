use super::{AdminNotice, Notice, NoticeLevel, NoticeProvider, NoticeSource, NoticeState};
use crate::i18n::I18n;
use crate::types::provider_status::sources::source_for;
use crate::types::providers::{ProviderKind, ProviderPaths};
use chrono::{DateTime, Utc};
use std::collections::HashMap;
use uuid::Uuid;

pub(super) struct NoticeRow {
	pub starts_at: Option<DateTime<Utc>>,
	pub ends_at: Option<DateTime<Utc>>,
	pub everyone: bool,
	pub model_scoped: bool,
	pub model_ids: Vec<Uuid>,
	pub preset_ids: Vec<Uuid>,
	pub provider_ids: Vec<Uuid>,
	pub id: Uuid,
	pub provider_id: Option<Uuid>,
	pub provider_name: Option<String>,
	pub level: NoticeLevel,
	pub title: String,
	pub body: Option<String>,
	pub link: Option<String>,
	pub dismissible: bool,
	pub source: NoticeSource,
	pub state: NoticeState,
	pub muted: bool,
	pub provider_muted: bool,
	pub created_at: DateTime<Utc>,
	pub updated_at: DateTime<Utc>,
	pub resolved_at: Option<DateTime<Utc>>,
}

impl From<NoticeRow> for AdminNotice {
	fn from(row: NoticeRow) -> Self {
		let title = if row.source == NoticeSource::ProviderStatus {
			let args = HashMap::from([("provider".to_owned(), row.provider_name.clone().unwrap_or_default())]);
			I18n::get().translate(&row.title, &Some(args))
		} else {
			row.title
		};
		Self {
			everyone: row.everyone,
			model_scoped: row.model_scoped,
			notice: Notice {
				starts_at: row.starts_at,
				ends_at: row.ends_at,
				source: row.source,
				model_ids: row.model_ids,
				preset_ids: row.preset_ids,
				provider_ids: row.provider_ids,
				id: row.id,
				level: row.level,
				title,
				body: row.body,
				link: row.link,
				dismissible: row.dismissible && row.level != NoticeLevel::Critical,
				provider_id: row.provider_id,
				updated_at: row.updated_at,
			},
			provider_name: row.provider_name,
			source: row.source,
			state: row.state,
			muted: row.muted,
			provider_muted: row.provider_muted,
			created_at: row.created_at,
			resolved_at: row.resolved_at,
			managed_by_config_file: false,
		}
	}
}

pub(super) struct ProviderRow {
	pub id: Uuid,
	pub name: String,
	pub base_url: String,
	pub kind: ProviderKind,
	pub paths: sqlx::types::Json<ProviderPaths>,
	pub enabled: bool,
	pub checked_at: Option<DateTime<Utc>>,
	pub muted: bool,
	pub impact: Option<String>,
	pub stale: bool,
}

impl From<ProviderRow> for NoticeProvider {
	fn from(row: ProviderRow) -> Self {
		let page_url = source_for(&row.kind, &row.base_url, &row.paths).map(|source| source.url());
		let status = if page_url.is_none() {
			"unsupported".to_owned()
		} else if !row.enabled {
			"disabled".to_owned()
		} else if row.stale {
			"stale".to_owned()
		} else {
			row.impact.unwrap_or_else(|| "pending".to_owned())
		};
		Self {
			id: row.id,
			name: row.name,
			page_url,
			status,
			checked_at: row.checked_at,
			muted: row.muted,
		}
	}
}

pub(super) struct TargetRow {
	pub everyone: bool,
	pub kind: Option<String>,
	pub id: Option<Uuid>,
	pub label: Option<String>,
}

pub(super) struct NoticePreset {
	pub id: Uuid,
	pub arena: bool,
	pub base_model_id: Option<Uuid>,
	pub levels: sqlx::types::Json<Vec<crate::types::presets::PresetLevel>>,
}

impl NoticePreset {
	pub fn model_ids(&self) -> impl Iterator<Item = Uuid> + '_ {
		self.base_model_id.into_iter().chain(self.levels.iter().map(|level| level.model_id))
	}
}
