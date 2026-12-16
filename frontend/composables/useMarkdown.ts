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
import {useMainStore} from '~/stores';
import {highlightCodeSync, highlightRevision, isShikiCoreReady, normalizeShikiLanguage} from '~/utils/shikiLoader';

// Inline styles the syntax highlighter and the streaming animation write: colours, font variants and animation delays only, nothing that moves or resizes an element.
const SAFE_STYLE = /^(?:\s*(?:color|background-color|font-style|font-weight|text-decoration|animation-delay|--shiki-[\w-]+)\s*:\s*[#\w\s(),.%-]+;?)*\s*$/i;

const SANITIZE_CONFIG = {
	ADD_ATTR: ['data-language', 'data-previewable', 'title', 'src', 'alt'],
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
		if (node.tagName === 'A' && node.hasAttribute('href')) {
			const href = node.getAttribute('href') || '';
			if (href.startsWith('data:')) {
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

export const ICON_COPY = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-clipboard"><rect width="8" height="4" x="8" y="2" rx="1" ry="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>`;
export const ICON_CHECK = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check"><path d="M20 6 9 17l-5-5"/></svg>`;
export const ICON_PLAY = `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-play"><polygon points="6 3 20 12 6 21 6 3"/></svg>`;

function escapeHtml(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function currentTheme(): 'github-dark' | 'github-light' {
	if (typeof document === 'undefined') return 'github-dark';
	return document.body.classList.contains('dark') ? 'github-dark' : 'github-light';
}

// Bounded LRU cache for highlighted code blocks.
const CODE_CACHE_MAX = 512;
const codeHighlightCache = new Map<string, string>();

function getCachedHighlight(key: string): string | undefined {
	const value = codeHighlightCache.get(key);
	if (value !== undefined) {
		codeHighlightCache.delete(key);
		codeHighlightCache.set(key, value);
	}
	return value;
}

function setCachedHighlight(key: string, html: string) {
	if (codeHighlightCache.size >= CODE_CACHE_MAX) {
		const oldest = codeHighlightCache.keys().next().value;
		if (oldest !== undefined) codeHighlightCache.delete(oldest);
	}
	codeHighlightCache.set(key, html);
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
						setCachedHighlight(cacheKey, shikiHtml);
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
							${isPreviewable ? `<button class="code-block-preview-btn inline-flex items-center justify-center p-1.5 rounded-md text-muted-foreground hover:text-primary hover:bg-accent transition-colors" title="Preview">${ICON_PLAY}</button>` : ''}
							<button class="code-block-copy-btn inline-flex items-center justify-center p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors" title="Copy">${ICON_COPY}</button>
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

export interface RenderedMarkdownBlock {
	key: string;
	html: string;
}

export interface StreamingBlockCache {
	settledRaw: string[];
	settledHtml: string[];
	theme: string;
	highlightRev: number;
}

export function createStreamingBlockCache(): StreamingBlockCache {
	return {
		settledRaw: [],
		settledHtml: [],
		theme: '',
		highlightRev: -1,
	};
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
	return globalMarkedInstance.parse(token.raw, {async: false}) as string;
}

/**
 * Partition streaming markdown into cached settled blocks and a single active tail block.
 * Settled blocks are parsed/highlighted/sanitized once; only the tail block runs `remend` and `decorate`.
 */
export function renderStreamingBlocks(
	content: string,
	cache: StreamingBlockCache,
	decorate: (html: string, blockIndex: number) => string = html => html,
	useRemendOverride?: boolean
): RenderedMarkdownBlock[] {
	const rev = highlightRevision.value;
	if (!content) {
		cache.settledRaw = [];
		cache.settledHtml = [];
		return [];
	}

	const theme = currentTheme();
	if (cache.theme !== theme || cache.highlightRev !== rev) {
		cache.settledRaw = [];
		cache.settledHtml = [];
		cache.theme = theme;
		cache.highlightRev = rev;
	}

	const useRemend = useRemendOverride ?? shouldUseRemend();
	const tokens = globalMarkedInstance.lexer(content);
	if (tokens.length === 0) return [];

	// Reference link definitions can span blocks; fall back to single-block render to preserve exact semantics.
	if (hasReferenceDefs(tokens)) {
		const healed = useRemend ? remend(content) : content;
		const html = sanitizeMarkdownHtml(decorate(globalMarkedInstance.parse(healed, {async: false}) as string, 0));
		return [{key: 'full-0', html}];
	}

	// Keep only non-space tokens as blocks; attach trailing whitespace to the tail.
	const settledCount = Math.max(0, tokens.length - 1);
	const blocks: RenderedMarkdownBlock[] = [];

	// Reuse matching prefix of settled blocks; invalidate from first divergence.
	let prefixMatch = 0;
	while (prefixMatch < settledCount && prefixMatch < cache.settledRaw.length && cache.settledRaw[prefixMatch] === tokens[prefixMatch]!.raw) {
		const html = cache.settledHtml[prefixMatch]!;
		if (html) blocks.push({key: `settled-${prefixMatch}`, html});
		prefixMatch += 1;
	}

	if (prefixMatch < cache.settledRaw.length) {
		cache.settledRaw.length = prefixMatch;
		cache.settledHtml.length = prefixMatch;
	}

	for (let i = prefixMatch; i < settledCount; i++) {
		const token = tokens[i]!;
		const html = token.type === 'space' ? '' : sanitizeMarkdownHtml(parseSingleToken(token));
		cache.settledRaw.push(token.raw);
		cache.settledHtml.push(html);
		if (html) blocks.push({key: `settled-${i}`, html});
	}

	const tailToken = tokens[tokens.length - 1]!;
	if (tailToken.type !== 'space') {
		const tailRaw = useRemend ? remend(tailToken.raw) : tailToken.raw;
		const tailHtml = sanitizeMarkdownHtml(decorate(globalMarkedInstance.parse(tailRaw, {async: false}) as string, settledCount));
		if (tailHtml) {
			blocks.push({key: `tail-${settledCount}`, html: tailHtml});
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
		return sanitizeMarkdownHtml(decorate(globalMarkedInstance.parse(healed, {async: false}) as string));
	}

	/**
	 * Render markdown for completed content.
	 * No healing needed since content is complete.
	 */
	function renderComplete(content: string): string {
		void highlightRevision.value;
		if (!content) return '';
		return sanitizeMarkdownHtml(globalMarkedInstance.parse(content, {async: false}) as string);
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
