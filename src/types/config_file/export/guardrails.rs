use super::names::Names;
use super::yaml::Fields;
use super::{Exporter, LeftOutReason, own_name, word};
use crate::types::config_file::entries::EntityKind;
use crate::types::guard::{GuardAction, GuardCheck, GuardMode, GuardOnError, GuardRule, GuardSource};
use crate::types::notices::{NoticeLevel, StoredNotice};
use chrono::{DateTime, SecondsFormat, Utc};
use uuid::Uuid;

/// Something that a guardrail or notice applies to. A row without any of them means everyone.
#[derive(Debug, sqlx::FromRow)]
struct Target {
	owner_id: Uuid,
	team_id: Option<Uuid>,
	provider_id: Option<Uuid>,
	model_id: Option<Uuid>,
	preset_id: Option<Uuid>,
	/// Whether it is a user or API key, which the file cannot name.
	is_personal: bool,
}

impl Exporter<'_> {
	pub(super) async fn guardrails(&mut self) -> Result<Fields, sqlx::Error> {
		let targets: Vec<Target> = sqlx::query_as(
			"SELECT rule_id AS owner_id, team_id, NULL::uuid AS provider_id, model_id, preset_id, num_nonnulls(user_id, api_key_id) > 0 AS is_personal FROM guard_rule_assignments",
		)
		.fetch_all(&mut *self.tx)
		.await?;
		let mut section = Fields::default();
		for rule in GuardRule::load_all(&mut *self.tx).await? {
			let Some(key) = self.key(EntityKind::Guardrail, &rule.id) else {
				continue;
			};
			let own: Vec<&Target> = targets.iter().filter(|target| target.owner_id == rule.id).collect();
			let is_for_all = own.iter().any(|target| !target.is_personal && target.is_empty());
			let applies_to = if is_for_all { Some(Fields::default()) } else { targets_of(&self.names, &own, EntityKind::Preset).filter(|fields| !fields.is_empty()) };
			let Some(applies_to) = applies_to else {
				self.leave_out(LeftOutReason::GuardrailTargets, &rule.name);
				continue;
			};
			match self.guardrail(&key, &rule) {
				Some(fields) => section = section.set(key, fields.filled("applies_to", applies_to)),
				None => self.leave_out(LeftOutReason::GuardrailFlow, &rule.name),
			}
		}
		Ok(section)
	}

	/// The rule without its targets; `None` when its flow has another shape than the file can describe.
	fn guardrail(&self, key: &str, rule: &GuardRule) -> Option<Fields> {
		let stored = GuardCheck::of(&rule.flow).ok()?;
		let policy = stored.policy;
		let check = Fields::default()
			.maybe("model", self.names.model(&stored.model_id))
			.set("policy", policy.description.as_str())
			.filled("matches", policy.positive_examples.clone())
			.filled("ignores", policy.negative_examples.clone())
			.filled("categories", policy.categories.clone())
			.set("threshold", stored.threshold)
			.set("timeout_ms", stored.timeout_ms)
			.set("context_messages", u64::try_from(stored.context_messages).unwrap_or_default());
		let on_match = match &stored.action {
			GuardAction::Block { message } => Fields::default()
				.set("action", "block")
				.maybe("message", message.as_deref())
				.unless("show_reason", stored.show_reason, &true),
			GuardAction::LogOnly => Fields::default().set("action", "log"),
			GuardAction::Reroute { model_id } => Fields::default().set("action", "reroute").maybe("model", self.names.model(model_id)),
		};
		let on_error = match &stored.on_error {
			GuardOnError::Block(message) => Fields::default().set("action", "block").maybe("message", message.as_deref()),
			GuardOnError::Allow => Fields::default().set("action", "allow"),
			GuardOnError::Reroute(model_id) => Fields::default().set("action", "reroute").maybe("model", self.names.model(model_id)),
		};
		let is_everywhere = [GuardSource::WebChat, GuardSource::Gateway].iter().all(|source| rule.applies_to.contains(source));
		let fields = Fields::default()
			.maybe("name", own_name(&rule.name, key))
			.maybe("description", rule.description.as_deref())
			.unless("enabled", rule.enabled, &true)
			.maybe("mode", (rule.mode != GuardMode::Monitor).then(|| word(rule.mode)))
			.unless("priority", rule.priority, &0)
			.maybe("sources", (!is_everywhere).then(|| word(&rule.applies_to)))
			.set("check", check)
			.set("on_match", on_match)
			.set("on_error", on_error);
		Some(fields)
	}

	/// The notices of administrators that did not end yet.
	pub(super) async fn notices(&mut self) -> Result<Fields, sqlx::Error> {
		let targets: Vec<Target> = sqlx::query_as("SELECT notice_id AS owner_id, team_id, provider_id, model_id, preset_id, user_id IS NOT NULL AS is_personal FROM notice_assignments")
			.fetch_all(&mut *self.tx)
			.await?;
		let flags: Vec<(Uuid, bool, bool)> = sqlx::query_as("SELECT id, everyone, model_scoped FROM notices WHERE source = 'manual' AND (ends_at IS NULL OR ends_at > NOW())")
			.fetch_all(&mut *self.tx)
			.await?;
		let mut section = Fields::default();
		for notice in StoredNotice::list(&mut *self.tx).await? {
			let (Some(key), Some((_, everyone, is_scoped))) = (self.key(EntityKind::Notice, &notice.id), flags.iter().find(|(id, _, _)| *id == notice.id)) else {
				continue;
			};
			let own: Vec<&Target> = targets.iter().filter(|target| target.owner_id == notice.id).collect();
			let is_complete = *everyone != own.iter().any(|target| target.team_id.is_some()) && *is_scoped == own.iter().any(|target| target.is_scope());
			match targets_of(&self.names, &own, EntityKind::Arena).filter(|_| is_complete) {
				Some(applies_to) => section = section.set(key, notice_fields(&notice).filled("applies_to", applies_to)),
				None => self.leave_out(LeftOutReason::NoticeTargets, &notice.title),
			}
		}
		Ok(section)
	}
}

