import {test, expect} from './support/fixtures';
import {pasteImage} from './support/clipboard';
import {AUTH_FILES, ONE_PIXEL_PNG} from './support/constants';

const SWITCHABLE_THEME = {theme: {}, light: {background: 'rgb(250, 250, 250)'}, dark: {background: 'rgb(10, 10, 10)'}};

test.describe('admin configuration', () => {
	test('the default language applies straight away and can be changed back', async ({page, api, t}) => {
		await page.goto('/settings/admin-config');
		await page.getByTestId('config-language').click();
		await page.getByRole('option', {name: t('settings.appearance.language_de')}).click();
		await page.getByTestId('settings-save-bar-save').click();
		await expect(page.getByTestId('settings-save-bar')).toBeHidden();

		try {
			expect((await api.get('/api/v1/base')).language).toBe('de');
			await expect(page.getByRole('link', {name: 'Konfiguration', exact: true})).toBeVisible();
		} finally {
			await api.patch('/api/v1/admin/config', {language: 'en'});
		}
	});

	test('an image pasted on the icon button or in its dialog becomes the icon', async ({page}) => {
		await page.goto('/settings/admin-config');
		const button = page.getByTestId('config-instance-icon');
		const preview = page.getByTestId('config-instance-icon-preview');
		await expect(button).toBeVisible();
		await expect(preview).toHaveCount(0);
		expect(await pasteImage(button)).toBe(true);
		await expect(preview).toBeVisible();

		if (process.env.E2E_WEB === 'solid') {
			await page.reload();
			await expect(preview).toHaveCount(0);
			await button.click();
			expect(await pasteImage(page.getByTestId('config-instance-icon-dropzone'))).toBe(true);
			await expect(preview).toBeVisible();
		}
	});

	test('a custom instance name and icon show up everywhere and the icon is public', async ({page, t, api, browser, baseURL}) => {
		await page.goto('/settings/admin-config');
		await page.getByTestId('config-instance-name').fill('Acme Chat');
		await page.getByTestId('config-instance-icon-input').setInputFiles({name: 'icon.png', mimeType: 'image/png', buffer: ONE_PIXEL_PNG});
		await expect(page.getByTestId('config-instance-icon-remove')).toBeVisible();
		await page.getByTestId('settings-save-bar-save').click();
		await expect(page.getByTestId('settings-save-bar')).toBeHidden();

		try {
			const base = await api.get('/api/v1/base');
			expect(base.instance.name).toBe('Acme Chat');
			expect(base.instance.icon_id).toBeTruthy();
			await expect(page).toHaveTitle(`${t('settings.tabs.admin_config')} - Acme Chat`);

			await page.goto('/');
			await expect(page.getByTestId('app-name')).toHaveText('Acme Chat');
			await expect(page.getByTestId('app-icon')).toHaveAttribute('src', `/api/v1/files/${base.instance.icon_id}`);
			await expect(page.locator('link[rel="icon"]')).toHaveAttribute('href', `/api/v1/files/${base.instance.icon_id}`);

			const anonymous = await browser.newContext({baseURL, storageState: {cookies: [], origins: []}});
			const icon = await anonymous.request.get(`/api/v1/files/${base.instance.icon_id}`);
			expect(icon.status()).toBe(200);
			expect(icon.headers()['content-type']).toBe('image/png');
			expect((await anonymous.request.get(`/api/v1/images/${base.instance.icon_id}`)).status()).toBe(200);
			const other = await api.post<{id: string; kind: string; url: string}>('/api/v1/files?filename=pixel.png&purpose=image', ONE_PIXEL_PNG);
			expect(other.kind).toBe('image');
			expect(other.url).toBe(`/api/v1/files/${other.id}`);
			expect((await anonymous.request.get(`/api/v1/files/${other.id}`)).status()).toBe(401);
			const document = await api.post<{id: string; kind: string}>('/api/v1/files?filename=notes.txt&purpose=chat_attachment', Buffer.from('notes'));
			expect(document.kind).toBe('document');
			expect((await page.request.get(`/api/v1/files/${document.id}`)).status()).toBe(404);
			await anonymous.close();
		} finally {
			await api.patch('/api/v1/admin/config', {instance: {name: null, icon_id: null}});
		}

		await page.reload();
		await expect(page.getByTestId('app-name')).toHaveText('OxideChat');
	});

	test('an icon that is not an uploaded image is rejected', async ({api}) => {
		await expect(api.patch('/api/v1/admin/config', {instance: {icon_id: crypto.randomUUID()}})).rejects.toThrow(/-> 400/);
		expect((await api.get('/api/v1/base')).instance.icon_id).toBeNull();
	});

	test('a default theme reaches users without their own theme and can be cleared', async ({page, api, t}) => {
		await api.patch('/api/v1/admin/config', {default_theme: SWITCHABLE_THEME});
		try {
			await page.goto('/settings/admin-config');
			await expect(page.getByTestId('config-default-theme')).toContainText(t('settings.admin_config.default_theme_custom'));
			await expect.poll(() => page.evaluate(() => document.body.style.getPropertyValue('--background'))).toMatch(/rgb\((250, 250, 250|10, 10, 10)\)/);

			await page.getByTestId('config-default-theme').click();
			await page.getByRole('option', {name: t('settings.admin_config.default_theme_none')}).click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();

			expect((await api.get('/api/v1/config')).default_theme.light).toEqual({});
			await expect.poll(() => page.evaluate(() => document.body.style.getPropertyValue('--background'))).toBe('');
		} finally {
			await api.patch('/api/v1/admin/config', {default_theme: {theme: {}, light: {}, dark: {}}});
		}
	});
});

