import type {Page, Request} from '@playwright/test';
import {test as base, expect, saveSettings, type Api} from './support/fixtures';
import {ADMIN, AUTH_FILES, LLM, MOCK_LLM, MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';
import {createKeyViaApi, uniqueName} from './support/gateway';
import {createSyncedProvider, ensurePricing, type SyncedModel} from './support/providers';

const test = base.extend<{chatModel: SyncedModel}>({
	chatModel: [async ({api, seed}, use) => {
		if (LLM.isMock) return use(seed.model);
		const path = `/api/v1/admin/providers/${seed.providerId}`;
		await api.put(path, {is_enabled: false});
		try {
			const mock = await createSyncedProvider(api, uniqueName('Image chat'), MOCK_LLM);
			try {
				await ensurePricing(api, mock.model.id, MOCK_LLM);
				await use(mock.model);
			} finally {
				await api.delete(`/api/v1/admin/providers/${mock.providerId}`);
			}
		} finally {
			await api.put(path, {is_enabled: true});
		}
	}, {auto: true}],
});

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

async function pickModel(page: Page, model: string) {
	await page.getByTestId('image-model').click();
	await page.getByRole('dialog').getByRole('textbox').fill(model);
	await page.getByTestId('picker-model').filter({hasText: model}).first().getByRole('button').first().click();
}

async function selectArea(page: Page, touch: boolean) {
	await page.getByTestId('image-select-area').click();
	const canvas = page.getByTestId('image-canvas');
	await expect(canvas.locator('img').first()).toHaveJSProperty('draggable', false);
	const box = (await canvas.boundingBox())!;
	if (touch) {
		const client = await page.context().newCDPSession(page);
		const point = (fraction: number) => [{x: box.x + box.width * fraction, y: box.y + box.height * fraction}];
		try {
			await client.send('Emulation.setTouchEmulationEnabled', {enabled: true});
			await client.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: point(0.2)});
			for (const step of [0.3, 0.4, 0.5, 0.6]) await client.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: point(step)});
			await client.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
		} finally {
			await client.send('Emulation.setTouchEmulationEnabled', {enabled: false});
			await client.detach();
		}
	} else {
		await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.2);
		await page.mouse.down();
		await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, {steps: 4});
		await page.mouse.up();
	}
	await expect(page.getByTestId('image-area')).toBeVisible();
}