impl Target {
	const fn is_empty(&self) -> bool {
		self.team_id.is_none() && !self.is_scope()
	}

	const fn is_scope(&self) -> bool {
		self.provider_id.is_some() || self.model_id.is_some() || self.preset_id.is_some()
	}
}

/// Everything the targets name; `None` when one has no name, since leaving it out could widen what they apply to. An
/// arena only counts as a preset for notices.
fn targets_of(names: &Names, targets: &[&Target], presets: EntityKind) -> Option<Fields> {
	if targets.iter().any(|target| target.is_personal) {
		return None;
	}
	let preset = |id: &Uuid| if presets == EntityKind::Arena { names.preset(id) } else { names.key(presets, id) };
	let list = |ids: Vec<Uuid>, name: &dyn Fn(&Uuid) -> Option<String>| {
		let mut list = ids.iter().map(name).collect::<Option<Vec<String>>>()?;
		list.sort_unstable();
		Some(list)
	};
	let ids = |id: fn(&Target) -> Option<Uuid>| targets.iter().filter_map(|target| id(target)).collect::<Vec<_>>();
	let fields = Fields::default()
		.filled("teams", list(ids(|target| target.team_id), &|id| names.key(EntityKind::Team, id).map(str::to_owned))?)
		.filled("providers", list(ids(|target| target.provider_id), &|id| names.key(EntityKind::Provider, id).map(str::to_owned))?)
		.filled("models", list(ids(|target| target.model_id), &|id| names.model(id).map(str::to_owned))?)
		.filled("presets", list(ids(|target| target.preset_id), &|id| preset(id).map(str::to_owned))?);
	Some(fields)
}

fn notice_fields(notice: &StoredNotice) -> Fields {
	let time = |time: Option<DateTime<Utc>>| time.map(|time| time.to_rfc3339_opts(SecondsFormat::AutoSi, true));
	Fields::default()
		.set("title", notice.title.as_str())
		.maybe("body", notice.body.as_deref())
		.maybe("link", notice.link.as_deref())
		.maybe("level", (notice.level != NoticeLevel::Info).then(|| word(notice.level)))
		.unless("dismissible", notice.dismissible, &(notice.level != NoticeLevel::Critical))
		.maybe("starts_at", time(notice.starts_at))
		.maybe("ends_at", time(notice.ends_at))
}