test.describe('translations', () => {
	test('an edit is marked, applies live and can be found by the filter', async ({page, api, t}) => {
		const key = 'settings.tabs.budgets';
		const original = t(key);
		const edited = `${original} edited`;
		await page.goto('/settings/translations');
		await page.getByTestId('translations-search').fill(key);
		await page.getByTestId(`translation-${key}`).click();
		await page.getByTestId('translation-value').fill(edited);
		await page.getByTestId('translation-save').click();

		try {
			await expect(page.getByTestId(`translation-${key}`)).toContainText(t('settings.translations.edited'));
			await expect(page.getByRole('link', {name: edited})).toBeVisible();
			await page.getByTestId('translations-edited-only').click();
			await expect(page.getByTestId(`translation-${key}`)).toBeVisible();
		} finally {
			await api.put('/api/v1/admin/i18n/translations', {language: 'en', key_path: key, value: original, is_override: false});
		}
	});
});

test.describe('connection checks', () => {
	test('a saved provider can be tested from its page', async ({page, seed, t}) => {
		await page.goto('/settings/providers');
		const enabled = page.getByTestId(`provider-enabled-${seed.providerId}`);
		await page.locator('[data-provider]').filter({has: enabled}).getByRole('link').click();
		const response = page.waitForResponse(res => /\/api\/v1\/admin\/providers\/[^/]+\/test$/.test(res.url()));
		await page.getByTestId('provider-test').click();
		const result = await (await response).json();
		const expected = result.success ? t('settings.providers.test_success', {count: result.models_found}) : t('settings.providers.test_failed');
		await expect(page.getByText(expected).locator('visible=true').first()).toBeVisible();
	});

	test('an MCP server health check updates its status', async ({page, api, t}) => {
		const server = await api.post('/api/v1/admin/mcp-servers', {name: `health-${Date.now()}`, transport: 'http', connection_config: {url: 'http://127.0.0.1:9/mcp', headers: {}}});
		try {
			await page.goto('/settings/tools');
			await page.getByRole('button', {name: t('sidebar.manage_mcp')}).first().click();
			await page.getByTestId(`mcp-health-${server.id}`).click();
			await expect(page.getByText(t('mcp.health_unhealthy')).first()).toBeVisible();
		} finally {
			await api.delete(`/api/v1/admin/mcp-servers/${server.id}`);
		}
	});
});

