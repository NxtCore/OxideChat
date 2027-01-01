use super::Checker;
use crate::i18n::Language;
use crate::types::ManagedTranslation;
use crate::types::config_file::problem::FieldPath;
use crate::types::config_file::translations::TranslationsSection;

impl Checker<'_> {
	pub(super) fn translations(&mut self, path: &FieldPath, section: &TranslationsSection) -> Vec<ManagedTranslation> {
		let mut translations = Vec::with_capacity(section.en.len() + section.de.len());
		for (language, texts) in [(Language::En, &section.en), (Language::De, &section.de)] {
			let path = path.join(language.as_str());
			for (key, value) in texts {
				if value.trim().is_empty() {
					self.error(&path.join(key.as_str()), "The text is empty.", "Enter a text or remove the entry.");
				}
				translations.push(ManagedTranslation {
					language: language.as_str(),
					key_path: key.clone(),
					value: value.clone(),
				});
			}
		}
		translations
	}
}
