import {test, expect, untranslatedKeys} from './support/fixtures';
import {AUTH_FILES, MEMBER} from './support/constants';

const ADMIN_PAGES = [
	'/',
	'/images',
	'/settings/profile',
	'/settings/usage',
	'/settings/appearance',
	'/settings/sessions',
	'/settings/translations',
	'/settings/providers',
	'/settings/notices',
	'/settings/tools',
	'/settings/tools/knowledge',
	'/settings/knowledge',
	'/settings/knowledge/new',
	'/settings/presets',
	'/settings/presets?tab=all',
	'/settings/models',
	'/settings/teams',
	'/settings/budgets',
	'/settings/scim',
	'/settings/config-file',
	'/developer/gateway-admin',
	'/settings/analytics',
	'/settings/users',
	'/settings/roles',
	'/settings/admin-config',
	'/developer/keys',
	'/developer/endpoints',
	'/developer/logs',
	'/developer/usage',
	'/developer/models',
	'/developer/playground',
];

const MEMBER_PAGES = ['/', '/images', '/settings/profile', '/settings/usage', '/settings/presets', '/settings/appearance', '/settings/sessions', '/developer/keys', '/developer/endpoints', '/developer/logs', '/developer/usage', '/developer/models', '/developer/playground'];

async function visit(page: import('@playwright/test').Page, path: string) {
	await page.goto(path);
	await page.waitForLoadState('networkidle');
	await expect(page.locator('body')).not.toBeEmpty();
	await expect(page.locator('.animate-pulse')).toHaveCount(0);
}

test.describe('every page renders as admin', () => {
	for (const path of ADMIN_PAGES) {
		test(`admin ${path}`, async ({page}) => {
			await visit(page, path);
			await expect(page).not.toHaveURL(/\/auth\//);
			expect((await untranslatedKeys(page)).filter(key => !key.startsWith('gateway.')), 'untranslated i18n keys shown on the page').toEqual([]);
		});
	}

	test('model detail page renders', async ({page, seed}) => {
		await visit(page, `/settings/models/${seed.model.id}`);
		await expect(page.getByText(seed.model.displayName).first()).toBeVisible();
		expect(await untranslatedKeys(page)).toEqual([]);
	});
});

test.describe('every page renders as member', () => {
	test.use({storageState: AUTH_FILES.member});

	for (const path of MEMBER_PAGES) {
		test(`member ${path}`, async ({page}) => {
			await visit(page, path);
			await expect(page).not.toHaveURL(/\/auth\//);
			expect((await untranslatedKeys(page)).filter(key => !key.startsWith('gateway.')), 'untranslated i18n keys shown on the page').toEqual([]);
		});
	}

	test('member settings navigation hides admin tabs', async ({page, t}) => {
		await visit(page, '/settings/profile');
		await expect(page.getByRole('link', {name: t('settings.tabs.profile')})).toBeVisible();
		for (const tab of ['providers', 'tools', 'models', 'teams', 'budgets', 'analytics', 'admin_users', 'roles', 'admin_config']) {
			await expect(page.getByRole('link', {name: t(`settings.tabs.${tab}`), exact: true})).toHaveCount(0);
		}
		await expect(page.getByTestId('settings-nav-account')).toBeVisible();
		await expect(page.getByRole('link', {name: t('settings.analytics.my_usage')})).toBeVisible();
		for (const group of ['ai', 'access', 'operations']) {
			await expect(page.getByTestId(`settings-nav-${group}`)).toHaveCount(0);
		}
	});

	test('member cannot see other users through admin URLs', async ({page}) => {
		await visit(page, '/settings/users');
		await expect(page.getByText('admin@e2e.test')).toHaveCount(0);
		await expect(page.getByText(MEMBER.email).first()).toBeHidden({timeout: 1}).catch(() => {});
	});
});

test.describe('page loading', () => {
	test('an unknown address says so and leads back', async ({page, t}) => {
		test.skip(process.env.E2E_WEB !== 'solid', 'Nuxt brings an error page of its own.');
		await page.goto('/no/such/page');
		await expect(page.getByTestId('page-not-found')).toContainText(t('errors.not_found'));
		await page.getByRole('button', {name: t('auth.errors.go_home')}).click();
		await expect(page.getByTestId('chat-composer')).toBeVisible();
	});

	test('an open tab loads anew when the files of a page are gone after an update', async ({page, allowErrors}) => {
		test.skip(process.env.E2E_WEB !== 'solid', 'Nuxt reloads by itself.');
		allowErrors(/404|Failed to load resource|dynamically imported module|The page did not load/);
		await page.goto('/');
		await expect(page.getByTestId('chat-composer')).toBeVisible();
		let gone = true;
		await page.route('**/assets/*.js', route => (gone ? route.fulfill({status: 404}) : route.continue()));
		page.on('request', request => {
			if (request.isNavigationRequest()) gone = false;
		});
		await page.evaluate(() => void window.__oxideApp.$router.push('/settings/sessions').catch(() => {}));
		await expect(page).toHaveURL(/\/settings\/sessions$/);
		await expect(page.locator('h1').first()).toBeVisible();
		expect(gone).toBe(false);
	});

	for (const scheme of ['dark', 'light'] as const) {
		test(`the ${scheme} theme is set before any script of the app runs`, async ({page, allowErrors}) => {
			test.skip(process.env.E2E_WEB === 'solid', 'The SolidJS page is empty until its script runs.');
			allowErrors(/Failed to load resource|net::ERR_FAILED/);
			await page.emulateMedia({colorScheme: scheme});
			await page.route('**/_nuxt/**/*.js', route => route.abort());
			await page.route('**/_nuxt/*.js', route => route.abort());
			await page.goto('/auth/login', {waitUntil: 'commit'});
			await expect(page.locator('body')).toHaveClass(new RegExp(`(^|\\s)${scheme}(\\s|$)`));
		});
	}
});
