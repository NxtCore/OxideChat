import type {Page} from '@playwright/test';
import {ADMIN, LLM} from './support/constants';
import {pickModel} from './support/chat';
import {test, expect} from './support/fixtures';
import {serveOfficeJs} from './support/office';

const PANE = '/office/pane.html';
const WORD = 'https://word-edit.officeapps.live.com/';

test.skip(process.env.E2E_WEB !== 'solid', 'The Nuxt app is frozen and has no Office pane.');

test.beforeEach(async ({page, context, allowErrors}) => {
	allowErrors(/^ResizeObserver loop/);
	await serveOfficeJs(context);
	await page.setViewportSize({width: 380, height: 800});
});

async function signIn(page: Page) {
	const opened = page.waitForEvent('popup');
	await page.getByTestId('office-sign-in-button').click();
	return opened;
}

test('a signed-in browser signs the pane in, which then chats and stays signed in', async ({page, t, seed}) => {
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);

	const sent: {path: string; cookie?: string; authorization?: string}[] = [];
	page.on('request', async request => {
		const {pathname} = new URL(request.url());
		const {cookie, authorization} = await request.allHeaders();
		if (pathname.startsWith('/api/')) sent.push({path: pathname, cookie, authorization});
	});
	const prompt = `Reply with one short word. Ref ${Date.now()}`;
	const composer = page.locator('textarea').first();
	await composer.fill(prompt);
	await composer.press('Enter');
	const reply = page.locator('[data-testid="message"][data-role="assistant"]');
	await expect(reply.locator('.prose').first()).not.toBeEmpty({timeout: 60_000});
	await expect(page.getByTestId('composer-stop')).toHaveCount(0);

	expect(sent.some(({path}) => path.endsWith('/stream'))).toBe(true);
	for (const request of sent) {
		expect(request.authorization, request.path).toMatch(/^Bearer oxo_/);
		expect(request.cookie, request.path).toBeUndefined();
	}
	await expect(page).toHaveURL(new RegExp(`${PANE}$`));

	await page.reload();
	await expect(page.locator('textarea').first()).toBeVisible();
	await expect(page.getByTestId('office-sign-in')).toHaveCount(0);
});

test('the model reads the text selected in the document', async ({page, t, seed}) => {
	test.skip(!LLM.isMock, 'requires the mock LLM stand-in');
	await page.goto(PANE);
	await signIn(page);
	await pickModel(page, t, seed.model.displayName);
	await page.evaluate(() => Object.assign(window, {wordSelection: 'The notice period is ninety days.\r'}));
	const result = page.waitForRequest(request => request.url().endsWith('/stream/tool-result'));
	const composer = page.locator('textarea').first();
	await composer.fill('READ_SELECTION What does this say?');
	await composer.press('Enter');
	expect((await result).postDataJSON().result).toEqual({text: 'The notice period is ninety days.', total_characters: 33});
	const reply = page.locator('[data-testid="message"][data-role="assistant"]');
	await expect(reply.getByText('Mock selection: The notice period is ninety days.')).toBeVisible();
});

test('ending the session in the settings signs the pane out', async ({page, api}) => {
	await page.goto(PANE);
	await signIn(page);
	await expect(page.locator('textarea').first()).toBeVisible();

	const sessions = await api.get<{id: string; client: string; created_at: string}[]>('/api/v1/users/@me/sessions');
	const office = sessions.filter(({client}) => client === 'office');
	expect(office.length).toBeGreaterThan(0);
	for (const {id} of office) await api.delete(`/api/v1/users/@me/sessions/${id}`);

	await page.reload();
	await expect(page.getByTestId('office-sign-in')).toBeVisible();
});

test('signing out in the pane keeps the browser signed in', async ({page, api, t}) => {
	await page.goto(PANE);
	await signIn(page);
	await page.locator('header button').first().click();
	await page.getByTestId('user-menu-trigger').click();
	await expect(page.getByTestId('sidebar-import-chats')).toHaveCount(0);
	await page.getByText(t('sidebar.logout'), {exact: true}).click();
	await expect(page.getByTestId('office-sign-in')).toBeVisible();
	await api.get('/api/v1/users/@me');
});

test('settings open in the browser and not in the pane', async ({page, t}) => {
	await page.goto(PANE);
	await signIn(page);
	await page.locator('header button').first().click();
	await page.getByTestId('user-menu-trigger').click();
	const opened = page.waitForEvent('popup');
	await page.getByText(t('settings.title'), {exact: true}).click();
	await expect(await opened).toHaveURL(/\/settings/);
	await expect(page).toHaveURL(new RegExp(`${PANE}$`));
	await expect(page.locator('textarea').first()).toBeVisible();
});

test.describe('without a signed-in browser', () => {
	test.use({storageState: {cookies: [], origins: []}});

	test('the sign-in window shows the login page first', async ({page}) => {
		await page.goto(PANE);
		const window = await signIn(page);
		await window.locator('#email').fill(ADMIN.email);
		await window.locator('#password').fill(ADMIN.password);
		await window.locator('#password').press('Enter');
		await expect(page.locator('textarea').first()).toBeVisible();
		expect(window.isClosed()).toBe(true);
	});
});

test.describe('in a frame', () => {
	test.skip(({browserName}) => browserName !== 'chromium', 'The other browsers refuse to show a page without HTTPS in one that has it.');
	test.use({permissions: async ({browserName}, use) => use(browserName === 'chromium' ? ['local-network-access'] : [])});

	async function frame(page: Page, host: string, address: string) {
		await page.route(host, route => route.fulfill({contentType: 'text/html', body: `<iframe src="${address}" allow="local-network-access" width="360" height="700"></iframe>`}));
		await page.goto(host);
		return page.frameLocator('iframe');
	}

	test('Word on the web shows the pane, where a login cookie does not arrive', async ({page, baseURL}) => {
		const pane = await frame(page, WORD, baseURL + PANE);
		const opened = page.waitForEvent('popup');
		await pane.getByTestId('office-sign-in-button').click();
		await opened;
		await expect(pane.locator('textarea').first()).toBeVisible();
	});

	for (const [host, path] of [['https://attacker.example/', PANE], [WORD, '/office/sign-in.html'], [WORD, '/']] as const) {
		test(`${host} cannot frame ${path}`, async ({page, baseURL, allowErrors}) => {
			allowErrors(/frame-ancestors/);
			const refused = page.waitForEvent('console', message => message.text().includes('frame-ancestors'));
			await frame(page, host, baseURL + path);
			await refused;
		});
	}
});

test('admins download a manifest for this server', async ({page, t, baseURL}) => {
	await page.goto('/settings/admin-config');
	const link = page.getByTestId('config-office-manifest');
	await expect(link).toHaveText(t('settings.admin_config.office_download'));
	const manifest = await page.request.get((await link.getAttribute('href'))!);
	expect(manifest.headers()['content-disposition']).toContain('attachment');
	const addresses = [...(await manifest.text()).matchAll(/DefaultValue="(http[^"]+\.(?:png|html))"/g)].map(match => match[1]!);
	expect(addresses.length).toBeGreaterThan(4);
	for (const address of addresses) {
		expect(address.startsWith(`${baseURL}/office/`)).toBe(true);
		const response = await page.request.get(address);
		expect(response.headers()['content-type'], address).toContain(address.endsWith('.png') ? 'image/png' : 'text/html');
	}
});
