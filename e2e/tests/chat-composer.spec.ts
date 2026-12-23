import type {Page} from '@playwright/test';
import {test, expect, Api} from './support/fixtures';
import {ADMIN, AUTH_FILES, LLM, MEMBER, MOCK_LLM_KEY, MOCK_LLM_URL, MOCK_PRICING} from './support/constants';
import {uniqueName} from './support/gateway';

const PREFIX = 'Acme Labs: ';

async function dressUpModel(page: Page, modelId: string) {
	await page.route(/\/api\/v1\/models(\?|$)/, async route => {
		const response = await route.fetch();
		const body = await response.json();
		for (const model of body.items ?? []) {
			if (model.id !== modelId) continue;
			model.display_name = `${PREFIX}${model.display_name}`;
			model.capabilities = [...new Set([...model.capabilities, 'REASONING', 'REASONING_EFFORT_LOW', 'REASONING_EFFORT_HIGH'])];
			model.provider = {...model.provider, kind: 'OPENROUTER'};
		}
		await route.fulfill({response, json: body});
	});
	await page.route(/\/api\/v1\/base(\?|$)/, async route => {
		const response = await route.fetch();
		const body = await response.json();
		body.chat_provider_selector = {enabled: true, provider_kinds: ['OPENROUTER']};
		await route.fulfill({response, json: body});
	});
	await page.route(/\/api\/v1\/models\/[^/]+\/provider-options$/, route =>
		route.fulfill({
			json: {
				gateway_model_id: null,
				availability_state: null,
				options: [
					{
						id: 'acme-cloud',
						provider_slug: 'acme-cloud',
						provider_name: 'Acme Cloud',
						endpoint_name: null,
						status: 0,
						quantization: null,
						context_length: 128000,
						max_completion_tokens: null,
						latency: 300,
						throughput: 80,
						uptime: 99.9,
						price_input: 1,
						price_output: 2,
					},
				],
			},
		}),
	);
}

async function pickSeedModel(page: Page, t: (key: string) => string, displayName: string) {
	await page.getByTestId('model-selector').click();
	const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
	await search.fill(displayName);
	await page.getByTestId('picker-model').filter({hasText: displayName}).first().click();
	await expect(search).toBeHidden();
}

