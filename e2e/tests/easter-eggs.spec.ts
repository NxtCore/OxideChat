import type {Page} from '@playwright/test';
import {test, expect, type Api} from './support/fixtures';
import {uniqueName} from './support/gateway';
import {LLM, MOCK_LLM_KEY, MOCK_LLM_URL} from './support/constants';
import {ensurePricing} from './support/providers';

type Model = {id: string; model_id: string; display_name: string};

async function chonkProvider(api: Api): Promise<{providerId: string; models: Record<'le_chonk' | 'nano' | 'flash', Model>}> {
	const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Chonk'), base_url: `${MOCK_LLM_URL}/chonk`, api_key: MOCK_LLM_KEY});
	const sync = await api.post(`/api/v1/admin/providers/${provider.id}/sync`);
	expect(sync.success).toBe(true);
	const list: Model[] = await api.get(`/api/v1/admin/providers/${provider.id}/models`);
	const find = (id: string) => list.find(model => model.model_id === id || model.model_id.endsWith(`/${id}`))!;
	return {providerId: provider.id, models: {le_chonk: find('mistral-large-4'), nano: find('mistral-5-nano'), flash: find('mistral-5-flash')}};
}

async function selectModel(page: Page, t: (key: string) => string, model: Model) {
	await page.getByTestId('model-selector').click();
	const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
	await search.fill(model.display_name);
	await page.getByText(model.display_name, {exact: true}).last().click();
	await expect(search).toBeHidden();
}

test.describe('easter eggs', () => {
	test.afterEach(async ({api}) => {
		await api.patch('/api/v1/users/@me/preferences', {easter_eggs: {enabled: true}});
	});

	test('the Chonk cats are met around the composer, collected and can be switched off', async ({page, api, t}) => {
		const {providerId, models} = await chonkProvider(api);
		try {
			await page.goto('/');
			for (const kind of ['le_chonk', 'flash'] as const) {
				await page.getByTestId('model-selector').click();
				await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(models[kind].display_name);
				const row = page.getByTestId('picker-model').filter({hasText: models[kind].model_id}).first();
				await row.hover();
				await expect(row.getByTestId(`easter-egg-${kind}`)).toBeVisible();
				await page.keyboard.press('Escape');
			}

			const composer = page.getByTestId('chat-composer');
			await selectModel(page, t, models.le_chonk);
			await expect(composer.getByTestId('easter-egg-le_chonk').first()).toBeVisible();

			await selectModel(page, t, models.nano);
			await expect(composer.getByTestId('easter-egg-nano')).toBeAttached();
			await expect.poll(async () => (await api.get('/api/v1/users/@me/preferences')).easter_eggs.found, {timeout: 10_000}).toContain('nano');

			await selectModel(page, t, models.le_chonk);
			const family = composer.getByTestId('easter-egg-family');
			await expect(family).toBeVisible();
			await family.click();
			await expect(composer.getByTestId('easter-egg-purr')).toHaveText(t('easter_eggs.purr'));

			await page.goto('/settings/appearance');
			const collection = page.getByTestId('easter-egg-collection');
			await expect(collection.locator('svg[data-found="true"]')).toHaveCount(3);
			await expect(collection.getByTestId('easter-egg-progress')).toHaveText(t('easter_eggs.family_complete'));

			await page.getByTestId('appearance-easter-eggs').click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByText(t('settings.appearance.saved')).first()).toBeVisible();
			expect((await api.get('/api/v1/users/@me/preferences')).easter_eggs).toMatchObject({enabled: false, found: expect.arrayContaining(['le_chonk', 'nano', 'flash'])});

			await page.goto('/');
			await selectModel(page, t, models.le_chonk);
			await expect(page.getByTestId('model-empty-state-name')).toBeVisible();
			await expect(page.getByTestId('chat-composer').locator('[data-testid^="easter-egg"]')).toHaveCount(0);
		} finally {
			await api.delete(`/api/v1/admin/providers/${providerId}`);
		}
	});

	test('Flash has the zoomies when its reply starts', async ({page, api, t}) => {
		test.skip(!LLM.isMock, 'prices the stand-in model itself');
		const {providerId, models} = await chonkProvider(api);
		try {
			await ensurePricing(api, models.flash.id);
			await page.goto('/');
			await selectModel(page, t, models.flash);
			const composer = page.locator('textarea').first();
			await composer.fill(`Zoom. Ref ${Date.now()}`);
			await composer.press('Enter');
			await expect(page.getByTestId('chat-composer').locator('.chonk-run')).toBeAttached();
			await expect(page.locator('[data-testid="message"][data-role="assistant"]').last().locator('.prose').first()).not.toBeEmpty();
			await expect(page.getByTestId('composer-stop')).toBeHidden();
		} finally {
			await api.delete(`/api/v1/admin/providers/${providerId}`);
		}
	});
});
