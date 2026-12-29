import type {Page, Request} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {uniqueName} from './support/gateway';

function isChatLoad(request: Request, id: string): boolean {
	return request.method() === 'GET' && new URL(request.url()).pathname === `/api/v1/chats/${id}`;
}

function sidebarChat(page: Page, title: string) {
	return page.getByTestId('sidebar-chat').filter({hasText: title});
}

function activeChatId(page: Page) {
	return page.evaluate(() => window.__oxideApp.$pinia.state.value.chat?.activeChat?.id as string | undefined);
}

test.describe('chat navigation', () => {
	test('a slower previous chat cannot replace the latest selection', async ({page, api}) => {
		const slow = await api.post('/api/v1/chats', {title: uniqueName('NavigationSlow')});
		const latest = await api.post('/api/v1/chats', {title: uniqueName('NavigationLatest')});
		const pattern = `**/api/v1/chats/${slow.id}`;
		let release!: () => void;
		const released = new Promise<void>(resolve => (release = resolve));
		let markHeld!: () => void;
		const held = new Promise<void>(resolve => (markHeld = resolve));

		try {
			await page.goto('/');
			await expect(page.getByTestId('model-selector')).toBeVisible();
			await page.route(pattern, async route => {
				const response = await route.fetch();
				markHeld();
				await released;
				await route.fulfill({response});
			});

			const slowRequestPromise = page.waitForRequest(request => isChatLoad(request, slow.id));
			await sidebarChat(page, slow.title).click();
			const slowRequest = await slowRequestPromise;
			await held;

			const latestRequestPromise = page.waitForRequest(request => isChatLoad(request, latest.id));
			await sidebarChat(page, latest.title).click();
			const latestRequest = await latestRequestPromise;
			const latestResponse = await latestRequest.response();
			expect(latestResponse?.ok()).toBe(true);
			await latestResponse?.finished();
			await expect(page).toHaveURL(new RegExp(`/chats/${latest.id}$`));
			await expect.poll(() => activeChatId(page)).toBe(latest.id);
			await expect(page.getByTestId('chat-composer')).toBeVisible();

			release();
			const slowResponse = await slowRequest.response();
			await slowResponse?.finished();
			expect(slowResponse?.ok()).toBe(true);
			await expect.poll(() => activeChatId(page)).toBe(latest.id);
			await expect(page).toHaveURL(new RegExp(`/chats/${latest.id}$`));
		} finally {
			release();
			await page.unroute(pattern).catch(() => {});
			await api.delete(`/api/v1/chats/${slow.id}`).catch(() => {});
			await api.delete(`/api/v1/chats/${latest.id}`).catch(() => {});
		}
	});

	test('back during a pending chat load restores the new chat model', async ({page, api}) => {
		const slow = await api.post('/api/v1/chats', {title: uniqueName('Pending')});
		const pattern = `**/api/v1/chats/${slow.id}`;
		const held = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const selected = () => page.evaluate(() => window.__oxideApp.$pinia.state.value.model.selectedModel?.model_id);
		try {
			await page.goto('/');
			await expect(page.getByTestId('model-selector')).toBeVisible();
			const initial = await selected();
			expect(initial).toBeTruthy();
			await page.route(pattern, async route => {
				const response = await route.fetch();
				held.resolve();
				await release.promise;
				await route.fulfill({response});
			});
			await sidebarChat(page, slow.title).click();
			await held.promise;
			await page.goBack();
			await expect(page).toHaveURL('/');
			await expect.poll(selected).toBe(initial);
			const response = page.waitForResponse(pattern);
			release.resolve();
			await (await response).finished();
			expect(await activeChatId(page)).toBeUndefined();
			expect(await selected()).toBe(initial);
		} finally {
			release.resolve();
			await page.unroute(pattern).catch(() => {});
			await api.delete(`/api/v1/chats/${slow.id}`).catch(() => {});
		}
	});

	test('light theme persists through client-side navigation', async ({page, t}) => {
		await page.emulateMedia({colorScheme: 'light'});
		await page.goto('/');
		await expect(page.getByTestId('model-selector')).toBeVisible();
		await expect(page.locator('body')).toHaveAttribute('data-theme', 'light');

		await page.evaluate(() => window.__oxideApp.$router.push('/settings/profile'));
		await expect(page).toHaveURL(/\/settings\/profile$/);
		await expect(page.getByRole('heading', {name: t('settings.profile.title')})).toBeVisible();
		await expect(page.locator('body')).toHaveAttribute('data-theme', 'light');
		await expect(page.locator('body')).not.toHaveClass(/\bdark\b/);
	});

	test('a non-404 chat loading failure can be retried', async ({page, api, t, allowErrors}) => {
		const chat = await api.post('/api/v1/chats', {title: uniqueName('NavigationRetry')});
		allowErrors(/Failed to fetch chat/, new RegExp(`^500 https?://[^/]+/api/v1/chats/${chat.id}$`));
		const pattern = `**/api/v1/chats/${chat.id}`;
		let loads = 0;
		let failLoad = true;

		try {
			await page.route(pattern, async route => {
				loads++;
				if (failLoad) return route.fulfill({status: 500, json: {}});
				return route.continue();
			});

			const initialRequestPromise = page.waitForRequest(request => isChatLoad(request, chat.id));
			await page.goto(`/chats/${chat.id}`);
			const initialRequest = await initialRequestPromise;
			const initialResponse = await initialRequest.response();
			expect(initialResponse?.status()).toBe(500);
			await initialResponse?.finished();

			const error = page.getByTestId('chat-load-error');
			await expect(error).toBeVisible();
			await expect(error).toContainText(t('chat.errors.network_failed'));
			await expect(page.getByTestId('chat-load-retry')).toBeVisible();
			await expect(page).toHaveURL(new RegExp(`/chats/${chat.id}$`));

			expect(loads).toBe(1);
			failLoad = false;
			const retryRequestPromise = page.waitForRequest(request => isChatLoad(request, chat.id));
			await page.getByTestId('chat-load-retry').click();
			const retryRequest = await retryRequestPromise;
			const retryResponse = await retryRequest.response();
			expect(retryResponse?.ok()).toBe(true);
			await retryResponse?.finished();
			await expect(error).toHaveCount(0);
			await expect(page.getByTestId('chat-composer')).toBeVisible();
			await expect.poll(() => activeChatId(page)).toBe(chat.id);
		} finally {
			failLoad = false;
			await page.unroute(pattern).catch(() => {});
			await api.delete(`/api/v1/chats/${chat.id}`).catch(() => {});
		}
	});
});