test.describe('chat composer bar', () => {
	test('shows the model without its provider prefix and keeps changed settings visible', async ({page, t, seed}) => {
		await dressUpModel(page, seed.model.id);
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);

		const selector = page.getByTestId('model-selector');
		await expect(selector).toHaveAttribute('title', `${PREFIX}${seed.model.displayName}`);
		await expect(selector.getByTestId('model-selector-label')).toHaveText(seed.model.displayName);

		const settings = page.getByTestId('composer-settings');
		await expect(settings.getByTestId('composer-chip-reasoning')).toHaveText(t('chat.reasoning_selector.low'));
		await expect(settings.getByTestId('composer-chip-provider')).toHaveCount(0);

		await settings.click();
		const panel = page.getByTestId('composer-settings-panel');
		await expect(panel.getByRole('group', {name: t('chat.composer.reasoning')})).toBeVisible();
		await expect(panel.getByRole('group', {name: t('chat.sampling.title')})).toBeVisible();
		const provider = panel.getByRole('group', {name: t('chat.provider_selector.title')});
		await expect(provider).toContainText(t('chat.provider_selector.automatic'));

		await panel.getByTestId('reasoning-selector').click();
		await page.getByRole('option', {name: t('chat.reasoning_selector.high')}).click();
		await expect(settings.getByTestId('composer-chip-reasoning')).toHaveText(t('chat.reasoning_selector.high'));

		await provider.getByRole('button').click();
		await page.getByRole('button', {name: /Acme Cloud/}).click();
		await expect(settings.getByTestId('composer-chip-provider')).toHaveText('Acme Cloud');
		await expect(settings).toHaveAttribute('aria-label', new RegExp(`${t('chat.reasoning_selector.high')}.*Acme Cloud`));
	});

	test('every control stays reachable at 375px without overflowing the bar', async ({page, t, seed}) => {
		await dressUpModel(page, seed.model.id);
		await page.setViewportSize({width: 375, height: 812});
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);

		const composer = page.getByTestId('chat-composer');
		for (const id of ['model-selector', 'composer-settings', 'context-indicator', 'composer-send']) {
			await expect(composer.getByTestId(id)).toBeInViewport({ratio: 1});
		}
		await expect(composer.getByTestId('composer-settings-count')).toHaveText('1');
		const overflow = await composer.evaluate(element => element.scrollWidth - element.clientWidth);
		expect(overflow).toBeLessThanOrEqual(0);

		await composer.getByTestId('composer-settings').click();
		const panel = page.getByTestId('composer-settings-panel');
		await expect(panel).toBeInViewport({ratio: 1});
		await panel.getByTestId('sampling-selector').click();
		await expect(page.getByTestId('sampling-panel')).toBeInViewport({ratio: 1});
	});

	test('persists drafts across reloads and chat switches and clears them on send', async ({page, t, seed}) => {
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);

		const textarea = page.getByTestId('chat-composer').locator('textarea');
		await textarea.fill('Unsent new-chat draft');
		await page.reload();
		await expect(page.getByTestId('chat-composer').locator('textarea')).toHaveValue('Unsent new-chat draft');

		await page.getByTestId('composer-send').click();
		await expect(page).toHaveURL(/\/chats\/[^/]+$/);
		await expect(page.getByTestId('chat-composer').locator('textarea')).toHaveValue('');

		await page.getByTestId('chat-composer').locator('textarea').fill('Per-chat unsent reply');
		await page.reload();
		await expect(page.getByTestId('chat-composer').locator('textarea')).toHaveValue('Per-chat unsent reply');

		await page.keyboard.press('Escape');
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.keyboard.press('Control+Shift+O');
		await expect(page).toHaveURL(/\/$/);
		await expect(page.getByTestId('chat-composer').locator('textarea')).toHaveValue('');
	});

	test('returns the text and keeps its draft when the chat cannot be created', async ({page, t, seed, allowErrors}) => {
		allowErrors(/Failed to create chat/, /500 .*\/api\/v1\/chats/);
		await page.route(/\/api\/v1\/chats$/, route => (route.request().method() === 'POST' ? route.fulfill({status: 500, contentType: 'application/json', body: '{}'}) : route.fallback()));
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);

		const textarea = page.getByTestId('chat-composer').locator('textarea');
		await textarea.fill('Do not lose me');
		await page.getByTestId('composer-send').click();
		await expect(page.getByText(t('chat.errors.create_failed'))).toBeVisible();
		await expect(textarea).toHaveValue('Do not lose me');
		await page.reload();
		await expect(textarea).toHaveValue('Do not lose me');
		await textarea.fill('');
	});

	test('deleting a workspace drops the drafts of its chats, also of those the sidebar has not loaded', async ({page, api, t}) => {
		const workspace = await api.post('/api/v1/workspaces', {name: uniqueName('Drafts')});
		const inside = await api.post('/api/v1/chats', {workspace_id: workspace.id});
		const outside = await api.post('/api/v1/chats', {});
		try {
			await page.route(/\/api\/v1\/chats(\?|$)/, route => (route.request().method() === 'GET' ? route.fulfill({json: {has_more: false, items: []}}) : route.fallback()));
			await page.goto('/');
			await expect(page.getByTestId('chat-composer')).toBeVisible();
			const userId = (await api.get('/api/v1/users/@me')).id;
			const drafts = () => page.evaluate(([user, ...ids]) => ids.map(id => localStorage.getItem(`oxide-chat-draft:${user}:${id}`)), [userId, inside.id, outside.id]);
			await page.evaluate(([user, ...ids]) => ids.forEach(id => localStorage.setItem(`oxide-chat-draft:${user}:${id}`, 'draft')), [userId, inside.id, outside.id]);

			await page.getByTestId('user-menu-trigger').click();
			await page.getByRole('menuitem', {name: t('sidebar.workspace')}).first().press('ArrowRight');
			await page.getByRole('menuitem', {name: t('sidebar.manage_workspaces')}).click();
			await page.getByRole('button', {name: `${t('workspace.delete')}: ${workspace.name}`}).click();
			await page.getByRole('radio', {name: t('workspace.delete_action_delete')}).click();
			await page.getByRole('dialog').last().getByRole('button', {name: t('workspace.confirm'), exact: true}).click();
			await expect.poll(drafts).toEqual([null, 'draft']);
		} finally {
			await api.delete(`/api/v1/chats/${outside.id}`);
			await api.delete(`/api/v1/workspaces/${workspace.id}?action=delete`).catch(() => {});
		}
	});

	test('toggles keyboard shortcuts help dialog and suppresses single-key shortcuts while typing', async ({page, t, seed}) => {
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);

		const textarea = page.getByTestId('chat-composer').locator('textarea');
		await textarea.click();
		await textarea.type('hello?');
		await expect(page.getByTestId('shortcuts-help-dialog')).toBeHidden();
		await expect(textarea).toHaveValue('hello?');

		await textarea.blur();
		await page.keyboard.press('?');
		await expect(page.getByTestId('shortcuts-help-dialog')).toBeVisible();
		await expect(page.getByTestId('shortcuts-help-dialog')).toContainText(t('chat.shortcuts.key_esc'));
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('shortcuts-help-dialog')).toBeHidden();

		await page.keyboard.press('Control+/');
		await expect(page.getByTestId('shortcuts-help-dialog')).toBeVisible();
		await page.keyboard.press('Control+/');
		await expect(page.getByTestId('shortcuts-help-dialog')).toBeHidden();

		await page.keyboard.press('/');
		await expect(textarea).toBeFocused();
	});

	test('german keyboard layout: shortcuts follow the key, not the physical code', async ({page, t, seed}) => {
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);

		const textarea = page.getByTestId('chat-composer').locator('textarea');
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		const dispatch = (init: KeyboardEventInit) =>
			page.evaluate(init => document.body.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, cancelable: true, ...init})), init);

		await dispatch({key: '/', code: 'Digit7', shiftKey: true});
		await expect(textarea).toBeFocused();

		await dispatch({key: '-', code: 'Slash', ctrlKey: true});
		await expect(page.getByTestId('shortcuts-help-dialog')).toHaveCount(0);

		await dispatch({key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true});
		await expect(page.getByTestId('shortcuts-help-dialog')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('shortcuts-help-dialog')).toHaveCount(0);
	});

	test('a new-chat draft belongs to its user across sign-ins in the same browser', async ({page, t}) => {
		const draft = uniqueName('Draft of user one');
		const textarea = () => page.getByTestId('chat-composer').locator('textarea');
		const login = async (user: {email: string; password: string}) => {
			await page.getByLabel(t('auth.login.email')).fill(user.email);
			await page.getByLabel(t('auth.login.password')).fill(user.password);
			await page.getByRole('button', {name: t('auth.login.submit')}).click();
			await expect(page).not.toHaveURL(/\/auth\//);
		};

		await page.goto('/');
		await textarea().fill(draft);
		await expect(textarea()).toHaveValue(draft);

		await page.context().clearCookies();
		await page.goto('/');
		await expect(page).toHaveURL(/\/auth\/login/);
		await login(MEMBER);
		await expect(textarea()).toHaveValue('');

		await page.context().clearCookies();
		await page.goto('/');
		await expect(page).toHaveURL(/\/auth\/login/);
		await login(ADMIN);
		await expect(textarea()).toHaveValue(draft);
	});
});

