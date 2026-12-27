import type {Page} from '@playwright/test';
import {test, expect, Api} from './support/fixtures';
import {ADMIN, AUTH_FILES, LLM, MEMBER, MOCK_LLM_KEY, MOCK_LLM_URL, MOCK_PRICING} from './support/constants';
import {uniqueName} from './support/gateway';

const PREFIX = 'Acme Labs: ';

async function dressUpModel(page: Page, modelId: string, extraCapabilities: string[] = []) {
	await page.route(/\/api\/v1\/models(\?|$)/, async route => {
		const response = await route.fetch();
		const body = await response.json();
		for (const model of body.items ?? []) {
			if (model.id !== modelId) continue;
			model.display_name = `${PREFIX}${model.display_name}`;
			model.context_length = 3500;
			model.capabilities = [...new Set([...model.capabilities, 'TOOLS', 'REASONING', 'REASONING_EFFORT_LOW', 'REASONING_EFFORT_HIGH', ...extraCapabilities])];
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
	test('keeps reasoning in the composer and provider routing in the settings panel', async ({page, t, seed}) => {
		await dressUpModel(page, seed.model.id);
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);

		const header = page.getByTestId('chat-header');
		const selector = page.getByTestId('chat-composer').getByTestId('model-selector');
		await expect(selector).toHaveAttribute('title', `${PREFIX}${seed.model.displayName}`);
		await expect(selector.getByTestId('model-selector-label')).toHaveText(seed.model.displayName);

		const reasoning = page.getByTestId('chat-composer').getByTestId('reasoning-selector');
		await expect(reasoning).toHaveText(t('chat.reasoning_selector.low'));
		await reasoning.click();
		await page.getByTestId('reasoning-panel').getByRole('slider').press('ArrowRight');
		await expect(reasoning).toHaveText(t('chat.reasoning_selector.high'));
		await page.keyboard.press('Escape');

		const settings = header.getByTestId('composer-settings');
		await settings.click();
		const panel = page.getByTestId('composer-settings-panel');
		await expect(panel.getByTestId('reasoning-selector')).toHaveCount(0);
		await expect(panel.getByTestId('chat-system-prompt')).toBeVisible();
		await expect(panel.getByTestId('sampling-param-temperature')).toBeVisible();
		const provider = panel.getByRole('group', {name: t('chat.provider_selector.title')});
		await expect(provider).toContainText(t('chat.provider_selector.automatic'));
		await provider.getByRole('button').click();
		const picker = page.getByTestId('provider-picker');
		const search = picker.getByPlaceholder(t('chat.provider_selector.search_placeholder'));
		await search.fill('no-such-provider');
		await expect(picker.getByText(t('chat.provider_selector.no_providers'))).toBeVisible();
		await search.clear();
		await page.setViewportSize({width: 320, height: 690});
		await expect(picker).toBeInViewport({ratio: 1});
		await expect(picker.getByRole('button', {name: /Acme Cloud/})).toBeInViewport({ratio: 1});
		await page.getByRole('button', {name: /Acme Cloud/}).click();
		await expect(provider).toContainText('Acme Cloud');
		await page.keyboard.press('Escape');
		await expect(panel).toBeHidden();
		await expect(settings).toHaveAttribute('aria-label', /Acme Cloud/);
		await expect(reasoning).toHaveText(t('chat.reasoning_selector.high'));
	});

	test('a reasoning token budget can be adjusted independently of effort', async ({page, t, seed}) => {
		await dressUpModel(page, seed.model.id, ['REASONING_BUDGET_TOKENS_1024_32768']);
		await page.setViewportSize({width: 320, height: 690});
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);
		const trigger = page.getByTestId('reasoning-selector');
		await trigger.click();
		const panel = page.getByTestId('reasoning-panel');
		await expect(panel).toBeInViewport({ratio: 1});
		const name = t('chat.reasoning_selector.token_limit');
		await panel.getByRole('slider', {name}).press('End');
		const input = panel.getByRole('spinbutton', {name});
		await expect(input).toHaveValue('32768');
		await input.fill('800');
		await input.blur();
		await expect(input).toHaveValue('1024');
		const reset = panel.getByRole('button', {name: t('chat.sampling.reset')});
		await reset.click();
		await expect(reset).toBeDisabled();
		await expect(input).toHaveValue('');
		await expect(trigger).toHaveText(t('chat.reasoning_selector.low'));
	});

	test('keeps temporary chat in the header and controls within the phone screen', async ({page, t, seed}) => {
		await dressUpModel(page, seed.model.id);
		await page.setViewportSize({width: 375, height: 812});
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);

		const header = page.getByTestId('chat-header');
		const composer = page.getByTestId('chat-composer');
		for (const id of ['temporary-chat-toggle', 'composer-settings']) {
			await expect(header.getByTestId(id)).toBeInViewport({ratio: 1});
		}
		for (const id of ['model-selector-label', 'context-indicator', 'composer-attach-file', 'tool-selector', 'reasoning-selector', 'composer-send']) {
			await expect(composer.getByTestId(id)).toBeInViewport({ratio: 1});
		}
		const temporary = header.getByTestId('temporary-chat-toggle');
		const position = await temporary.boundingBox();
		await temporary.click();
		await expect(temporary).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByTestId('temporary-chat-hint')).toBeVisible();
		expect(await temporary.boundingBox()).toEqual(position);
		for (const area of [header, composer]) expect(await area.evaluate(element => element.scrollWidth - element.clientWidth)).toBe(0);

		await header.getByTestId('composer-settings').click();
		const panel = page.getByTestId('composer-settings-panel');
		await expect(panel).toBeInViewport({ratio: 1});
		await expect(panel.getByTestId('sampling-save')).toBeInViewport({ratio: 1});
		await panel.getByTestId('sampling-add-custom').click();
		await expect(panel.getByTestId('sampling-custom-key')).toBeInViewport({ratio: 1});
	});

	test('shows context usage with the model and opens exact counts on a phone', async ({page, t, seed}) => {
		test.skip(!LLM.isMock, 'uses the local model token counts');
		await dressUpModel(page, seed.model.id);
		await page.setViewportSize({width: 320, height: 690});
		await page.goto('/');
		await pickSeedModel(page, t, seed.model.displayName);
		const composer = page.getByTestId('chat-composer');
		const indicator = composer.getByTestId('context-indicator');
		await expect(indicator).toHaveText('0%');
		await composer.locator('textarea').fill('Hello');
		await composer.getByTestId('composer-send').click();
		await expect(indicator).toHaveText('86%');
		await indicator.click();
		const details = page.getByTestId('context-details');
		await expect(details).toBeInViewport({ratio: 1});
		await expect(details).toContainText(`3,000 / 3,500 ${t('chat.context_indicator.tokens')}`);
		await expect(details).toContainText(t('chat.context_indicator.approaching_limit'));
		await page.keyboard.press('Escape');
		await expect(details).toBeHidden();
		await page.reload();
		await expect(indicator).toHaveText('86%');
		await page.goto('/');
		await expect(indicator).toHaveText('0%');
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
