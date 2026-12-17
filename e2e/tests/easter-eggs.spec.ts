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
	return {providerId: provider.id, models: {le_chonk: find('mock-chonk'), nano: find('mock-chonk-nano'), flash: find('mock-chonk-flash')}};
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

	test('the Chonk cats are met, remembered and can be switched off', async ({page, api, t}) => {
		const {providerId, models} = await chonkProvider(api);
		try {
			await page.goto('/');
			await page.getByTestId('model-selector').click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(models.le_chonk.display_name);
			const row = page.getByTestId('picker-model').filter({hasText: models.le_chonk.model_id}).first();
			await row.hover();
			await expect(row.getByTestId('easter-egg-le_chonk')).toBeVisible();
			await page.keyboard.press('Escape');

			for (const kind of ['le_chonk', 'nano', 'flash'] as const) {
				await selectModel(page, t, models[kind]);
				await expect(page.getByTestId('easter-egg-scene')).toBeVisible();
			}
			await expect(page.getByTestId('easter-egg-progress')).toHaveText(t('easter_eggs.family_complete'));
			await expect(page.getByTestId('easter-egg-scene').locator('svg[data-asleep="true"]')).toHaveCount(3);

			const saved = await api.get('/api/v1/users/@me/preferences');
			expect([...saved.easter_eggs.found].sort()).toEqual(['flash', 'le_chonk', 'nano']);

			await page.goto('/settings/appearance');
			await page.getByTestId('appearance-easter-eggs').click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByText(t('settings.appearance.saved')).first()).toBeVisible();
			expect((await api.get('/api/v1/users/@me/preferences')).easter_eggs).toMatchObject({enabled: false, found: expect.arrayContaining(['le_chonk', 'nano', 'flash'])});

			await page.goto('/');
			await selectModel(page, t, models.le_chonk);
			await expect(page.getByTestId('model-empty-state-name')).toBeVisible();
			await expect(page.getByTestId('easter-egg-scene')).toHaveCount(0);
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
