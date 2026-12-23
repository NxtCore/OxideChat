import type {Page} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {AUTH_FILES} from './support/constants';
import {uniqueName} from './support/gateway';

const MODELS = /\/api\/v1\/models(\?|$)/;
const EMPTY_MODELS = {has_more: false, items: []};

async function pickSeedModel(page: Page, t: (key: string) => string, displayName: string) {
	await page.getByTestId('model-selector').click();
	const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
	await search.fill(displayName);
	await page.getByTestId('picker-model').filter({hasText: displayName}).first().click();
	await expect(search).toBeHidden();
}

const userMessages = (page: Page) => page.locator('[data-testid="message"][data-role="user"]');
const assistantMessages = (page: Page) => page.locator('[data-testid="message"][data-role="assistant"]');

test.describe('chat onboarding', () => {
	test('default starters follow the admin config: custom list, disabled, built-in localized ones', async ({page, api, t, seed}) => {
		const original = (await api.get('/api/v1/base')).default_starters;
		const starters = [`${uniqueName('Starter alpha')}`, `${uniqueName('Starter beta')}`];
		const created: string[] = [];
		try {
			await page.goto('/settings/admin-config?tab=chat');
			await page.getByTestId('config-default-starter-0').fill(starters[0]);
			await page.getByTestId('config-default-starter-1').fill(starters[1]);
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();
			expect((await api.get('/api/v1/base')).default_starters).toEqual(starters);

			await page.goto('/');
			await pickSeedModel(page, t, seed.model.displayName);
			const buttons = page.getByTestId('chat-starter');
			await expect(buttons).toHaveText(starters);
			await buttons.first().click();
			await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/);
			created.push(page.url().split('/').pop()!);
			await expect(userMessages(page)).toContainText(starters[0]);
			await expect(assistantMessages(page)).toHaveCount(1, {timeout: 60_000});
			await expect(page.getByTestId('composer-stop')).toHaveCount(0, {timeout: 60_000});

			await page.goto('/settings/admin-config?tab=chat');
			await page.getByTestId('config-default-starters-disable').click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();
			expect((await api.get('/api/v1/base')).default_starters).toEqual([]);

			await page.goto('/');
			await pickSeedModel(page, t, seed.model.displayName);
			await expect(page.getByTestId('chat-starter')).toHaveCount(0);

			await page.goto('/settings/admin-config?tab=chat');
			await page.getByTestId('config-default-starters-restore').click();
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();
			expect((await api.get('/api/v1/base')).default_starters).toBeNull();

			await page.goto('/');
			await pickSeedModel(page, t, seed.model.displayName);
			const builtin = [1, 2, 3, 4].map(n => t(`chat.empty_state.default_starter_${n}`));
			await expect(page.getByTestId('chat-starter')).toHaveText(builtin);
		} finally {
			await api.patch('/api/v1/admin/config', {default_starters: original});
			for (const id of created) await api.delete(`/api/v1/chats/${id}`).catch(() => {});
		}
	});

	test.describe('with no models at all', () => {
		test.beforeEach(async ({page}) => {
			await page.route(MODELS, route => route.fulfill({json: EMPTY_MODELS}));
		});

		test('an admin sees the zero-model card with the setup link, the notice and the picker guidance', async ({page, t}) => {
			await page.goto('/');

			const card = page.getByTestId('zero-model-card');
			await expect(card).toBeVisible();
			await expect(card).toContainText(t('chat.empty_state.no_models_title'));
			await expect(card).toContainText(t('chat.empty_state.no_models_admin_desc'));
			await expect(card.getByTestId('setup-provider-cta')).toHaveAttribute('href', '/settings/providers/new');
			await expect(page.locator('#chat-composer-textarea')).toHaveAttribute('placeholder', t('chat.composer.no_model_placeholder_admin'));

			const notice = page.getByTestId('no-model-notice');
			await expect(notice).toContainText(t('chat.composer.no_model_notice_admin'));
			await expect(notice.getByRole('link', {name: t('chat.empty_state.add_provider_cta')})).toHaveAttribute('href', '/settings/providers/new');

			await page.getByTestId('model-selector').click();
			const guidance = page.getByTestId('model-picker-empty-guidance');
			await expect(guidance).toContainText(t('chat.model_selector.no_models_admin_hint'));
			await expect(guidance.getByRole('link', {name: t('chat.empty_state.add_provider_cta')})).toHaveAttribute('href', '/settings/providers/new');
		});
	});

	test.describe('with no models at all as a member', () => {
		test.use({storageState: AUTH_FILES.member});

		test.beforeEach(async ({page}) => {
			await page.route(MODELS, route => route.fulfill({json: EMPTY_MODELS}));
		});

		test('a member sees the zero-model card and the guidance without the setup link', async ({page, t}) => {
			await page.goto('/');

			const card = page.getByTestId('zero-model-card');
			await expect(card).toBeVisible();
			await expect(card).toContainText(t('chat.empty_state.no_models_user_desc'));
			await expect(card.getByTestId('setup-provider-cta')).toHaveCount(0);
			await expect(page.locator('#chat-composer-textarea')).toHaveAttribute('placeholder', t('chat.composer.no_model_placeholder_user'));

			const notice = page.getByTestId('no-model-notice');
			await expect(notice).toContainText(t('chat.composer.no_model_notice_user'));
			await expect(notice.getByRole('link')).toHaveCount(0);

			await page.getByTestId('model-selector').click();
			const guidance = page.getByTestId('model-picker-empty-guidance');
			await expect(guidance).toContainText(t('chat.model_selector.no_models_user_hint'));
			await expect(guidance.getByRole('link')).toHaveCount(0);
		});
	});

	test('the chat picker guides an admin without models even when a preset is listed', async ({page, api, t, seed}) => {
		const name = uniqueName('Only preset');
		const preset = await api.post('/api/v1/presets', {slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, base_model_id: seed.model.id});
		try {
			await page.route(MODELS, route => route.fulfill({json: EMPTY_MODELS}));
			await page.goto('/');
			await page.getByTestId('model-selector').click();
			await expect(page.locator(`[data-testid="picker-preset"][data-preset-id="${preset.id}"], [data-testid="picker-preset"][data-preset-key="${preset.key}"]`)).toBeVisible();
			await expect(page.getByTestId('model-picker-empty-guidance')).toContainText(t('chat.model_selector.no_models_admin_hint'));
		} finally {
			await api.delete(`/api/v1/presets/${preset.id}`);
		}
	});

	test('a settings picker without a match makes no zero-model claim before chat models were loaded', async ({page, t}) => {
		await page.route(/\/api\/v1\/admin\/models(\?|$)/, route => route.fulfill({json: EMPTY_MODELS}));
		await page.goto('/settings/admin-config?tab=chat');
		await page.getByRole('button', {name: t('settings.admin_config.subagents_model_chat')}).click();
		await expect(page.getByText(t('chat.model_selector.no_models'), {exact: true})).toBeVisible();
		await expect(page.getByTestId('model-picker-empty-guidance')).toHaveCount(0);
	});

	test('erasing a typed starter returns to the state before it', async ({page, api, t}) => {
		const original = (await api.get('/api/v1/base')).default_starters;
		const status = page.getByTestId('config-default-starters-status');
		const first = page.getByTestId('config-default-starter-0');
		try {
			for (const [stored, key] of [
				[null, 'settings.admin_config.default_starters_using_defaults'],
				[[], 'settings.admin_config.default_starters_disabled_state'],
			] as const) {
				await api.patch('/api/v1/admin/config', {default_starters: stored});
				await page.goto('/settings/admin-config?tab=chat');
				await expect(status).toHaveText(t(key));
				await first.fill('Draft starter');
				await expect(status).toHaveCount(0);
				await expect(page.getByTestId('settings-save-bar')).toBeVisible();
				await first.fill('');
				await expect(status).toHaveText(t(key));
				await expect(page.getByTestId('settings-save-bar')).toBeHidden();
			}
		} finally {
			await api.patch('/api/v1/admin/config', {default_starters: original});
		}
	});

	test('a failed model load shows the error with retry and no zero-model claims', async ({page, t, allowErrors}) => {
		allowErrors(/Failed to fetch models/, /500 .*\/api\/v1\/models/);
		await page.route(MODELS, route => route.fulfill({status: 500, contentType: 'application/json', body: '{}'}));
		await page.goto('/');

		const error = page.getByTestId('models-load-error');
		await expect(error).toBeVisible();
		await expect(error).toContainText(t('settings.models.load_error'));
		await expect(page.getByTestId('zero-model-card')).toHaveCount(0);

		const notice = page.getByTestId('no-model-notice');
		await expect(notice).toContainText(t('settings.models.load_error'));
		await expect(notice.getByRole('link')).toHaveCount(0);

		await page.unroute(MODELS);
		await page.getByTestId('models-load-retry').click();
		await expect(error).toHaveCount(0);
		await expect(page.getByTestId('model-empty-state')).toBeVisible();
		await expect(page.getByTestId('no-model-notice')).toHaveCount(0);
		await expect(page.getByTestId('model-selector-label')).not.toHaveText(t('chat.model_selector.select_model'));
	});
});
