import type {Page} from '@playwright/test';
import {test, expect, Api} from './support/fixtures';
import {chatCompletion, createKeyViaApi, uniqueName, waitForLog} from './support/gateway';
import {AUTH_FILES, MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';
import {createBrokenProvider} from './support/providers';

async function addTarget(page: Page, t: (key: string) => string, displayName: string) {
	await page.getByTestId('gateway-model-target-add').getByRole('button').first().click();
	const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
	await search.fill(displayName);
	await page
		.getByTestId('picker-model')
		.filter({has: page.getByText(displayName, {exact: true})})
		.first()
		.click();
	await expect(search).toBeHidden();
}

const targets = (page: Page) => page.getByTestId('gateway-model-target');

test.describe('gateway models', () => {
	test.describe.configure({mode: 'serial'});

	const name = uniqueName('e2e-gateway');
	const alias = `${name}-latest`;
	let gatewayModelId = '';
	let brokenProviderId = '';
	let brokenModelId = '';
	let failingProviderId = '';

	test.afterAll(async ({browser, baseURL}) => {
		const context = await browser.newContext({baseURL, storageState: AUTH_FILES.admin});
		try {
			const api = new Api(context.request);
			if (gatewayModelId) await api.request.delete(`/api/v1/admin/gateway-models/${gatewayModelId}`);
			if (failingProviderId) await api.request.delete(`/api/v1/admin/providers/${failingProviderId}`);
			if (brokenProviderId) await api.request.delete(`/api/v1/admin/providers/${brokenProviderId}`);
		} finally {
			await context.close();
		}
	});

	test('an admin creates a gateway model with an alias and reorders its targets by drag and drop', async ({page, t, api, seed}) => {
		const broken = await createBrokenProvider(api, uniqueName('gm-fallback'));
		brokenProviderId = broken.providerId;
		brokenModelId = broken.model.id;
		await page.goto('/developer/gateway-models');
		await page.getByTestId('gateway-model-create').click();
		await expect(page).toHaveURL(/\/developer\/gateway-models\/new$/);

		await page.getByTestId('gateway-model-name').fill(name);
		await page.getByTestId('gateway-model-alias-input').fill(alias);
		await page.getByTestId('gateway-model-alias-input').press('Enter');
		await expect(page.getByTestId('gateway-model-alias-chip')).toHaveText(alias);

		await addTarget(page, t, seed.model.displayName);
		await addTarget(page, t, broken.model.displayName);
		await expect(targets(page)).toHaveCount(2);
		await expect(targets(page).nth(1)).toContainText(broken.model.displayName);

		await targets(page).nth(1).locator('.drag-handle').dragTo(targets(page).first().locator('.drag-handle'));
		await expect(targets(page).first()).toContainText(broken.model.displayName);
		await targets(page)
			.first()
			.getByRole('button', {name: t('gateway_models.move_down')})
			.click();
		await expect(targets(page).nth(1)).toContainText(broken.model.displayName);

		await page.getByTestId('gateway-model-share-1').click();
		await expect(page.getByTestId('gateway-model-weight-1')).toBeVisible();
		await page.getByTestId('gateway-model-share-1').click();
		await expect(page.getByTestId('gateway-model-weight-1')).toHaveCount(0);

		await page.getByTestId('settings-save-bar-save').click();
		await expect(page).toHaveURL(/\/developer\/gateway-models\/[0-9a-f-]{36}$/);
		gatewayModelId = page.url().split('/').pop()!;

		await page.reload();
		await expect(page.getByTestId('gateway-model-name')).toHaveValue(name);
		await expect(targets(page).first()).toContainText(seed.model.displayName);
		await expect(targets(page).nth(1)).toContainText(broken.model.displayName);

		await page.goto('/developer/gateway-models');
		const row = page.locator(`[data-testid="gateway-model-row"][data-name="${name}"]`);
		await expect(row.getByTestId('gateway-model-alias')).toHaveText(alias);
		await expect(row.getByTestId('gateway-model-summary')).toHaveText(t('gateway_models.summary', {targets: 2, providers: 2}));
	});

	test('a key calls the gateway model by its alias and the log shows who served it', async ({page, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('gm-key'));
		const listed = await page.request.get('/openai/v1/models', {headers: {authorization: `Bearer ${key.token}`}});
		const ids = (await listed.json()).data.map((model: {id: string}) => model.id);
		expect(ids).toContain(name);
		expect(ids).toContain(alias);

		const response = await chatCompletion(page.request, key.token, {model: alias, max_tokens: 20});
		expect(response.status(), await response.text()).toBe(200);
		expect(response.headers()['x-oxide-model']).toBe(seed.model.publicId);

		const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
		expect(log.public_model_id).toBe(name);
		expect(log.gateway_model_id).toBe(gatewayModelId);
		expect(log.served_model_id).toBe(seed.model.publicId);

		await page.goto('/developer/logs');
		const row = page.locator('tbody tr').filter({hasText: response.headers()['x-request-id'].slice(0, 8)});
		await expect(row.getByTestId('log-gateway-model')).toBeVisible();
		await expect(row.getByTestId('log-served-by')).toContainText(seed.model.publicId);
	});

	test('requests fall back past a target without models and a failing one, which then shows as cooling down', async ({page, api, seed}) => {
		const provider = await api.post('/api/v1/admin/providers', {
			kind: 'OPENAI_COMPAT',
			name: uniqueName('gm-failing'),
			base_url: MOCK_LLM_URL,
			api_key: MOCK_LLM_KEY,
		});
		failingProviderId = provider.id;
		await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
		const models: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
		const failing = models.find(model => model.model_id.endsWith('mock-error'))!;
		await api.put(`/api/v1/admin/gateway-models/${gatewayModelId}`, {
			name,
			enabled: true,
			retries: 0,
			first_chunk_timeout_ms: null,
			aliases: [alias],
			targets: [
				{model_id: brokenModelId, priority: 0, weight: 1},
				{model_id: failing.id, priority: 1, weight: 1},
				{model_id: seed.model.id, priority: 2, weight: 1},
			],
		});
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('gm-fallback-key'));
		const response = await chatCompletion(page.request, key.token, {model: name, max_tokens: 20});
		expect(response.status(), await response.text()).toBe(200);
		expect(response.headers()['x-oxide-model']).toBe(seed.model.publicId);
		const log = await waitForLog(api, key.id, response.headers()['x-request-id']);
		expect(log.served_model_id).toBe(seed.model.publicId);

		await page.goto(`/developer/gateway-models/${gatewayModelId}`);
		await expect(targets(page).nth(1).getByTestId('gateway-model-cooling-down')).toBeVisible();
		await expect(targets(page).nth(2).getByTestId('gateway-model-cooling-down')).toHaveCount(0);
	});

	test('the models page lists the gateway model with its alias and targets, and the playground calls it', async ({page, t, api, seed}) => {
		await page.goto('/developer/models');
		await page.getByTestId('model-filter-gateway').click();
		const row = page.getByTestId(`model-row-${name}`);
		await expect(row.getByTestId('model-gateway-badge')).toBeVisible();
		await expect(row.getByTestId('model-gateway-alias')).toHaveText(alias);
		await page.getByTestId(`model-targets-toggle-${name}`).click();
		await expect(page.getByTestId(`model-targets-${name}`)).toContainText(seed.model.publicId);

		const key = await createKeyViaApi(api, seed.teamId, uniqueName('gm-playground'));
		await page.goto(`/developer/playground?key=${key.id}&model=${encodeURIComponent(name)}`);
		await page.getByLabel(t('developer.playground.token')).fill(key.token);
		await page.getByTestId('playground-prompt').fill('Reply with the single word: pong');
		await page.getByTestId('playground-prompt').press('Control+Enter');
		const reply = page.getByTestId('playground-assistant').last();
		await expect(reply.getByTestId('playground-metrics')).toBeVisible({timeout: 30_000});
		await expect(reply.locator('[role=alert]')).toHaveCount(0);
	});

	test('the aliases tab moves an alias between gateway models and onto a provider model, adds and removes one', async ({page, t, api, seed}) => {
		const next = await api.post('/api/v1/admin/gateway-models', {name: uniqueName('e2e-gateway-next'), targets: [{model_id: seed.model.id, priority: 0, weight: 1}]});
		const aliasRow = (value: string) => page.locator(`[data-testid="gateway-alias-row"][data-alias="${value}"]`);
		const pickGateway = async (trigger: ReturnType<Page['locator']>, id: string) => {
			await trigger.getByRole('button').first().click();
			await page.locator(`[data-testid="picker-preset"][data-preset-id="${id}"]`).click();
		};
		const pickModel = async (trigger: ReturnType<Page['locator']>, displayName: string, publicId: string) => {
			await trigger.getByRole('button').first().click();
			await expect(page.getByRole('dialog')).toHaveCount(1);
			await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(displayName);
			await page.getByTestId('picker-model').filter({has: page.getByText(displayName, {exact: true})}).filter({hasText: publicId}).first().click();
		};
		await page.goto('/developer/gateway-models');
		await page.getByTestId('gateway-models-tab-aliases').click();

		await pickGateway(aliasRow(alias).getByTestId('gateway-alias-target'), next.id);
		await expect(aliasRow(alias).getByTestId('gateway-alias-target')).toContainText(next.name);
		const moved: {aliases: string[]} = await api.get(`/api/v1/admin/gateway-models/${next.id}`);
		expect(moved.aliases).toEqual([alias]);
		await pickGateway(aliasRow(alias).getByTestId('gateway-alias-target'), gatewayModelId);
		await expect(aliasRow(alias).getByTestId('gateway-alias-target')).toContainText(name);

		const extra = `${next.name}-latest`;
		await page.getByTestId('gateway-alias-new').fill(extra);
		await pickGateway(page.getByTestId('gateway-alias-new-target'), next.id);
		await page.getByTestId('gateway-alias-add-submit').click();
		await expect(aliasRow(extra)).toBeVisible();
		await expect(page.getByTestId('gateway-alias-new')).toHaveValue('');

		await pickModel(aliasRow(extra).getByTestId('gateway-alias-target'), seed.model.displayName, seed.model.publicId);
		await expect(aliasRow(extra).getByTestId('gateway-alias-target')).toContainText(seed.model.displayName);
		const onModel: {alias: string; model_id: string}[] = await api.get('/api/v1/admin/gateway-models/aliases');
		expect(onModel).toContainEqual(expect.objectContaining({alias: extra, model_id: seed.model.id}));
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('gm-model-alias'));
		const response = await chatCompletion(page.request, key.token, {model: extra, max_tokens: 20});
		expect(response.status(), await response.text()).toBe(200);
		expect(response.headers()['x-oxide-model']).toBe(seed.model.publicId);

		await aliasRow(extra).getByTestId('gateway-alias-remove').click();
		await expect(aliasRow(extra)).toHaveCount(0);
		await api.delete(`/api/v1/admin/gateway-models/${next.id}`);
	});

	test('a name taken by another gateway model is refused with a translated reason, and deleting frees it', async ({page, t, seed}) => {
		await page.goto('/developer/gateway-models/new');
		await page.getByTestId('gateway-model-name').fill(alias);
		await addTarget(page, t, seed.model.displayName);
		await page.getByTestId('settings-save-bar-save').click();
		await expect(page.getByText(t('gateway_models.error.name_taken'))).toBeVisible();
		await page.getByTestId('settings-save-bar-reset').click();

		await page.goto('/developer/gateway-models');
		const row = page.locator(`[data-testid="gateway-model-row"][data-name="${name}"]`);
		await row.getByTestId('gateway-model-menu').click();
		await page.getByTestId('gateway-model-delete').click();
		await page.getByTestId('gateway-model-delete-confirm').click();
		await expect(row).toHaveCount(0);
	});
});
