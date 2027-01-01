#[cfg(test)]
mod tests {
	use crate::i18n::Language;
	use crate::tests::support::TestResult;
	use crate::types::office::render_manifest;
	use quick_xml::Reader;
	use quick_xml::events::Event;

	fn element(manifest: &str, name: &str) -> TestResult<String> {
		let (_, rest) = manifest.split_once(&format!("<{name}>")).ok_or("start")?;
		Ok(rest.split_once(&format!("</{name}>")).ok_or("end")?.0.to_owned())
	}

	#[test]
	fn names_and_addresses_cannot_break_out_of_the_xml() -> TestResult {
		let manifest = render_manifest("https://chat.example.com/", "A & B \"<C>\"", "It's <new>", Language::De);
		let mut reader = Reader::from_str(&manifest);
		while !matches!(reader.read_event()?, Event::Eof) {}

		assert!(!manifest.contains("<C>") && !manifest.contains("<new>"));
		assert_eq!(element(&manifest, "AppDomain")?, "https://chat.example.com");
		assert_eq!(element(&manifest, "DefaultLocale")?, "de-DE");
		assert!(manifest.contains("\"https://chat.example.com/office/pane.html\""));
		Ok(())
	}

	#[test]
	fn the_id_depends_on_the_address_only() -> TestResult {
		let id = |address: &str, name: &str| element(&render_manifest(address, name, "", Language::En), "Id");
		let first = id("https://chat.example.com", "One")?;
		assert_eq!(uuid::Uuid::parse_str(&first)?.get_version_num(), 5);
		assert_eq!(first, id("https://chat.example.com/", "Two")?);
		assert_ne!(first, id("https://other.example.com", "One")?);
		Ok(())
	}
}