for (const failed of [false, true]) {
	test(`a delayed new chat ${failed ? 'failure' : 'success'} respects a newer selection`, async ({page, api, seed, t, allowErrors}) => {
		const destination = await api.post('/api/v1/chats', {title: uniqueName('Destination')});
		const held = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let createdId: string | undefined;
		try {
			await page.emulateMedia({reducedMotion: 'reduce'});
			await page.goto('/');
			await page.getByTestId('model-selector').click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(seed.model.displayName);
			await page.getByTestId('picker-model').filter({hasText: seed.model.publicId}).first().click();
			if (!failed) {
				await page.getByTestId('temporary-chat-toggle').click();
				await page.getByTestId('composer-settings').click();
				const panel = page.getByTestId('sampling-panel');
				await panel.getByTestId('chat-system-prompt').fill('Only for the first conversation');
				await panel.getByTestId('sampling-save').click();
				await expect(panel).toBeHidden();
			}
			if (failed) allowErrors(/Failed to create chat/, /503 .*api\/v1\/chats$/);
			await page.route('**/api/v1/chats', async route => {
				if (route.request().method() !== 'POST') return route.continue();
				const response = failed ? null : await route.fetch();
				if (response) createdId = (await response.json()).id;
				held.resolve();
				await release.promise;
				return response ? route.fulfill({response}) : route.fulfill({status: 503, json: {}});
			});
			const composer = page.locator('textarea').first();
			await composer.fill('Draft for new conversation');
			await composer.press('Enter');
			await held.promise;
			await sidebarChat(page, destination.title).click();
			await expect.poll(() => activeChatId(page)).toBe(destination.id);
			await composer.fill('Destination draft');
			await page.evaluate(() => {
				const model = window.__oxideApp.$pinia.state.value.model;
				model.enabledTools = ['destination-only'];
				model.selectedModel = {...model.selectedModel, model_id: 'destination-model'};
			});
			const stream = failed ? null : page.waitForResponse(`**/api/v1/chats/${createdId}/stream`);
			release.resolve();
			if (stream) {
				const response = await stream;
				expect(response.ok()).toBe(true);
				await response.finished();
				const body = response.request().postDataJSON();
				expect(body.model_key).toBe(seed.model.publicId);
				expect(body.tools_enabled ?? []).not.toContain('destination-only');
			} else {
				await expect(page.getByText(t('chat.errors.create_failed')).first()).toBeVisible();
			}
			await expect(page).toHaveURL(new RegExp(`/chats/${destination.id}$`));
			await expect(composer).toHaveValue('Destination draft');
			await page.getByRole('button', {name: t('chat.list.new_chat')}).first().click();
			await expect(page).toHaveURL('/');
			if (failed) {
				await expect(composer).toHaveValue('Draft for new conversation');
			} else {
				const {chat} = await api.get(`/api/v1/chats/${createdId}`);
				expect(chat.is_temporary).toBe(true);
				expect(chat.sampling.system_prompt).toBe('Only for the first conversation');
				const draft = await page.evaluate(() => {
					const state = window.__oxideApp.$pinia.state.value.chat;
					return {sampling: state.newDraft.sampling, temporary: state.newDraft.temporary};
				});
				expect(draft).toEqual({sampling: {}, temporary: false});
			}
		} finally {
			release.resolve();
			await api.delete(`/api/v1/chats/${destination.id}`).catch(() => {});
			if (createdId) await api.delete(`/api/v1/chats/${createdId}`).catch(() => {});
		}
	});
}

