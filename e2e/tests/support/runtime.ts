import type {BrowserContext, Page} from '@playwright/test';

export type AppRuntime = {
	$pinia: {state: {value: Record<string, any>}};
	$router: {push: (target: string) => Promise<unknown>};
	$customFetch: (url: string, options?: {method?: string; body?: unknown}) => Promise<any>;
};

declare global {
	interface Window {
		__oxideApp: AppRuntime;
	}
}

const exposeApp = () => {
	Object.defineProperty(window, '__oxideApp', {
		configurable: true,
		get: () => (document.querySelector('#__nuxt') as any)?.__vue_app__.config.globalProperties ?? (document.querySelector('#app') as any).app,
	});
};

/**
 * Exposes the running app as `window.__oxideApp`, whichever frontend serves the page: Nuxt through
 * `#__nuxt.__vue_app__.config.globalProperties`, Solid through `#app.app`. Playwright serializes the init
 * script into the page, so it stays self-contained; it re-runs on every navigation and the getter resolves
 * the app on each access, so the reference never goes stale. The automatic fixture in `fixtures.ts` covers
 * the test's own page; a context a test creates itself needs an explicit call before its first navigation.
 */
export async function installAppRuntime(target: Page | BrowserContext): Promise<void> {
	await target.addInitScript(exposeApp);
}
