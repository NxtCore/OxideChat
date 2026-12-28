import {readFileSync} from 'node:fs';
import {test as base, expect, type APIRequestContext, type Page} from '@playwright/test';
import {AUTH_FILES} from './constants';
import {installAppRuntime} from './runtime';

export type Seed = {
	adminId: string;
	memberId: string;
	providerId: string;
	teamId: string;
	teamName: string;
	model: import('./providers').SyncedModel;
	pricing: import('./cost').Pricing;
};

type Translator = (key: string, args?: Record<string, string | number>) => string;

type Fixtures = {
	t: Translator;
	tDe: Translator;
	api: Api;
	seed: Seed;
	allowErrors: (...patterns: RegExp[]) => void;
	appRuntime: boolean;
};

type WorkerFixtures = {translations: Record<string, Record<string, unknown>>};

export class Api {
	constructor(readonly request: APIRequestContext) {}

	async call<T = any>(method: string, url: string, data?: unknown): Promise<T> {
		const response = await this.request.fetch(url, {method, data});
		const text = await response.text();
		if (!response.ok()) throw new Error(`${method} ${url} -> ${response.status()}: ${text}`);
		return (text ? JSON.parse(text) : undefined) as T;
	}

	get<T = any>(url: string) {
		return this.call<T>('GET', url);
	}

	post<T = any>(url: string, data?: unknown) {
		return this.call<T>('POST', url, data ?? {});
	}

	put<T = any>(url: string, data?: unknown) {
		return this.call<T>('PUT', url, data ?? {});
	}

	patch<T = any>(url: string, data?: unknown) {
		return this.call<T>('PATCH', url, data ?? {});
	}

	delete<T = any>(url: string) {
		return this.call<T>('DELETE', url);
	}
}

export function translate(translations: Record<string, unknown>, key: string, args: Record<string, string | number> = {}): string {
	let current: unknown = translations;
	for (const part of key.split('.')) {
		current = (current as Record<string, unknown> | undefined)?.[part];
	}
	if (typeof current !== 'string') throw new Error(`Missing translation for "${key}"`);
	return current.replace(/{(\w+)}/g, (match, name) => String(args[name] ?? match));
}

/** Closes an open picker and saves the page's staged changes through the save bar. */
export async function saveSettings(page: Page): Promise<void> {
	await page.keyboard.press('Escape');
	await page.getByTestId('settings-save-bar-save').click();
	await expect(page.getByTestId('settings-save-bar')).toBeHidden();
}

export async function untranslatedKeys(page: Page): Promise<string[]> {
	return page.evaluate(() => {
		const pattern = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){1,}$/;
		const found = new Set<string>();
		const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
		while (walker.nextNode()) {
			const text = walker.currentNode.textContent?.trim() ?? '';
			const parent = walker.currentNode.parentElement;
			if (!parent || parent.closest('code, pre, script, style, [data-allow-key]')) continue;
			if (pattern.test(text) && !/\.(com|test|ts|js|json|md)$/.test(text)) found.add(text);
		}
		for (const element of document.querySelectorAll('[placeholder], [title], [aria-label]')) {
			for (const name of ['placeholder', 'title', 'aria-label']) {
				const value = element.getAttribute(name)?.trim();
				if (value && pattern.test(value)) found.add(value);
			}
		}
		return [...found];
	});
}

/** Collects page errors, console errors and 5xx responses of a page, for pages a test opens in contexts of its own. */
export function collectBrowserErrors(page: Page, isAllowed: (message: string) => boolean = () => false): string[] {
	const problems: string[] = [];
	page.on('pageerror', error => {
		if (!isAllowed(error.message)) problems.push(`pageerror: ${error.message}`);
	});
	page.on('console', message => {
		if (message.type() === 'error' && !message.text().startsWith('Failed to load resource') && !isAllowed(message.text())) problems.push(`console.error: ${message.text()}`);
	});
	page.on('response', response => {
		const url = response.url();
		if (response.status() >= 500 && !isAllowed(`${response.status()} ${url}`)) problems.push(`HTTP ${response.status()} ${response.request().method()} ${url}`);
	});
	return problems;
}

export const test = base.extend<Fixtures, WorkerFixtures>({
	translations: [
		async ({playwright}, use) => {
			const request = await playwright.request.newContext({baseURL: `http://localhost:${process.env.E2E_PORT ?? 3100}`});
			const [en, de] = await Promise.all([
				request.get('/api/v1/i18n/en').then(r => r.json()),
				request.get('/api/v1/i18n/de').then(r => r.json()),
			]);
			await request.dispose();
			await use({en, de});
		},
		{scope: 'worker'},
	],
	t: async ({translations}, use) => {
		await use((key, args) => translate(translations.en, key, args));
	},
	tDe: async ({translations}, use) => {
		await use((key, args) => translate(translations.de, key, args));
	},
	api: async ({page}, use) => {
		await use(new Api(page.request));
	},
	seed: async ({}, use) => {
		await use(JSON.parse(readFileSync(AUTH_FILES.seed, 'utf8')) as Seed);
	},
	appRuntime: [
		async ({page}, use) => {
			await installAppRuntime(page);
			await use(true);
		},
		{auto: true},
	],
	allowErrors: [
		async ({page}, use, testInfo) => {
			const allowed: RegExp[] = [];
			const problems = collectBrowserErrors(page, message => allowed.some(pattern => pattern.test(message)));
			await use((...patterns) => allowed.push(...patterns));
			if (problems.length) {
				await testInfo.attach('browser-errors', {body: problems.join('\n'), contentType: 'text/plain'});
			}
			expect(problems, 'browser errors and failed API calls during the test').toEqual([]);
		},
		{auto: true},
	],
});

export {expect};
