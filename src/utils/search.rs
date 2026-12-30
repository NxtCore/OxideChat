/// `ILIKE` patterns for the words of `query`, for `text ILIKE ALL($n)`: every word must occur in the text, in any order
/// ("mistral nano" finds "Mistral 5 Nano"). Without words it matches everything.
#[must_use]
pub fn word_patterns(query: Option<&str>) -> Vec<String> {
	query
		.unwrap_or_default()
		.split_whitespace()
		.map(|word| format!("%{}%", word.replace('\\', r"\\").replace('%', r"\%").replace('_', r"\_")))
		.collect()
}
