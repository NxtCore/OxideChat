use super::tools::given;
use super::Checker;
use crate::types::ReplaceAssignmentsRequest;
use crate::types::config_file::ConfigFile;
use crate::types::config_file::guardrails::WantedTargets;
use crate::types::config_file::notices::NoticeSection;
use crate::types::config_file::problem::{FieldPath, Finding};
use crate::types::notices::{ManualNoticeInput, NoticeLevel};
use chrono::{DateTime, SubsecRound, Utc};
use std::collections::BTreeMap;

/// Digits after the seconds that the database keeps.
const STORED_SUBSECOND_DIGITS: u16 = 6;

/// A notice of the file. Whom it is for is apart, since the names may only be known later.
#[derive(Debug)]
pub struct ResolvedNotice {
	pub notice: ManualNoticeInput,
	pub targets: WantedTargets,
}

impl Checker<'_> {
	pub(super) fn notices(&mut self, path: &FieldPath, file: &ConfigFile) -> BTreeMap<String, ResolvedNotice> {
		file.notices
			.iter()
			.filter_map(|(key, section)| Some((key.clone(), self.notice(&path.join(key.as_str()), key, section, file)?)))
			.collect()
	}

	fn notice(&mut self, path: &FieldPath, key: &str, section: &NoticeSection, file: &ConfigFile) -> Option<ResolvedNotice> {
		self.key(path, key);
		if section.level == NoticeLevel::Critical && section.dismissible == Some(true) {
			let message = "Users cannot hide a critical notice.";
			self.add(&path.join("dismissible"), Finding::warning("ignored", message, "Remove it or choose another level."));
		}
		self.notice_targets(&path.join("applies_to"), section, file);
		let starts_at = self.time(&path.join("starts_at"), section.starts_at.as_ref());
		let ends_at = self.time(&path.join("ends_at"), section.ends_at.as_ref());
		if starts_at.zip(ends_at).is_some_and(|(start, end)| start >= end) {
			self.error(&path.join("ends_at"), "The notice ends before it starts.", "Use a time after `starts_at`.");
		}
		let link = given(section.link.as_ref());
		if link.as_deref().is_some_and(|link| !ManualNoticeInput::is_valid_link(link)) {
			let example = "Enter an address such as `https://status.example.com`, without a user name.";
			self.error(&path.join("link"), "This is not a web address.", example);
		}
		let title = section.title.as_deref()?.trim();
		if title.is_empty() {
			self.error(&path.join("title"), "The title is empty.", "Enter a title.");
		}
		if self.is_broken(path) {
			return None;
		}
		Some(ResolvedNotice {
			notice: ManualNoticeInput {
				title: title.to_owned(),
				level: section.level,
				body: given(section.body.as_ref()),
				link,
				dismissible: section.dismissible.unwrap_or(true) && section.level != NoticeLevel::Critical,
				starts_at,
				ends_at,
				assignments: ReplaceAssignmentsRequest { targets: Vec::new() },
			},
			targets: WantedTargets {
				teams: section.applies_to.teams.clone(),
				providers: section.applies_to.providers.clone(),
				models: section.applies_to.models.clone(),
				presets: section.applies_to.presets.clone(),
			},
		})
	}

	fn notice_targets(&mut self, path: &FieldPath, section: &NoticeSection, file: &ConfigFile) {
		let targets = &section.applies_to;
		self.teams_and_models(path, &targets.teams, &targets.models, file);
		for (index, provider) in targets.providers.iter().enumerate() {
			self.provider_reference(&path.join("providers").join(index), provider, &file.providers);
		}
		for (index, preset) in targets.presets.iter().enumerate() {
			self.preset_reference(&path.join("presets").join(index), preset, file, true);
		}
	}

	/// The time as the database stores it.
	fn time(&mut self, path: &FieldPath, time: Option<&String>) -> Option<DateTime<Utc>> {
		let time = DateTime::parse_from_rfc3339(time?.trim());
		if time.is_err() {
			let example = "Write date, time and offset, such as `2027-01-31T08:00:00Z` or `2027-01-31T09:00:00+01:00`.";
			self.error(path, "This is not a time.", example);
		}
		Some(time.ok()?.to_utc().trunc_subsecs(STORED_SUBSECOND_DIGITS))
	}
}
