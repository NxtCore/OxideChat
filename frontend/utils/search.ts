/** Whether every word of `query` occurs in `text`, in any order, as the server decides it for models (`word_patterns`). */
export function matchesWords(text: string, query: string): boolean {
	const haystack = text.toLowerCase();
	return query
		.toLowerCase()
		.split(/\s+/)
		.every(word => haystack.includes(word));
}