test.describe('web search settings', () => {
	test('Staan is offered first and the region only shows for Exa, inside the dialog', async ({page, api, t}) => {
		const tool = await api.post('/api/v1/admin/tools', {
			name: 'websearch',
			display_name: `Web Search ${Date.now()}`,
			source_kind: 'BUILTIN',
			source_config: {builtin_id: 'websearch'},
			settings_schema: {type: 'object', properties: {api_key: {type: 'string', secret: true}, provider: {type: 'string', enum: ['exa', 'tavily']}}},
			functions: [],
		});
		try {
			await page.goto('/settings/tools');
			await page.getByTestId(`tool-settings-${tool.id}`).click();
			const dialog = page.getByRole('dialog');
			const provider = dialog.getByTestId('setting-provider');
			const region = dialog.getByTestId('setting-region');
			await expect(region).toBeHidden();

			await provider.click();
			await expect(page.getByRole('option')).toHaveText(['staan', 'exa', 'tavily']);
			await page.getByRole('option', {name: 'exa'}).click();
			await expect(region).toBeVisible();
			await region.click();
			await page.getByRole('option', {name: 'eu'}).click();
			await expect(dialog.getByText(t('settings.tools.websearch.region_description'))).toBeVisible();
			const [regionBox, dialogBox] = [await region.boundingBox(), await dialog.boundingBox()];
			expect(regionBox!.x + regionBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width);

			await provider.click();
			await page.getByRole('option', {name: 'staan'}).click();
			await expect(region).toBeHidden();
			await dialog.getByTestId('setting-api_key').fill('staan-key');
			await dialog.getByRole('button', {name: t('common.save')}).click();
			await expect(dialog).toBeHidden();
			expect(await api.get(`/api/v1/admin/tools/${tool.id}/settings`)).toEqual({provider: 'staan', api_key: '***'});
		} finally {
			await api.delete(`/api/v1/admin/tools/${tool.id}`);
		}
	});
});

test.describe('member settings', () => {
	test.use({storageState: AUTH_FILES.member});

	test('members see Appearance and Sessions but not admin pages', async ({page, t}) => {
		await page.goto('/settings/profile');
		await expect(page.getByRole('link', {name: t('settings.tabs.appearance')})).toBeVisible();
		await expect(page.getByRole('link', {name: t('settings.tabs.sessions')})).toBeVisible();
		await expect(page.getByRole('link', {name: t('settings.tabs.translations')})).toBeHidden();
	});

	test('other sessions can be ended and the current one stays', async ({page, api, t}) => {
		await page.goto('/settings/sessions');
		const before = await api.get<{id: string; is_current: boolean}[]>('/api/v1/users/@me/sessions');
		expect(before.some(session => session.is_current)).toBe(true);
		for (const session of before.filter(item => !item.is_current)) await api.delete(`/api/v1/users/@me/sessions/${session.id}`);
		await page.reload();
		await expect(page.getByTestId('session-row')).toHaveCount(1);
		await expect(page.getByTestId('session-sign-out')).toHaveCount(0);
		await expect(page.getByTestId('session-row')).toContainText(t('settings.sessions.current'));
		await expect(api.delete('/api/v1/users/@me/sessions/not-a-session')).rejects.toThrow('404');
	});

	test('system mode follows the operating system', async ({page}) => {
		await page.emulateMedia({colorScheme: 'dark'});
		await page.goto('/settings/appearance');
		await page.getByTestId('appearance-mode-system').click();
		await expect(page.locator('body')).toHaveClass(/dark/);

		await page.emulateMedia({colorScheme: 'light'});
		await expect(page.locator('body')).not.toHaveClass(/dark/);
	});
});