test.describe('Images page', () => {
	test.describe.configure({mode: 'serial'});

	let providerId: string;

	test.beforeEach(async ({api}) => {
		providerId = await createStudio(api);
	});

	test.afterEach(async ({api}) => {
		await api.put('/api/v1/admin/config/images/assignments', EVERYONE);
		await api.patch('/api/v1/admin/config', {images: {enabled: true}});
		await api.delete(`/api/v1/admin/providers/${providerId}`);
	});

	test('the page is on until an admin turns it off', async ({page}) => {
		await page.goto('/');
		await expect(page.getByTestId('sidebar-images')).toBeVisible();

		await page.goto('/settings/admin-config?tab=images');
		await page.getByTestId('config-images').click();
		await saveSettings(page);
		await page.goto('/');
		await expect(page.getByTestId('app-name')).toBeVisible();
		await expect(page.getByTestId('sidebar-images')).toHaveCount(0);
	});

	test('a failed access change leaves Images disabled', async ({api, page, allowErrors}) => {
		allowErrors(/400/);
		await api.patch('/api/v1/admin/config', {images: {enabled: false}});
		await page.goto('/settings/admin-config?tab=images');
		await page.getByTestId('config-images').click();
		await page.getByTestId('config-images-targets-remove').click();
		const path = '/api/v1/admin/config/images/assignments';
		await page.route(path, route => route.fulfill({status: 400, json: {}}), {times: 1});
		const failed = page.waitForResponse(response => response.url().endsWith(path) && response.status() === 400);
		await page.getByTestId('settings-save-bar-save').click();
		await failed;
		await expect(page.getByTestId('settings-save-bar-save')).toBeEnabled();
		expect((await api.get('/api/v1/base')).images.enabled).toBe(false);
	});

	test('an SVG is made, edited by hand, changed by a model and deleted', async ({page, t}) => {
		await page.goto('/');
		await page.getByTestId('sidebar-images').click();
		await expect(page).toHaveURL(/\/images$/);

		await page.getByTestId('image-output-svg').click();
		await pickModel(page, 'Studio Vector');
		const prompt = `A sunrise ${Date.now()}`;
		const run = await generate(page, t, prompt);
		await run.getByTestId('image-result').click();
		await expect(page).toHaveURL(/\/images\/[0-9a-f-]{36}$/);

		await page.getByTestId('svg-tab-code').click();
		const code = page.getByTestId('svg-code');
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

	test('Enter in the model search does not start a run', async ({page}) => {
		const isStart = (request: Request) => request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/image-runs';
		let starts = 0;
		page.on('request', request => {
			if (isStart(request)) starts++;
		});
		await page.goto('/images');
		await pickModel(page, 'Studio Paint');
		await page.getByTestId('image-prompt').fill('A quiet harbour');
		await expect(page.getByTestId('image-generate')).toBeEnabled();
		await page.getByTestId('image-model').click();
		const search = page.getByRole('dialog').getByRole('textbox');
		await search.fill('Studio');
		await search.press('Enter');
		await expect(search).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(search).toHaveCount(0);
		const started = page.waitForResponse(response => isStart(response.request()));
		await page.getByTestId('image-generate').click();
		expect((await started).ok()).toBe(true);
		expect(starts).toBe(1);
	});

	test('a picture becomes an SVG, and a refused prompt says why', async ({page, t, api}) => {
		await page.goto('/images');
		const budget = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/me/budget');
		await pickModel(page, 'Studio Paint');
		const run = await generate(page, t, `A red barn ${Date.now()}`);
		await expect(run.getByTestId('image-result')).toBeVisible();
		await budget;
		await run.getByTestId('image-result').click();
		await page.getByTestId('image-action-vectorize').click();
		await expect(page.getByTestId('image-canvas').getByTestId('image-creating')).toBeVisible();
		await expect(page.getByTestId('image-action-vectorize')).toBeDisabled();
		await expect(page.getByTestId('image-version')).toHaveCount(2);
		await expect(page.getByTestId('image-creating')).toHaveCount(0);
		await expect(page.getByTestId('svg-color').first()).toBeVisible();

		await page.goto('/images');
		await pickModel(page, 'Studio Paint');
		const refused = await generate(page, t, `REFUSEME ${Date.now()}`);
		await expect(refused.getByRole('alert')).toContainText('this prompt was refused');
	});

	test('models of every provider are offered with what their APIs take', async ({page, t, api, browserName}) => {
		const painters = [
			{vendor: 'openai', kind: 'OPENAI', model: 'gpt-image-2.6-flare', ratio: true, quality: true, reported_cost: undefined},
			{vendor: 'cortecs', kind: 'CORTECS', model: 'gemini-3.1-flash-image', ratio: true, quality: false, reported_cost: {unit: 'credits', usd_per_credit: '0.000001', source: 'usage.cost'}},
			{vendor: 'google', kind: 'GOOGLE', model: 'gemini-nano-banana-3', ratio: true, quality: false, reported_cost: undefined},
		];
		const created: string[] = [];
		try {
			for (const {vendor, kind, reported_cost} of painters) {
				const provider = await api.post('/api/v1/admin/providers', {kind, name: uniqueName(vendor), base_url: `${MOCK_LLM_URL}/painters/${vendor}`, api_key: MOCK_LLM_KEY, reported_cost});
				created.push(provider.id);
				const sync = await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
				expect(sync.success, JSON.stringify(sync)).toBe(true);
			}
			for (const {vendor, model, ratio, quality} of painters) {
				await page.goto('/images');
				await pickModel(page, model);
				await expect(page.getByTestId('image-ratio')).toHaveCount(ratio ? 1 : 0);
				await expect(page.getByTestId('image-quality')).toHaveCount(quality ? 1 : 0);
				await page.getByTestId('image-ratio').click();
				await page.getByRole('option', {name: '16:9'}).click();
				if (quality) {
					await page.getByTestId('image-quality').click();
					await page.getByRole('option', {name: t('images.quality.low')}).click();
				}
				const run = await generate(page, t, `A ${vendor} house ${Date.now()}`);
				await expect(run.getByTestId('image-result')).toBeVisible();
				await run.getByTestId('image-result').click();
				await page.getByTestId('image-change').fill('Paint it green');
				await page.getByTestId('image-change-submit').click();
				await expect(page.getByTestId('image-version')).toHaveCount(2);
				await selectArea(page, browserName === 'chromium' && vendor === 'google');
				await page.getByTestId('image-change').fill('A red door');
				await page.getByTestId('image-change-submit').click();
				await expect(page.getByTestId('image-version')).toHaveCount(3);
				await expect(page.getByTestId('image-version-pending')).toHaveCount(0);
			}
			await expect(async () => {
				const runs: {items: {model: {id: string} | null; prompt: string; cost: number | null}[]} = await api.get('/api/v1/image-runs');
				for (const {vendor} of painters) expect(runs.items.find(run => run.prompt.startsWith(`A ${vendor} house`))?.cost, vendor).toBeGreaterThan(0);
			}).toPass();
		} finally {
			for (const id of created) await api.delete(`/api/v1/admin/providers/${id}`);
		}
	});

	test('gateway edits send every allowed Cortecs provider', async ({api, request, seed}) => {
		const routing = (await api.get('/api/v1/config')).provider_routing;
		const provider = await api.post('/api/v1/admin/providers', {kind: 'CORTECS', name: uniqueName('Cortecs'), base_url: `${MOCK_LLM_URL}/painters/cortecs`, api_key: MOCK_LLM_KEY});
		try {
			await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
			const models: {model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
			const model = models.find(row => row.model_id.endsWith('gemini-3.1-flash-image'))!;
			const key = await createKeyViaApi(api, seed.teamId, uniqueName('edit-key'));
			await api.patch('/api/v1/admin/config', {provider_routing: {...routing, allowed_providers: {CORTECS: ['google', 'scaleway']}}});
			const response = await request.post('/openai/v1/images/edits', {
				headers: {authorization: `Bearer ${key.token}`},
				multipart: {model: model.model_id, prompt: 'Check both providers', image: {name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('png')}},
			});
			expect(response.status(), await response.text()).toBe(200);
		} finally {
			await api.patch('/api/v1/admin/config', {provider_routing: routing});
			await api.delete(`/api/v1/admin/providers/${provider.id}`);
		}
	});

	test('a chat model writes an SVG and changes its code, and appears for SVGs only', async ({page, t, chatModel}) => {
		await page.goto('/images');
		await page.getByTestId('image-model').click();
		await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(chatModel.publicId);
		await expect(page.getByTestId('picker-model')).toHaveCount(0);
		await page.keyboard.press('Escape');

		await page.getByTestId('image-output-svg').click();
		await pickModel(page, chatModel.publicId);
		const run = await generate(page, t, `A lighthouse ${Date.now()}`);
		await expect(run.getByTestId('image-preview')).toBeVisible({timeout: 30_000});
		await expect(run.getByTestId('image-result')).toBeVisible({timeout: 30_000});
		await run.getByTestId('image-result').click();
		await page.getByTestId('image-change').fill('Add a boat');
		await expect(page.getByTestId('image-model')).toContainText(chatModel.displayName);
		await page.getByTestId('image-change-submit').click();
		await expect(page.getByTestId('image-version')).toHaveCount(2, {timeout: 30_000});
		await page.getByTestId('svg-tab-code').click();
		await expect(page.getByTestId('svg-code')).not.toContainText('script');
	});

	test('edits by hand survive a change that is running, and its result waits for the user', async ({page, t, chatModel}) => {
		await page.goto('/images');
		await page.getByTestId('image-output-svg').click();
		await pickModel(page, chatModel.publicId);
		const run = await generate(page, t, `A windmill ${Date.now()}`);
		await run.getByTestId('image-result').click({timeout: 30_000});
		await page.getByTestId('image-change').fill('Add a boat');
		await page.getByTestId('image-change-submit').click();
		await expect(page.getByTestId('image-version-pending')).toBeVisible();
		await page.getByTestId('svg-text').fill('Edited by hand');
		await expect(page.getByTestId('image-version')).toHaveCount(2, {timeout: 30_000});
		await expect(page.getByTestId('image-version').first()).toHaveAttribute('aria-current', 'true');
		await expect(page.getByTestId('svg-text')).toHaveValue('Edited by hand');
		await page.getByTestId('svg-save').click();
		await expect(page.getByTestId('image-version')).toHaveCount(3);
		await expect(page.getByTestId('svg-text')).toHaveValue('Edited by hand');
		await expect(page.getByTestId('svg-save')).toHaveCount(0);
	});

	test('a late poll cannot hide a second change', async ({page, t}) => {
		await page.goto('/images');
		await pickModel(page, 'Studio Paint');
		const run = await generate(page, t, `An orchard ${Date.now()}`);
		await run.getByTestId('image-result').click();
		const change = page.getByTestId('image-change');
		await change.fill('Plant a tree');
		const held = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		await page.route('**/api/v1/image-versions/*', async route => {
			const response = await route.fetch();
			if ((await response.json()).some((version: {run: {status: string}}) => version.run.status === 'running')) return route.fulfill({response});
			held.resolve();
			await release.promise;
			await route.fulfill({response});
		});
		await page.getByTestId('image-change-submit').click();
		try {
			await held.promise;
			await change.fill('Add another tree');
			await page.getByTestId('image-change-submit').click();
			await expect(page.getByTestId('image-version-pending')).toHaveCount(2);
		} finally {
			release.resolve();
		}
		await expect(page.getByTestId('image-version')).toHaveCount(3);
		await expect(page.getByTestId('image-version').last()).toHaveAttribute('aria-current', 'true');
	});

	test('the page follows models and runs that change elsewhere', async ({page, t, api}) => {
		await page.goto('/images');
		await page.getByTestId('image-output-svg').click();
		await page.getByTestId('image-model').click();
		const vector = page.getByTestId('picker-model').filter({hasText: 'Studio Vector'});
		await expect(vector).toHaveCount(1);
		await page.keyboard.press('Escape');
		await page.getByRole('tab', {name: t('images.output_image')}).click();
		await pickModel(page, 'Studio Paint');
		const run = await generate(page, t, `A kite ${Date.now()}`);
		const {items}: {items: {id: string}[]} = await api.get('/api/v1/image-runs');
		await api.delete(`/api/v1/image-runs/${items[0]!.id}`);
		await expect(run).toHaveCount(0);

		const open = (path: string) => page.evaluate(target => window.__oxideApp.$router.push(target), path);
		await open('/settings/providers');
		await page.getByTestId(`provider-enabled-${providerId}`).click();
		await expect(page.getByTestId(`provider-enabled-${providerId}`)).not.toBeChecked();
		const models = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/image-models');
		await open('/images');
		await models;
		await expect(page.getByTestId('image-output-svg'), 'only chat models are left, which make SVGs').toHaveCount(0);
		await page.getByTestId('image-model').click();
		await expect(page.getByTestId('picker-model').first()).toBeVisible();
		await expect(vector).toHaveCount(0);
	});

	test('a model that only removes backgrounds is offered for that alone', async ({page, t}) => {
		await page.goto('/images');
		await pickModel(page, 'Studio Paint');
		const run = await generate(page, t, `A cat ${Date.now()}`);
		await run.getByTestId('image-result').click();
		await page.getByTestId('image-model').click();
		await expect(page.getByTestId('picker-model').first()).toBeVisible();
		await expect(page.getByTestId('picker-model').filter({hasText: 'Remove Background'})).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('image-action-transparent')).toContainText('Remove Background');
		await page.getByTestId('image-action-transparent').click();
		await expect(page.getByTestId('image-version')).toHaveCount(2);
	});

	test('automatic selection follows a refreshed budget and shows translated errors', async ({page, api, t, chatModel, allowErrors}) => {
		allowErrors(/400/);
		const models: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${providerId}/models`);
		const vector = models.find(row => row.model_id.endsWith('studio/vector'))!;
		await page.goto('/images');
		await page.getByTestId('image-output-svg').click();
		await pickModel(page, 'Studio Vector');
		await page.route('**/api/v1/me/budget', async route => {
			const response = await route.fetch();
			await route.fulfill({response, json: {...await response.json(), blocked_model_ids: [vector.id]}});
		});
		const run = await generate(page, t, `Budget ${Date.now()}`);
		await expect(run.getByTestId('image-result')).toBeVisible();
		await expect(page.getByTestId('image-model')).toContainText(chatModel.displayName);
		await page.route('**/api/v1/image-runs', route => route.fulfill({status: 400, json: {errors: [{details: {reason: 'model_unavailable'}}]}}), {times: 1});
		await page.getByTestId('image-generate').click();
		await expect(page.getByText(t('images.error.model_unavailable')).first()).toBeVisible();
	});

	test('the model picker filters by provider and favourites', async ({page, api}) => {
		await page.goto('/images');
		await page.getByTestId('image-output-svg').click();
		await page.getByTestId('image-model').click();
		const rows = page.getByTestId('picker-model');
		const vector = rows.filter({hasText: 'Studio Vector'});
		await expect(vector).toHaveCount(1);
		await expect(rows.first(), 'models made for SVGs come before chat models').toContainText('Studio Vector');
		const provider = (await api.get(`/api/v1/admin/providers/${providerId}`)).name;
		await page.getByRole('button', {name: provider, exact: true}).click();
		await expect(rows).toHaveCount(1);
		await vector.getByTestId('image-model-favorite').click();
		await page.getByTestId('image-model-favorites').click();
		await expect(vector).toHaveCount(1);
		await page.reload();
		await page.getByTestId('image-output-svg').click();
		await page.getByTestId('image-model').click();
		await page.getByTestId('image-model-favorites').click();
		await expect(vector).toHaveCount(1);
	});

	test('a favourite chosen in the composer is one on the page too, without a reload', async ({page, t, api, chatModel}) => {
		await api.post(`/api/v1/models/${chatModel.id}/favorite`, {is_favorite: false});
		const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
		const star = page.getByTestId('picker-model').filter({hasText: chatModel.displayName}).first().getByRole('button', {name: t('chat.model_selector.toggle_favorite')});
		const openPicker = async () => {
			await page.getByTestId('image-output-svg').click();
			await page.getByTestId('image-model').click();
			await search.fill(chatModel.publicId);
		};
		try {
			await page.goto('/images');
			await openPicker();
			await expect(star).toHaveAttribute('aria-pressed', 'false');
			await page.keyboard.press('Escape');
			await page.getByRole('button', {name: t('chat.list.new_chat')}).first().click();
			await page.getByTestId('model-selector').click();
			const found = page.waitForResponse(response => new URL(response.url()).searchParams.get('query') === chatModel.publicId);
			await search.fill(chatModel.publicId);
			await found;
			const saved = page.waitForResponse(response => response.url().endsWith(`/api/v1/models/${chatModel.id}/favorite`));
			await star.click();
			await saved;
			await page.keyboard.press('Escape');
			await page.getByTestId('sidebar-images').click();
			await openPicker();
			await expect(star).toHaveAttribute('aria-pressed', 'true');
		} finally {
			await api.post(`/api/v1/models/${chatModel.id}/favorite`, {is_favorite: false});
		}
	});

	test('deleting a run hides none of the older ones', async ({page, t, api}) => {
		const models: {id: string; model_id: string}[] = await api.get('/api/v1/image-models');
		const paint = models.find(model => model.model_id.endsWith('studio/paint'))!;
		const mark = `Row ${Date.now()}`;
		for (let index = 1; index <= 22; index++) await api.post('/api/v1/image-runs', {action: 'generate', model_id: paint.id, prompt: `${mark} no. ${index}.`, output: 'image'});
		await page.goto('/images');
		const rows = page.getByTestId('image-run').filter({hasText: mark});
		await expect(rows).toHaveCount(20);
		await rows.first().getByRole('button', {name: t('images.delete')}).click();
		await page.getByRole('dialog').getByRole('button', {name: t('images.delete')}).click();
		await expect(rows.filter({hasText: 'no. 22.'})).toHaveCount(0);
		await page.getByRole('button', {name: t('images.load_more')}).click();
		await expect(rows.filter({hasText: 'no. 1.'})).toHaveCount(1);
		await expect(rows).toHaveCount(21);
	});

	test('only the chosen users get the page', async ({page, api, browser, baseURL, seed, allowErrors}) => {
		allowErrors(/403/);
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

	test('guard rules and the provider allowlist cover the page and the gateway image routes', async ({page, t, api, request, seed, chatModel, allowErrors}) => {
		allowErrors(/403|404/);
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
					{type: 'decision', id: 'check', model_id: chatModel.id, policy: {description: 'it contains the exact word BLOCKME.', positive_examples: [], negative_examples: [], categories: []}, threshold: 0.5, timeout_ms: 30000, context_messages: 0},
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
			const repeated = new FormData();
			repeated.append('model', paint.model_id);
			repeated.append('prompt', 'a barn');
			repeated.append('prompt', 'BLOCKME');
			repeated.append('image', new Blob(['png'], {type: 'image/png'}), 'a.png');
			expect((await request.post('/openai/v1/images/edits', {headers, multipart: repeated})).status()).toBe(400);
			for (const send of [create, edit]) {
				expect((await send('a barn')).status()).toBe(200);
				const blocked = await send('BLOCKME');
				expect(blocked.status()).toBe(403);
				expect(blocked.headers()['x-oxide-guard']).toBe('blocked');
				expect((await blocked.json()).error).toMatchObject({code: 'guard_blocked', message: 'Not in pictures'});
			}
			const second = models.find(model => model.model_id.endsWith('studio/vector'))!;
			const name = uniqueName('e2e-images');
			const gateway = await api.post('/api/v1/admin/gateway-models', {
				name,
				enabled: true,
				retries: 0,
				first_chunk_timeout_ms: null,
				aliases: [],
				targets: [
					{model_id: paint.id, priority: 0, weight: 1},
					{model_id: second.id, priority: 1, weight: 1},
				],
			});
			try {
				const ask = (prompt: string) => request.post('/openai/v1/images/generations', {headers, data: {model: name, prompt}});
				const blocked = await ask('BLOCKME');
				expect(blocked.status(), 'a block is final, whatever the other target allows').toBe(403);
				expect(blocked.headers()['x-oxide-guard']).toBe('blocked');
				const answered = await ask('a barn');
				expect(answered.status()).toBe(200);
				expect(answered.headers()['x-oxide-model'], 'a blocked prompt cools no target down').toBe(paint.model_id);
			} finally {
				await api.delete(`/api/v1/admin/gateway-models/${gateway.id}`);
			}

			await page.goto('/images');
			await pickModel(page, 'Studio Paint');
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

	test('the link is there right after signing in, without a reload', async ({page, context, t}) => {
		await context.clearCookies();
		await page.goto('/auth/login');
		await page.getByLabel(t('auth.login.email')).fill(ADMIN.email);
		await page.getByLabel(t('auth.login.password')).fill(ADMIN.password);
		await page.getByRole('button', {name: t('auth.login.submit')}).click();
		await page.getByTestId('sidebar-images').click();
		await expect(page).toHaveURL(/\/images$/);
		await expect(page.getByRole('combobox', {name: t('images.count')})).toHaveText(t('images.count_one'));
	});
});
