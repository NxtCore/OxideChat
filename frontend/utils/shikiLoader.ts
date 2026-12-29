import {native, requestAnimationFrame} from '../lib/browser';
import {inTicks} from '../lib/ticks';
import {ref} from '../lib/vue';
import type {HighlighterCore, LanguageInput} from 'shiki/core';

const LANG_ALIASES: Record<string, string> = {
	js: 'javascript',
	ts: 'typescript',
	py: 'python',
	rs: 'rust',
	sh: 'bash',
	shellscript: 'bash',
	yml: 'yaml',
	md: 'markdown',
	cs: 'csharp',
};

const LANG_LOADERS: Record<string, () => Promise<{default: LanguageInput}>> = {
	javascript: () => import('@shikijs/langs/javascript'),
	typescript: () => import('@shikijs/langs/typescript'),
	python: () => import('@shikijs/langs/python'),
	rust: () => import('@shikijs/langs/rust'),
	html: () => import('@shikijs/langs/html'),
	css: () => import('@shikijs/langs/css'),
	json: () => import('@shikijs/langs/json'),
	markdown: () => import('@shikijs/langs/markdown'),
	bash: () => import('@shikijs/langs/bash'),
	sql: () => import('@shikijs/langs/sql'),
	vue: () => import('@shikijs/langs/vue'),
	jsx: () => import('@shikijs/langs/jsx'),
	tsx: () => import('@shikijs/langs/tsx'),
	yaml: () => import('@shikijs/langs/yaml'),
	toml: () => import('@shikijs/langs/toml'),
	shell: () => import('@shikijs/langs/shell'),
	go: () => import('@shikijs/langs/go'),
	java: () => import('@shikijs/langs/java'),
	c: () => import('@shikijs/langs/c'),
	cpp: () => import('@shikijs/langs/cpp'),
	csharp: () => import('@shikijs/langs/csharp'),
};

let coreInstance: HighlighterCore | null = null;
let corePromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>();
const pendingLangs = new Map<string, Promise<void>>();

/**
 * Reactive counter incremented whenever Shiki core or a new grammar finishes loading.
 * Computed properties that read this value automatically re-render upgraded code blocks.
 */
export const highlightRevision = ref(0);
export const isShikiCoreReady = ref(false);

/** The regular expressions of a grammar take a native app's JavaScript engine up to a tenth of a second per block. */
const highlightInTicks = inTicks<string | null>(() => (highlightRevision.value += 1));

export const clearPendingHighlights = highlightInTicks.clear;

export function normalizeShikiLanguage(lang?: string): string {
	const raw = (lang || '').trim().toLowerCase();
	if (!raw) return 'text';
	return LANG_ALIASES[raw] || raw;
}

export function isSupportedShikiLanguage(lang: string): boolean {
	return Object.prototype.hasOwnProperty.call(LANG_LOADERS, lang);
}

export function ensureShikiCore(): Promise<HighlighterCore> {
	if (coreInstance) return Promise.resolve(coreInstance);
	if (!corePromise) {
		corePromise = (async () => {
			const [{createHighlighterCore}, {createJavaScriptRegexEngine}, darkTheme, lightTheme] = await Promise.all([
				import('shiki/core'),
				import('shiki/engine/javascript'),
				import('@shikijs/themes/github-dark'),
				import('@shikijs/themes/github-light'),
			]);
			const hl = await createHighlighterCore({
				themes: [darkTheme.default, lightTheme.default],
				langs: [],
				// NSH's engine refuses one pattern with more than 255 groups in the grammars built on TypeScript; the others colour the code just as well.
				engine: createJavaScriptRegexEngine(native ? {target: 'ES2018', forgiving: true} : undefined),
			});
			coreInstance = hl;
			isShikiCoreReady.value = true;
			highlightRevision.value += 1;
			return hl;
		})().catch(err => {
			corePromise = null;
			throw err;
		});
	}
	return corePromise;
}

// A native app has the grammars at hand and would load them all before it paints the plain code.
const nextFrame = () => new Promise<void>(done => requestAnimationFrame(() => setTimeout(done, 5)));
let turn = Promise.resolve();

export function ensureShikiLanguage(rawLang: string): Promise<void> {
	const lang = normalizeShikiLanguage(rawLang);
	const loader = LANG_LOADERS[lang];
	if (!loader) return Promise.resolve();
	if (loadedLangs.has(lang)) return Promise.resolve();
	const existing = pendingLangs.get(lang);
	if (existing) return existing;

	const task = (async () => {
		if (native) await (turn = turn.then(nextFrame));
		const [hl, grammarMod] = await Promise.all([ensureShikiCore(), loader()]);
		if (!loadedLangs.has(lang)) {
			await hl.loadLanguage(grammarMod.default);
			loadedLangs.add(lang);
			highlightRevision.value += 1;
		}
	})()
		.catch(err => {
			console.warn(`[shiki] Failed to load language "${lang}":`, err);
		})
		.finally(() => {
			pendingLangs.delete(lang);
		});

	pendingLangs.set(lang, task);
	return task;
}

/**
 * Synchronously highlights `code` if Shiki core and `lang` are already loaded.
 * Otherwise triggers a lazy background load for supported languages and returns `null`.
 */
export function highlightCodeSync(code: string, rawLang: string, theme: 'github-dark' | 'github-light'): string | null {
	const lang = normalizeShikiLanguage(rawLang);
	if (!isSupportedShikiLanguage(lang)) return null;

	if (!coreInstance || !loadedLangs.has(lang)) {
		void ensureShikiLanguage(lang);
		return null;
	}

	const highlight = () => {
		try {
			return coreInstance!.codeToHtml(code, {lang, theme});
		} catch {
			return null;
		}
	};
	return native ? (highlightInTicks(`${theme} ${lang} ${code}`, highlight) ?? null) : highlight();
}