test.describe('escape while a reply streams', () => {
	test.skip(!LLM.isMock, 'the slow stream comes from the local stand-in');

	let providerId: string | null = null;
	let slowName = '';

	test.beforeAll(async ({browser, baseURL}) => {
		if (!LLM.isMock) return;
		const context = await browser.newContext({baseURL, storageState: AUTH_FILES.admin});
		const api = new Api(context.request);
		const provider = await api.post('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: uniqueName('Escape'), base_url: MOCK_LLM_URL, api_key: MOCK_LLM_KEY});
		providerId = provider.id;
		const sync = await api.post(`/api/v1/admin/providers/${providerId}/sync`);
		expect(sync.success, JSON.stringify(sync)).toBe(true);
		const models: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${providerId}/models`);
		const slow = models.find(model => model.model_id.endsWith('mock-slow'))!;
		slowName = uniqueName('Escape slow');
		await api.put(`/api/v1/admin/models/${slow.id}/pricing`, {pricing: {input: MOCK_PRICING.input, output: MOCK_PRICING.output, tiers: []}});
		await api.patch(`/api/v1/admin/models/${slow.id}`, {display_name: slowName});
		await context.close();
	});

	test.afterAll(async ({browser, baseURL}) => {
		if (!providerId) return;
		const context = await browser.newContext({baseURL, storageState: AUTH_FILES.admin});
		const api = new Api(context.request);
		await api.delete(`/api/v1/admin/providers/${providerId}`);
		await context.close();
	});

	test('escape closes an open menu without stopping the reply, and stops it from the composer', async ({page, api, t}) => {
		let chatId: string | null = null;
		try {
			await page.goto('/');
			await pickSeedModel(page, t, slowName);

			const composer = page.getByTestId('chat-composer').locator('textarea');
			await composer.fill('Stream slowly');
			await composer.press('Enter');
			await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/);
			chatId = page.url().split('/').pop()!;
			await expect(page.getByTestId('composer-stop')).toBeVisible();

			await page.getByTestId('user-menu-trigger').click();
			await expect(page.getByRole('menu')).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(page.getByRole('menu')).toHaveCount(0);
			await expect(page.getByTestId('composer-stop')).toBeVisible();

			const reply = page.locator('[data-testid="message"][data-role="assistant"]').last();
			const before = await reply.innerText();
			await expect.poll(async () => reply.innerText()).not.toBe(before);
			await expect(page.getByTestId('composer-stop')).toBeVisible();

			await page.evaluate(() => {
				document.getElementById('chat-composer-textarea')!.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
			});
			await expect(page.getByTestId('composer-stop')).toHaveCount(0);
			await expect(page.getByTestId('composer-send')).toBeVisible();
			await expect(composer).toBeEnabled();
		} finally {
			if (chatId) await api.delete(`/api/v1/chats/${chatId}`).catch(() => {});
		}
	});
});