test('a late temporary chat failure cannot add its text or file to a newer regular send', async ({page, api, t, allowErrors}) => {
	const destination = await api.post('/api/v1/chats', {title: uniqueName('Draft destination')});
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const composer = page.getByTestId('chat-composer').locator('textarea');
	let createdId: string | undefined;
	try {
		await page.emulateMedia({reducedMotion: 'reduce'});
		await page.goto('/');
		await page.getByTestId('temporary-chat-toggle').click();
		await page.getByTestId('composer-file-input').setInputFiles({name: 'private.txt', mimeType: 'text/plain', buffer: Buffer.from('Temporary only')});
		await expect(page.getByTestId('attached-file')).toHaveText('private.txt');
		allowErrors(/Failed to create chat/, /503 .*api\/v1\/chats$/);
		await page.route('**/api/v1/chats', async route => {
			if (route.request().method() !== 'POST') return route.continue();
			held.resolve();
			await release.promise;
			return route.fulfill({status: 503, json: {}});
		}, {times: 1});
		await composer.fill('Temporary only');
		await composer.press('Enter');
		await held.promise;
		await sidebarChat(page, destination.title).click();
		await expect.poll(() => activeChatId(page)).toBe(destination.id);
		await page.getByRole('button', {name: t('chat.list.new_chat')}).first().click();
		await expect(page).toHaveURL('/');
		await page.getByTestId('composer-settings').click();
		const panel = page.getByTestId('sampling-panel');
		await panel.getByTestId('chat-system-prompt').fill('Reply in one word');
		await panel.getByTestId('sampling-save').click();
		await expect(panel).toBeHidden();
		await composer.fill('Regular draft');
		release.resolve();
		await expect(page.getByText(t('chat.errors.create_failed')).first()).toBeVisible();
		await expect(composer).toHaveValue('Regular draft');
		await expect(page.getByTestId('attached-file')).toHaveCount(0);
		const stream = page.waitForResponse('**/api/v1/chats/*/stream');
		await composer.press('Enter');
		const response = await stream;
		createdId = new URL(response.url()).pathname.split('/').at(-2);
		await response.finished();
		const {chat, messages} = await api.get(`/api/v1/chats/${createdId}`);
		expect(chat.is_temporary).toBe(false);
		expect(chat.sampling.system_prompt).toBe('Reply in one word');
		expect(messages.find((message: {role: string}) => message.role === 'user').content).toBe('Regular draft');
	} finally {
		release.resolve();
		await api.delete(`/api/v1/chats/${destination.id}`).catch(() => {});
		if (createdId) await api.delete(`/api/v1/chats/${createdId}`).catch(() => {});
	}
});

test.describe('Solid page downloads', () => {
	test.skip(process.env.E2E_WEB !== 'solid', 'The Solid router loads these modules.');

	test('malformed public share parameters render the missing page for a signed-out visitor', async ({page}) => {
		await page.context().clearCookies();
		const html = await (await page.request.get('/')).text();
		await page.route('**/share/%FF', route => route.fulfill({body: html, contentType: 'text/html'}));
		await page.goto('/share/%FF');
		await expect(page.getByTestId('page-not-found')).toBeVisible();
	});

	test('back across a fragment change guards a keyed editor', async ({page}) => {
		await page.goto('/settings/guardrails/new');
		const name = page.getByTestId('guard-rule-name');
		await expect(name).toBeVisible();
		await page.evaluate(() => window.__oxideApp.$router.push('/settings/guardrails/new#example'));
		await name.fill('Unsaved rule');
		await expect(page.getByTestId('settings-save-bar-save')).toBeVisible();
		await page.goBack();
		await page.getByTestId('settings-leave-keep').click();
		await expect(page).toHaveURL(/guardrails\/new#example$/);
		await expect(name).toHaveValue('Unsaved rule');
	});

	test('the first page offers a reload after a missing module', async ({page}) => {
		await page.route('**/assets/appearance-*.js', route => route.fulfill({status: 404}), {times: 1});
		await page.goto('/settings/appearance');
		await page.getByTestId('page-reload').click();
		await expect(page.getByTestId('appearance-language')).toBeVisible();
	});

	test('a missing module for a previous navigation cannot reload the current page', async ({page, t}) => {
		await page.goto('/');
		await expect(page.getByTestId('model-selector')).toBeVisible();
		const held = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		await page.route('**/assets/appearance-*.js', async route => {
			held.resolve();
			await release.promise;
			await route.fulfill({status: 404});
		}, {times: 1});

		const pending = page.evaluate(() => window.__oxideApp.$router.push('/settings/appearance'));
		try {
			await held.promise;
			await page.evaluate(() => window.__oxideApp.$router.push('/settings/profile'));
			await expect(page.getByRole('heading', {name: t('settings.profile.title')})).toBeVisible();
		} finally {
			release.resolve();
		}
		await pending;
		await page.waitForLoadState('networkidle');
		await expect(page).toHaveURL(/\/settings\/profile$/);
	});
});
