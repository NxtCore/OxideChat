import {window, document} from '../lib/browser';
/**
 * Markdown rendering composable.
 *
 * Uses:
 * - `remend` for self-healing markdown on the active streaming tail
 * - `marked` for parsing markdown to HTML and lexing top-level blocks
 * - lazy `shiki/core` (`~/utils/shikiLoader`) for on-demand syntax highlighting
 * - dedicated `DOMPurify` instance for sanitizing HTML output to prevent XSS
 */
import DOMPurify from 'dompurify';
import {Marked, type Token, type TokensList} from 'marked';
import remend from 'remend';
import {useMainStore} from '../stores';
import {highlightCodeSync, highlightRevision, isShikiCoreReady, normalizeShikiLanguage} from '../utils/shikiLoader';

// Inline styles the syntax highlighter and the streaming animation write: colours, font variants and animation delays only, nothing that moves or resizes an element.
const SAFE_STYLE = /^(?:\s*(?:color|background-color|font-style|font-weight|text-decoration|animation-delay|--shiki-[\w-]+)\s*:\s*[#\w\s(),.%-]+;?)*\s*$/i;

const SANITIZE_CONFIG = {
	ADD_ATTR: ['data-language', 'data-previewable', 'title', 'src', 'alt', 'aria-label', 'aria-hidden', 'type'],
	ADD_TAGS: ['button', 'img'],
	FORBID_TAGS: ['style', 'form', 'textarea', 'select'],
	FORBID_ATTR: ['action', 'formaction'],
	ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|data):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
};

type PurifierInstance = ReturnType<typeof DOMPurify>;
let markdownPurifier: PurifierInstance | null = null;

function getMarkdownPurifier(): PurifierInstance | null {
	if (markdownPurifier) return markdownPurifier;
	if (typeof window === 'undefined' || !DOMPurify.isSupported) return null;

	const purifier = DOMPurify(window);
	purifier.addHook('uponSanitizeElement', (node, data) => {
		if (data.tagName === 'input' && (node as Element).getAttribute('type') !== 'checkbox') {
			node.parentNode?.removeChild(node);
		}
	});
	purifier.addHook('uponSanitizeAttribute', (_node, data) => {
		if (data.attrName === 'style' && !SAFE_STYLE.test(data.attrValue)) {
			data.keepAttr = false;
		}
	});
	purifier.addHook('afterSanitizeAttributes', node => {
		if (node.hasAttribute('href')) {
			const href = node.getAttribute('href') || '';
			const normalized = href.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
			if (normalized.startsWith('data:')) {
				node.removeAttribute('href');
			}
		}
		if (node.tagName === 'INPUT') {
			node.setAttribute('disabled', '');
			node.removeAttribute('name');
		}
	});

	markdownPurifier = purifier;
	return purifier;
}

/**
 * Sanitize rendered markdown, which contains model output.
 */
export function sanitizeMarkdownHtml(html: string): string {
	const purifier = getMarkdownPurifier();
	if (!purifier) return '';
	return purifier.sanitize(html, SANITIZE_CONFIG);
}

/**
 * Languages that support live preview.
 */
const PREVIEWABLE_LANGUAGES = ['html', 'svg'];

export const ICON_COPY = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-clipboard"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>`;
export const ICON_CHECK = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check"><path d="M20 6 9 17l-5-5"/></svg>`;
export const ICON_PLAY = `<svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-play"><polygon points="6 3 20 12 6 21 6 3"/></svg>`;

function escapeHtml(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function currentTheme(): 'github-dark' | 'github-light' {
	if (typeof document === 'undefined') return 'github-dark';
	return document.body.classList.contains('dark') ? 'github-dark' : 'github-light';
}

// Bounded LRU cache for highlighted code blocks (settled/completed blocks only).
const CODE_CACHE_MAX_ENTRIES = 256;
const CODE_CACHE_MAX_CHARS = 2 * 1024 * 1024;
const CODE_CACHE_MAX_ENTRY_CHARS = 512 * 1024;
const codeHighlightCache = new Map<string, string>();
let codeHighlightCacheChars = 0;
let allowCodeCacheWrite = true;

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

function getCachedHighlight(key: string): string | undefined {
	const value = codeHighlightCache.get(key);
	if (value !== undefined) {
		codeHighlightCache.delete(key);
		codeHighlightCache.set(key, value);
	}
	return value;
}

function setCachedHighlight(key: string, html: string) {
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

function createMarkedInstance(): Marked {
	const marked = new Marked();

	marked.use({
		renderer: {
			code({text, lang}) {
				const rawLang = lang || '';
				const language = normalizeShikiLanguage(rawLang);
				const isPreviewable = PREVIEWABLE_LANGUAGES.includes(rawLang.toLowerCase());
				const theme = currentTheme();
				const cacheKey = `${theme}\0${language}\0${text}`;

				let highlightedCode = getCachedHighlight(cacheKey);
				if (highlightedCode === undefined) {
					const shikiHtml = highlightCodeSync(text, language, theme);
					if (shikiHtml !== null) {
						highlightedCode = shikiHtml;
						if (allowCodeCacheWrite) {
							setCachedHighlight(cacheKey, shikiHtml);
						}
					} else {
						highlightedCode = `<pre class="shiki"><code>${escapeHtml(text)}</code></pre>`;
					}
				}

				const previewAttr = isPreviewable ? `data-previewable="true"` : '';
				const langAttr = rawLang ? `data-language="${escapeHtml(rawLang)}"` : '';

				return `<div class="code-block-wrapper relative my-4 rounded-lg overflow-hidden bg-card border border-border" ${langAttr} ${previewAttr}>
					<div class="flex items-center justify-between px-4 py-2 bg-muted border-b border-border">
						<span class="text-xs font-mono font-medium text-muted-foreground uppercase tracking-wide">${escapeHtml(rawLang || 'text')}</span>
						<div class="flex gap-1">
							${isPreviewable ? `<button type="button" class="code-block-preview-btn inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:text-primary hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title="Preview" aria-label="Preview code">${ICON_PLAY}</button>` : ''}
							<button type="button" class="code-block-copy-btn inline-flex size-7 items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" title="Copy" aria-label="Copy code">${ICON_COPY}</button>
						</div>
					</div>
					<div class="overflow-x-auto [&>pre]:m-0! [&>pre]:p-4! [&>pre]:bg-transparent! [&_code]:font-mono [&_code]:text-sm [&_code]:leading-relaxed">${highlightedCode}</div>
				</div>`;
			},
		},
	});

	return marked;
}

const globalMarkedInstance = createMarkedInstance();

function parseMarkdown(markdown: string, cacheCodeHighlights: boolean): string {
	const previous = allowCodeCacheWrite;
	allowCodeCacheWrite = cacheCodeHighlights;
	try {
		return globalMarkedInstance.parse(markdown, {async: false}) as string;
	} finally {
		allowCodeCacheWrite = previous;
	}
}

export interface RenderedMarkdownBlock {
	key: string;
	html: string;
}

export interface StreamingBlockCache {
	settledRaw: string[];
	settledHtml: string[];
	lockedPrefix: string;
	lockedCount: number;
	theme: string;
	highlightRev: number;
}

export function createStreamingBlockCache(): StreamingBlockCache {
	return {
		settledRaw: [],
		settledHtml: [],
		lockedPrefix: '',
		lockedCount: 0,
		theme: '',
		highlightRev: -1,
	};
}

function resetStreamingBlockCache(cache: StreamingBlockCache) {
	cache.settledRaw = [];
	cache.settledHtml = [];
	cache.lockedPrefix = '';
	cache.lockedCount = 0;
}

function shouldUseRemend(): boolean {
	try {
		return useMainStore().preferences?.use_remend !== false;
	} catch {
		return true;
	}
}

function hasReferenceDefs(tokens: TokensList): boolean {
	if (tokens.links && Object.keys(tokens.links).length > 0) return true;
	for (const token of tokens) {
		if (token.type === 'def') return true;
	}
	return false;
}

function parseSingleToken(token: Token): string {
	return parseMarkdown(token.raw, true);
}

/**
 * Partition streaming markdown into cached settled blocks and a single active tail block.
 * Settled blocks are parsed/highlighted/sanitized once; only the tail block runs `remend` and `decorate`,
 * and growing tail code fences are excluded from the global highlight cache.
 */
export function renderStreamingBlocks(
	content: string,
	cache: StreamingBlockCache,
	decorate: (html: string, blockIndex: number) => string = html => html,
	useRemendOverride?: boolean
): RenderedMarkdownBlock[] {
	const rev = highlightRevision.value;
	if (!content) {
		resetStreamingBlockCache(cache);
		return [];
	}

	const theme = currentTheme();
	if (cache.theme !== theme || cache.highlightRev !== rev) {
		resetStreamingBlockCache(cache);
		cache.theme = theme;
		cache.highlightRev = rev;
	}

	const useRemend = useRemendOverride ?? shouldUseRemend();
	const canUseLockedPrefix = cache.lockedCount > 0 && content.startsWith(cache.lockedPrefix);
	if (!canUseLockedPrefix && cache.lockedCount > 0) {
		resetStreamingBlockCache(cache);
	}

	const baseIndex = canUseLockedPrefix ? cache.lockedCount : 0;
	const suffix = baseIndex > 0 ? content.slice(cache.lockedPrefix.length) : content;
	const tokens = globalMarkedInstance.lexer(suffix);

	// Reference link definitions can span blocks; fall back to single-block render to preserve exact semantics.
	if (hasReferenceDefs(tokens)) {
		const healed = useRemend ? remend(content) : content;
		const html = sanitizeMarkdownHtml(decorate(parseMarkdown(healed, false), 0));
		return [{key: 'full-0', html}];
	}

	const blocks: RenderedMarkdownBlock[] = [];
	for (let i = 0; i < baseIndex; i++) {
		const html = cache.settledHtml[i]!;
		if (html) blocks.push({key: `settled-${i}`, html});
	}

	if (tokens.length === 0) return blocks;

	// Keep only non-space tokens as blocks; attach trailing whitespace to the tail.
	const suffixSettledCount = Math.max(0, tokens.length - 1);
	const totalSettledCount = baseIndex + suffixSettledCount;

	// Reuse matching prefix of unlocked settled blocks; invalidate from first divergence.
	let suffixMatch = 0;
	while (
		suffixMatch < suffixSettledCount &&
		baseIndex + suffixMatch < cache.settledRaw.length &&
		cache.settledRaw[baseIndex + suffixMatch] === tokens[suffixMatch]!.raw
	) {
		const idx = baseIndex + suffixMatch;
		const html = cache.settledHtml[idx]!;
		if (html) blocks.push({key: `settled-${idx}`, html});
		suffixMatch += 1;
	}

	if (baseIndex + suffixMatch < cache.settledRaw.length) {
		cache.settledRaw.length = baseIndex + suffixMatch;
		cache.settledHtml.length = baseIndex + suffixMatch;
	}

	for (let j = suffixMatch; j < suffixSettledCount; j++) {
		const idx = baseIndex + j;
		const token = tokens[j]!;
		const html = token.type === 'space' ? '' : sanitizeMarkdownHtml(parseSingleToken(token));
		cache.settledRaw.push(token.raw);
		cache.settledHtml.push(html);
		if (html) blocks.push({key: `settled-${idx}`, html});
	}

	// Lock settled blocks while keeping at least the last settled non-space block + any trailing space
	// in the suffix buffer so continuations (lists, blockquotes, setext headings) still lex accurately.
	let lastNonSpaceInSuffix = -1;
	for (let j = suffixSettledCount - 1; j >= 0; j--) {
		if (tokens[j]!.type !== 'space') {
			lastNonSpaceInSuffix = j;
			break;
		}
	}
	if (lastNonSpaceInSuffix > 0) {
		let newlyLocked = '';
		for (let j = 0; j < lastNonSpaceInSuffix; j++) {
			newlyLocked += tokens[j]!.raw;
		}
		cache.lockedPrefix += newlyLocked;
		cache.lockedCount = baseIndex + lastNonSpaceInSuffix;
	}

	const tailToken = tokens[tokens.length - 1]!;
	if (tailToken.type !== 'space') {
		const tailRaw = useRemend ? remend(tailToken.raw) : tailToken.raw;
		const tailHtml = sanitizeMarkdownHtml(decorate(parseMarkdown(tailRaw, false), totalSettledCount));
		if (tailHtml) {
			blocks.push({key: `tail-${totalSettledCount}`, html: tailHtml});
		}
	}

	return blocks;
}

export function useMarkdown() {
	/**
	 * Render markdown for streaming content as a single HTML string.
	 * Heals incomplete markdown with remend unless the user turned it off
	 * (`use_remend`); `decorate` runs on the HTML before it is sanitized.
	 */
	function renderStreaming(content: string, decorate: (html: string) => string = html => html): string {
		// Track reactive Shiki revision so Vue re-renders when a grammar loads.
		void highlightRevision.value;
		if (!content) return '';

		const healed = shouldUseRemend() ? remend(content) : content;
		return sanitizeMarkdownHtml(decorate(parseMarkdown(healed, false)));
	}

	/**
	 * Render markdown for completed content.
	 * No healing needed since content is complete.
	 */
	function renderComplete(content: string): string {
		void highlightRevision.value;
		if (!content) return '';
		return sanitizeMarkdownHtml(parseMarkdown(content, true));
	}

	return {
		renderStreaming,
		renderStreamingBlocks,
		renderComplete,
		createStreamingBlockCache,
		highlightRevision,
		isHighlighterReady: isShikiCoreReady,
	};
}

/**
 * Extract code from a code block element for preview.
 */
export function extractCodeForPreview(element: HTMLElement): {code: string; language: string} | null {
	const wrapper = element.closest('.code-block-wrapper');
	if (!wrapper) return null;

	const language = wrapper.getAttribute('data-language') || 'text';
	const codeEl = wrapper.querySelector('code');
	if (!codeEl) return null;

	const code = codeEl.textContent || '';

	return {code, language};
}

/**
 * Generate HTML for a code preview.
 *
 * Security contract: the returned string embeds untrusted, model-generated
 * HTML/SVG/JavaScript and must only ever be rendered inside a sandboxed
 * context with an opaque origin: an iframe with sandbox="allow-scripts"
 * and no allow-same-origin. A blob: URL is NOT such a context: a blob
 * page has the origin of the page that created it, so use
 * `wrapPreviewInSandbox` before opening the preview in its own tab. It must
 * never be inserted into the main document (e.g. via v-html) or written
 * into a same-origin window, otherwise generated scripts could access the
 * app's origin, cookies, and APIs.
 */
export function generatePreviewHtml(code: string, language: string): string {
	if (language === 'html' || language === 'svg') {
		return code;
	}

	if (language === 'css') {
		return `<!DOCTYPE html>
<html>
<head><style>${code}</style></head>
<body><div class="preview">CSS Preview - Add HTML to see styled content</div></body>
</html>`;
	}

	if (language === 'javascript' || language === 'js') {
		return `<!DOCTYPE html>
<html>
<head></head>
<body>
<div id="output"></div>
<script>
try {
  ${code}
} catch(e) {
  document.getElementById('output').textContent = 'Error: ' + e.message;
}
</script>
</body>
</html>`;
	}

	return `<pre>${escapeHtml(code)}</pre>`;
}

/**
 * Wrap preview HTML in a document whose only content is a sandboxed iframe.
 *
 * The wrapper is safe to open from a blob: URL: the untrusted HTML runs in
 * the iframe's opaque origin, not in the origin of the blob page.
 */
export function wrapPreviewInSandbox(previewHtml: string): string {
	return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><style>html,body{margin:0;height:100%}iframe{display:block;width:100%;height:100%;border:0}</style></head>
<body><iframe sandbox="allow-scripts" srcdoc="${escapeHtml(previewHtml)}"></iframe></body>
</html>`;
}
