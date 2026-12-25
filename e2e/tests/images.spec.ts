import type {Page} from '@playwright/test';
import {test, expect, saveSettings, type Api} from './support/fixtures';
import {AUTH_FILES, MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';
import {createKeyViaApi, uniqueName} from './support/gateway';

const EVERYONE = {targets: [{kind: 'everyone'}]};

async function createStudio(api: Api): Promise<string> {
	const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENROUTER', name: uniqueName('Studio'), base_url: `${MOCK_LLM_URL}/studio`, api_key: MOCK_LLM_KEY});
	const sync = await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
	expect(sync.success, JSON.stringify(sync)).toBe(true);
	return provider.id;
}

async function generate(page: Page, t: (key: string) => string, prompt: string) {
	await page.getByTestId('image-prompt').fill(prompt);
	await page.getByRole('combobox', {name: t('images.count')}).click();
	await page.getByRole('option', {name: t('images.count_one')}).click();
	await page.getByTestId('image-generate').click();
	const run = page.getByTestId('image-run').filter({hasText: prompt});
	await expect(run.getByTestId('image-pending')).toBeVisible();
	return run;
}

test.describe('Images page', () => {
	test.describe.configure({mode: 'serial'});

	let providerId: string;

	test.beforeEach(async ({api}) => {
		providerId = await createStudio(api);
	});

	test.afterEach(async ({api}) => {
		await api.put('/api/v1/admin/config/images/assignments', EVERYONE);
		await api.patch('/api/v1/admin/config', {images: {enabled: false}});
		await api.delete(`/api/v1/admin/providers/${providerId}`);
	});

	test('an SVG is made, edited by hand, changed by a model and deleted', async ({page, t}) => {
		await page.goto('/settings/admin-config?tab=images');
		await page.getByTestId('config-images').click();
		await saveSettings(page);
		await page.goto('/');
		await page.getByTestId('sidebar-images').click();
		await expect(page).toHaveURL(/\/images$/);

		await page.getByTestId('image-output-svg').click();
		const prompt = `A sunrise ${Date.now()}`;
		const run = await generate(page, t, prompt);
		await run.getByTestId('image-result').click();
		await expect(page).toHaveURL(/\/images\/[0-9a-f-]{36}$/);

		await page.getByTestId('svg-tab-code').click();
		const code = page.locator('pre code');
		await expect(code).toContainText('id="sun"');
		await expect(code).not.toContainText('script');
		await page.getByRole('tab', {name: t('images.svg.edit')}).click();
		await page.getByTestId('svg-text').fill('Good morning');
		await page.getByTestId('svg-save').click();
		await expect(page.getByTestId('image-version')).toHaveCount(2);
		await expect(page.getByTestId('svg-text')).toHaveValue('Good morning');

		await page.getByTestId('image-change').fill('Make the sun bigger');
		await page.getByTestId('image-change-submit').click();
		await expect(page.getByTestId('image-version-pending')).toBeVisible();
		await expect(page.getByTestId('image-version')).toHaveCount(3);
		await expect(page.getByTestId('image-version').last()).toHaveAttribute('aria-current', 'true');

		await page.getByTestId('image-back').click();
		await expect(run.getByTestId('image-result')).toContainText(t('images.version_count', {count: 3}));
		await run.getByRole('button', {name: t('images.delete')}).click();
		await page.getByRole('dialog').getByRole('button', {name: t('images.delete')}).click();
		await expect(run).toHaveCount(0);
	});

	test('a picture becomes an SVG, and a refused prompt says why', async ({page, t, api}) => {
		await api.patch('/api/v1/admin/config', {images: {enabled: true}});
		await page.goto('/images');
		const run = await generate(page, t, `A red barn ${Date.now()}`);
		await run.getByTestId('image-result').click();
		await page.getByTestId('image-action-vectorize').click();
		await expect(page.getByTestId('image-version')).toHaveCount(2);
		await expect(page.getByTestId('svg-color').first()).toBeVisible();

		await page.goto('/images');
		const refused = await generate(page, t, `REFUSEME ${Date.now()}`);
		await expect(refused.getByRole('alert')).toContainText('this prompt was refused');
	});

	test('only the chosen users get the page', async ({page, api, browser, baseURL, seed, allowErrors}) => {
		allowErrors(/403/);
		await api.patch('/api/v1/admin/config', {images: {enabled: true}});
		await api.put('/api/v1/admin/config/images/assignments', {targets: [{kind: 'user', id: seed.memberId}]});
		await page.goto('/');
		await expect(page.locator('textarea').first()).toBeVisible();
		await expect(page.getByTestId('sidebar-images')).toHaveCount(0);
		expect((await page.request.get('/api/v1/image-runs')).status()).toBe(403);

		const member = await browser.newContext({baseURL, storageState: AUTH_FILES.member});
		try {
			const memberPage = await member.newPage();
			await memberPage.goto('/images');
			await expect(memberPage.getByTestId('image-composer')).toBeVisible();
		} finally {
			await member.close();
		}
	});

	test('guard rules and the provider allowlist cover the page and the gateway image routes', async ({page, t, api, request, seed, allowErrors}) => {
		allowErrors(/403|404/);
		await api.patch('/api/v1/admin/config', {images: {enabled: true}});
		const routing = (await api.get('/api/v1/config')).provider_routing;
		const models: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${providerId}/models`);
		const paint = models.find(model => model.model_id.endsWith('studio/paint'))!;
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('image-key'));
		const headers = {authorization: `Bearer ${key.token}`};
		const create = (prompt: string) => request.post('/openai/v1/images/generations', {headers, data: {model: paint.model_id, prompt}});
		const edit = (prompt: string) =>
			request.post('/openai/v1/images/edits', {headers, multipart: {model: paint.model_id, prompt, image: {name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('png')}}});
		const rule = await api.post('/api/v1/admin/guard/rules', {
			name: uniqueName('Image rule'),
			enabled: true,
			mode: 'enforce',
			priority: 0,
			applies_to: ['gateway', 'web_chat'],
			flow: {
				v: 1,
				nodes: [
					{type: 'decision', id: 'check', model_id: seed.model.id, policy: {description: 'it contains the exact word BLOCKME.', positive_examples: [], negative_examples: [], categories: []}, threshold: 0.5, timeout_ms: 30000, context_messages: 0},
					{type: 'block', id: 'match', message: 'Not in pictures', show_reason: false},
					{type: 'pass', id: 'no_match'},
					{type: 'block', id: 'error', message: null, show_reason: true},
				],
				edges: [
					{from: 'check', to: 'match', on: 'match'},
					{from: 'check', to: 'no_match', on: 'no_match'},
					{from: 'check', to: 'error', on: 'error'},
				],
			},
		});
		try {
			await api.put(`/api/v1/admin/guard/rules/${rule.id}/assignments`, {targets: [{kind: 'model', id: paint.id}, {kind: 'user', id: seed.adminId}]});
			for (const send of [create, edit]) {
				expect((await send('a barn')).status()).toBe(200);
				const blocked = await send('BLOCKME');
				expect(blocked.status()).toBe(403);
				expect(blocked.headers()['x-oxide-guard']).toBe('blocked');
				expect((await blocked.json()).error).toMatchObject({code: 'guard_blocked', message: 'Not in pictures'});
			}
			await page.goto('/images');
			const run = await generate(page, t, `BLOCKME ${Date.now()}`);
			await expect(run.getByRole('alert')).toContainText('Not in pictures');

			await api.patch('/api/v1/admin/config', {provider_routing: {...routing, allowed_providers: {OPENROUTER: ['azure']}}});
			for (const send of [create, edit]) expect((await send('a barn')).status()).toBe(404);
			await api.patch('/api/v1/admin/config', {provider_routing: {...routing, allowed_providers: {OPENROUTER: ['studio']}}});
			for (const send of [create, edit]) expect((await send('a barn')).status()).toBe(200);
		} finally {
			await api.patch('/api/v1/admin/config', {provider_routing: routing});
			await api.delete(`/api/v1/admin/guard/rules/${rule.id}`);
		}
	});
});
