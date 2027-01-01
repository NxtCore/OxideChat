use super::yaml::{Fields, Node};
use super::{Exporter, LeftOutReason};
use crate::types::ImagesPageAccess;
use crate::types::config_file::entries::EntityKind;
use crate::types::i18n::Translation;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::HashMap;
use uuid::Uuid;

/// The stored settings that the export may contain, by their key in `app_config`.
struct Stored(HashMap<String, String>);

impl Stored {
	/// A setting that is written as it is stored: a number, `true` or `false`.
	fn plain(&self, key: &str) -> Option<Node> {
		self.0.get(key).cloned().map(Node::Plain)
	}

	fn text(&self, key: &str) -> Option<&str> {
		self.0.get(key).map(String::as_str)
	}

	fn json<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
		serde_json::from_str(self.0.get(key)?).ok()
	}

	/// A mapping without its empty parts.
	fn mapping(&self, key: &str) -> Node {
		self.json::<Value>(key).map_or_else(|| Fields::default().into(), super::word)
	}

	fn id(&self, key: &str) -> Option<Uuid> {
		self.0.get(key)?.parse().ok()
	}
}

impl Exporter<'_> {
	pub(super) async fn settings(&mut self) -> Result<Fields, sqlx::Error> {
		let rows: Vec<(String, String)> = sqlx::query_as("SELECT key, value FROM app_config").fetch_all(&mut *self.tx).await?;
		let stored = Stored(rows.into_iter().filter(|(key, _)| !self.skipped.settings.contains(key)).collect());
		if stored.text("instance_icon_id").is_some() {
			self.leave_out_setting(LeftOutReason::AppIcon);
		}
		let titles = Fields::default()
			.maybe("enabled", stored.plain("title_generation_enabled"))
			.maybe("model", self.model(stored.id("title_model_id")));
		Ok(Fields::default()
			.filled("instance", Fields::default().maybe("name", stored.text("instance_name")))
			.maybe("language", stored.text("language"))
			.filled("default_theme", stored.mapping("default_theme"))
			.maybe("default_model", self.model(stored.id("default_model_id")))
			.maybe("default_starters", stored.json::<Vec<String>>("default_starters"))
			.filled("registration", Fields::default().maybe("enabled", stored.plain("registration_enabled")))
			.filled("storage", Fields::default().maybe("quota_mb", stored.plain("storage_quota_mb")))
			.filled("attachments", Fields::default().maybe("native_pdf", stored.plain("attachments_native_pdf")))
			.filled("temporary_chats", Fields::default().maybe("retention_hours", stored.plain("temporary_chat_retention_hours")))
			.filled("title_generation", titles)
			.filled("subagents", self.subagents(&stored))
			.filled("interactive_ui", self.interactive_ui(&stored))
			.filled("images", self.images(&stored))
			.filled("provider_routing", provider_routing(&stored))
			.filled("guardrails", Fields::default().maybe("event_retention_days", stored.plain("guard_event_retention_days"))))
	}

	fn subagents(&self, stored: &Stored) -> Fields {
		Fields::default()
			.maybe("max_concurrent", stored.plain("subagents_max_concurrent"))
			.maybe("max_per_turn", stored.plain("subagents_max_per_turn"))
			.maybe("default_model", self.model(stored.id("subagents_default_model_id")))
			.maybe("generate_titles", stored.plain("subagents_generate_titles"))
	}

	fn interactive_ui(&self, stored: &Stored) -> Fields {
		let providers = stored.json::<Vec<Uuid>>("interactive_ui_providers").unwrap_or_default();
		let models = stored.json::<Vec<Uuid>>("interactive_ui_models").unwrap_or_default();
		Fields::default()
			.maybe("all_models", stored.plain("interactive_ui_all_models"))
			.filled("providers", self.named(&providers, |names, id| names.key(EntityKind::Provider, id)))
			.filled("models", self.named(&models, super::names::Names::model))
	}

	fn images(&mut self, stored: &Stored) -> Fields {
		let access = stored.json::<ImagesPageAccess>("image_access").filter(|access| !access.everyone);
		let has_users = access.as_ref().is_some_and(|access| !access.user_ids.is_empty());
		if has_users {
			self.leave_out_setting(LeftOutReason::ImagePageUsers);
		}
		let teams = access.filter(|_| !has_users).map(|access| self.named(&access.team_ids, |names, id| names.key(EntityKind::Team, id)));
		Fields::default().maybe("enabled", stored.plain("images_enabled")).maybe("allowed_teams", teams)
	}

	/// The texts that someone edited, by their language.
	pub(super) async fn translations(&mut self) -> Result<Fields, sqlx::Error> {
		let texts: Vec<Translation> = sqlx::query_as("SELECT * FROM i18n_translations WHERE is_override ORDER BY key_path").fetch_all(&mut *self.tx).await?;
		let texts: Vec<Translation> = texts.into_iter().filter(|text| !self.skipped.has(EntityKind::Translation, &text.id)).collect();
		let of_language = |language: &str| {
			let texts = texts.iter().filter(|text| text.language == language);
			texts.fold(Fields::default(), |fields, text| fields.set(text.key_path.as_str(), text.value.as_str()))
		};
		Ok(Fields::default().filled("en", of_language("en")).filled("de", of_language("de")))
	}
}

fn provider_routing(stored: &Stored) -> Fields {
	Fields::default()
		.maybe("selector_enabled", stored.plain("enable_provider_selector"))
		.filled("allowed_providers", stored.mapping("allowed_upstream_providers"))
}
