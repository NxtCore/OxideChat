// Bounded LRU cache for highlighted code blocks (settled/completed blocks only).
const CODE_CACHE_MAX_ENTRIES = 256;
const CODE_CACHE_MAX_CHARS = 2 * 1024 * 1024;
const CODE_CACHE_MAX_ENTRY_CHARS = 512 * 1024;
const codeHighlightCache = new Map<string, string>();
let codeHighlightCacheChars = 0;

export function getCodeHighlightCacheStats() {
	return {
		entries: codeHighlightCache.size,
		chars: codeHighlightCacheChars,
	};
}

export function clearCodeHighlightCache() {
	codeHighlightCache.clear();
	codeHighlightCacheChars = 0;
}

export function getCachedHighlight(key: string): string | undefined {
	const value = codeHighlightCache.get(key);
	if (value !== undefined) {
		codeHighlightCache.delete(key);
		codeHighlightCache.set(key, value);
	}
	return value;
}

export function setCachedHighlight(key: string, html: string) {
	const entryChars = key.length + html.length;
	if (entryChars > CODE_CACHE_MAX_ENTRY_CHARS) return;

	const existing = codeHighlightCache.get(key);
	if (existing !== undefined) {
		codeHighlightCacheChars -= key.length + existing.length;
		codeHighlightCache.delete(key);
	}

	while (codeHighlightCache.size >= CODE_CACHE_MAX_ENTRIES || (codeHighlightCache.size > 0 && codeHighlightCacheChars + entryChars > CODE_CACHE_MAX_CHARS)) {
		const oldest = codeHighlightCache.entries().next().value;
		if (!oldest) break;
		codeHighlightCache.delete(oldest[0]);
		codeHighlightCacheChars -= oldest[0].length + oldest[1].length;
	}

	codeHighlightCache.set(key, html);
	codeHighlightCacheChars += entryChars;
}
