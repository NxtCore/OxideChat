import type {Page, Route} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {LLM} from './support/constants';
import {uniqueName} from './support/gateway';
import {createSyncedProvider} from './support/providers';

const STREAM = /\/api\/v1\/chats\/[^/]+\/stream$/;
const HTML_502 = {status: 502, contentType: 'text/html', body: '<html><head><title>502 Bad Gateway</title></head></html>'};

async function pickModel(page: Page, t: (key: string) => string, displayName: string) {
	await page.getByTestId('model-selector').click();
	const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
	await search.fill(displayName);
	await page.getByText(displayName, {exact: true}).last().click();
	await expect(search).toBeHidden();
}

async function send(page: Page, text: string) {
	const composer = page.locator('textarea').first();
	await composer.fill(text);
	await composer.press('Enter');
}

const messages = (page: Page, role: 'user' | 'assistant') => page.locator(`[data-testid="message"][data-role="${role}"]`);
const errorCard = (page: Page) => page.getByTestId('message-stream-error');

async function expectAnswered(page: Page, count = 1) {
	await expect(messages(page, 'assistant')).toHaveCount(count, {timeout: 30_000});
	await expect(page.getByTestId('composer-stop')).toHaveCount(0, {timeout: 30_000});
	await expect(errorCard(page)).toHaveCount(0);
}

test.describe('failed chat turns', () => {
	test.skip(!LLM.isMock, 'the failures are produced by the local stand-in');

	test.beforeEach(async ({page, t, seed, allowErrors}) => {
		allowErrors(/stream|50\d|40\d|network/i);
		await page.goto('/');
		await pickModel(page, t, seed.model.displayName);
	});

	test('an answer cut off by a later step keeps its text and its error', async ({page, t}) => {
		await send(page, 'FAIL_SECOND_STEP');
		await expect(errorCard(page)).toContainText(t('chat.stream_error.title'));
		await expect(messages(page, 'assistant')).toContainText('Partial answer before the failure.');
		await expect(page.getByTestId('stream-error-retry')).toBeEnabled();

		const url = page.url();
		await page.getByRole('button', {name: t('chat.list.new_chat')}).first().click();
		await expect(page).toHaveURL(/\/$/);
		await page.getByTestId('sidebar-chat').first().click();
		await expect(page).toHaveURL(url);
		await expect(errorCard(page)).toBeVisible();
		await page.getByTestId('stream-error-dismiss').click();
		await expect(errorCard(page)).toHaveCount(0);
		await expect(messages(page, 'assistant')).toContainText('Partial answer before the failure.');
	});

	test('a turn that fails in the background is marked and can be retried', async ({page, t}) => {
		let held!: (route: Route) => void;
		const request = new Promise<Route>(resolve => (held = resolve));
		await page.route(STREAM, route => held(route));
		await send(page, 'Background prompt');
		await expect(page).toHaveURL(/\/chats\//);
		const route = await request;
		await page.getByRole('button', {name: t('chat.list.new_chat')}).first().click();
		await expect(page).toHaveURL(/\/$/);
		await expect(page.getByTestId('chat-streaming-indicator')).toHaveCount(1);
		await route.fulfill(HTML_502);

		const dot = page.getByTestId('chat-unread-indicator');
		await expect(dot).toHaveAttribute('aria-label', t('chat.list.failed_reply'));
		await expect(page.locator('textarea').first()).toHaveValue('');
		await page.unroute(STREAM);
		await dot.click();
		await expect(messages(page, 'user')).toContainText('Background prompt');
		await expect(page.getByTestId('stream-error-message')).toHaveText(t('chat.errors.request_failed'));
		await expect(dot).toHaveCount(0);

		await page.getByTestId('stream-error-retry').click();
		await expectAnswered(page);
		await page.reload();
		await expectAnswered(page);
		await expect(messages(page, 'user')).toHaveCount(1);
	});

	test('a refused message returns to the composer with the server message', async ({page}) => {
		await page.route(STREAM, route => route.fulfill({status: 401, json: {errors: [{code: 'unauthorized', message: 'Please sign in again', status: 401}]}}));
		await send(page, 'Keep this prompt');
		await expect(page.getByText('Please sign in again')).toBeVisible();
		await expect(page).toHaveURL(/\/$/);
		await expect(page.locator('textarea').first()).toHaveValue('Keep this prompt');
	});

	test('a failed regeneration can be dismissed or retried without losing the answer', async ({page, t}) => {
		await send(page, 'Regenerate me');
		await expectAnswered(page);
		const regenerate = async () => {
			await messages(page, 'assistant').hover();
			await messages(page, 'assistant').getByRole('button', {name: t('chat.message_actions.regenerate')}).click();
		};

		await page.route(STREAM, route => route.fulfill(HTML_502));
		await regenerate();
		await expect(errorCard(page)).toBeVisible();
		await page.getByTestId('stream-error-dismiss').click();
		await expectAnswered(page);
		await expect(messages(page, 'assistant')).toContainText('Mock reply: Regenerate me');

		await regenerate();
		await expect(errorCard(page)).toBeVisible();
		await page.unroute(STREAM);
		await page.getByTestId('stream-error-retry').click();
		await expectAnswered(page);
		await page.reload();
		await expectAnswered(page);
		await expect(messages(page, 'assistant')).toContainText('2/2');
	});

	test('a connection lost after the answer was saved leaves it as it is', async ({page}) => {
		await page.evaluate(() => {
			const original = window.fetch;
			window.fetch = async (input, init) => {
				const response = await original(input, init);
				if (!String(input).endsWith('/stream') || !response.body) return response;
				const reader = response.body.getReader();
				let text = '';
				const body = new ReadableStream({
					async pull(controller) {
						if (text.includes('"type":"done"')) {
							(window as any).streamDropped = true;
							return controller.error(new TypeError('network error'));
						}
						const {value, done} = await reader.read();
						if (done) return controller.close();
						text += new TextDecoder().decode(value);
						controller.enqueue(value);
					},
				});
				return new Response(body, response);
			};
		});
		await send(page, 'Drop after done');
		await expect.poll(() => page.evaluate(() => (window as any).streamDropped)).toBe(true);
		await expectAnswered(page);
		await expect(messages(page, 'assistant')).toContainText('Mock reply: Drop after done');
	});

	test('a chat opened while its answer is being saved shows the answer', async ({page, t}) => {
		await send(page, 'First turn');
		await expectAnswered(page);
		const chatId = new URL(page.url()).pathname.split('/').pop();

		let held!: (route: Route) => void;
		const request = new Promise<Route>(resolve => (held = resolve));
		await page.route(STREAM, route => held(route));
		await send(page, 'Second turn');
		const stream = await request;
		await page.getByRole('button', {name: t('chat.list.new_chat')}).first().click();
		await expect(page).toHaveURL(/\/$/);

		let snapshots = 0;
		await page.route(`**/api/v1/chats/${chatId}`, async route => {
			snapshots++;
			if (snapshots > 1) return route.continue();
			const stale = await route.fetch();
			await stream.continue();
			await expect(page.getByTestId('chat-unread-indicator')).toHaveCount(1, {timeout: 30_000}).catch(() => {});
			await route.fulfill({response: stale});
		});
		await page.getByTestId('chat-streaming-indicator').click();
		await expectAnswered(page, 2);
		await expect(messages(page, 'user')).toHaveCount(2);
		await expect(messages(page, 'assistant').last()).toContainText('Mock reply: Second turn');
	});

	test('a dismissed background failure gives an unsaved prompt back to the composer', async ({page, t}) => {
		await send(page, 'First turn');
		await expectAnswered(page);
		let held!: (route: Route) => void;
		const request = new Promise<Route>(resolve => (held = resolve));
		await page.route(STREAM, route => held(route));
		await send(page, 'Unsaved prompt');
		const route = await request;
		await page.getByRole('button', {name: t('chat.list.new_chat')}).first().click();
		await expect(page).toHaveURL(/\/$/);
		await route.fulfill(HTML_502);
		await page.getByTestId('chat-unread-indicator').click();
		await expect(errorCard(page)).toBeVisible();

		await page.locator('textarea').first().fill('Typed later');
		await page.getByTestId('stream-error-dismiss').click();
		await expect(page.locator('textarea').first()).toHaveValue('Unsaved prompt\n\nTyped later');
		await expect(messages(page, 'user')).toHaveCount(1);
	});

	test('a reply that arrives in the background is marked as new', async ({page, t}) => {
		let held!: (route: Route) => void;
		const request = new Promise<Route>(resolve => (held = resolve));
		await page.route(STREAM, route => held(route));
		await send(page, 'Background reply');
		const route = await request;
		await page.getByRole('button', {name: t('chat.list.new_chat')}).first().click();
		await expect(page).toHaveURL(/\/$/);
		await route.continue();
		const dot = page.getByTestId('chat-unread-indicator');
		await expect(dot).toHaveAttribute('aria-label', t('chat.list.unread_reply'), {timeout: 30_000});
		await dot.click();
		await expect(messages(page, 'assistant')).toContainText('Mock reply: Background reply');
		await expect(dot).toHaveCount(0);
	});

	test.describe('with a model that always fails', () => {
		const failing = uniqueName('Always fails');
		let providerId: string;

		test.beforeEach(async ({page, api}) => {
			({providerId} = await createSyncedProvider(api, uniqueName('failing')));
			const models: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${providerId}/models`);
			await api.patch(`/api/v1/admin/models/${models.find(model => model.model_id.endsWith('mock-error'))!.id}`, {display_name: failing});
			await page.reload();
		});
		test.afterEach(async ({api}) => {
			await api.delete(`/api/v1/admin/providers/${providerId}`);
		});

		test('a regeneration that fails keeps the answer and the messages after it', async ({page, t, seed}) => {
			await pickModel(page, t, seed.model.displayName);
			await send(page, 'Question one');
			await expectAnswered(page);
			await send(page, 'Question two');
			await expectAnswered(page, 2);

			await pickModel(page, t, failing);
			const first = messages(page, 'assistant').first();
			await first.hover();
			await first.getByTestId('message-action-regenerate').click();
			await expect(errorCard(page)).toBeVisible();
			await page.getByTestId('stream-error-dismiss').click();
			for (const reload of [false, true]) {
				if (reload) await page.reload();
				await expectAnswered(page, 2);
				await expect(messages(page, 'assistant').first()).toContainText('Mock reply: Question one');
				await expect(messages(page, 'assistant').last()).toContainText('Mock reply: Question two');
			}
		});

		test('a regeneration that fails after some text never hides saved messages for good', async ({page, t, seed}) => {
			await pickModel(page, t, seed.model.displayName);
			await send(page, 'Question one');
			await expectAnswered(page);
			await send(page, 'Question two');
			await expectAnswered(page, 2);

			const failRegeneration = async () => {
				const events = [{type: 'text_delta', content: 'Half an answer'}, {type: 'error', code: 'chat_error', message: 'Cut off'}];
				await page.route(STREAM, route => route.fulfill({contentType: 'text/event-stream', body: events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}));
				const first = messages(page, 'assistant').first();
				await first.hover();
				await first.getByTestId('message-action-regenerate').click();
				await expect(errorCard(page)).toBeVisible();
				await expect(messages(page, 'assistant')).toHaveCount(1);
				await expect(messages(page, 'assistant')).toContainText('Half an answer');
				await page.unroute(STREAM);
			};

			await failRegeneration();
			await page.getByTestId('stream-error-dismiss').click();
			await expectAnswered(page, 2);
			await expect(messages(page, 'assistant').first()).toContainText('Mock reply: Question one');

			await failRegeneration();
			await send(page, 'Question three');
			await expectAnswered(page, 3);
			await expect(messages(page, 'user')).toHaveCount(3);
			await expect(messages(page, 'assistant').first()).toContainText('Mock reply: Question one');
			await expect(messages(page, 'assistant').last()).toContainText('Mock reply: Question three');
		});

		test('only the last failed answer can be retried, also with another model', async ({page, t, seed}) => {
			await pickModel(page, t, failing);
			await send(page, 'Question A');
			await expect(page.getByTestId('stream-error-retry')).toBeEnabled();
			await send(page, 'Question B');
			await expect(errorCard(page)).toHaveCount(2);
			await expect(page.getByTestId('stream-error-retry')).toHaveCount(1);
			await expect(messages(page, 'assistant').first().getByTestId('stream-error-retry')).toHaveCount(0);
			await expect(messages(page, 'assistant').first().getByTestId('message-action-regenerate')).toHaveCount(0);

			await page.getByTestId('stream-error-retry-model').click();
			await page.getByPlaceholder(t('chat.model_selector.search_models')).fill(seed.model.displayName);
			await page.getByTestId('picker-model').filter({hasText: seed.model.publicId}).first().getByRole('button').first().click();
			await expect(messages(page, 'assistant').last()).toContainText('Mock reply: Question B', {timeout: 30_000});
			await expect(page.getByTestId('model-selector-label')).toHaveText(seed.model.displayName);
			await page.reload();
			await expectAnswered(page);
			await expect(messages(page, 'user')).toHaveCount(2);
			await expect(messages(page, 'assistant')).toContainText('Mock reply: Question B');
		});
	});

	test('an arena round whose connection drops shows the error and unlocks the chat', async ({page, api, t}) => {
		const {providerId} = await createSyncedProvider(api, uniqueName('arena-drop'));
		const models: {id: string; model_id: string}[] = await api.get(`/api/v1/admin/providers/${providerId}/models`);
		const [slow, failing] = ['mock-slow', 'mock-error'].map(name => models.find(candidate => candidate.model_id.endsWith(name))!);
		const slug = uniqueName('arena-drop').toLowerCase().replace(/[^a-z0-9]+/g, '-');
		const arena = await api.post('/api/v1/presets', {
			scope: 'installation',
			mode: 'arena',
			slug,
			name: slug,
			base_model_id: slow.id,
			levels: [slow.id, failing.id].map((model_id, index) => ({key: `m${index + 1}`, model_id})),
		});
		try {
			await page.goto('/');
			await page.evaluate(() => {
				const original = window.fetch;
				window.fetch = async (input, init) => {
					const response = await original(input, init);
					if (!String(input).endsWith('/stream') || !response.body) return response;
					const reader = response.body.getReader();
					let text = '';
					const body = new ReadableStream({
						async pull(controller) {
							if (text.includes('"type":"arena_started"')) {
								await reader.cancel();
								return controller.error(new TypeError('network error'));
							}
							const {value, done} = await reader.read();
							if (done) return controller.close();
							text += new TextDecoder().decode(value);
							controller.enqueue(value);
						},
					});
					return new Response(body, response);
				};
			});
			await page.getByTestId('model-selector').click();
			await page.getByTestId('picker-arenas-tab').click();
			await page.locator(`[data-testid="picker-arena"][data-preset-key="presets/${slug}"]`).click();
			await send(page, 'Arena prompt');
			await expect(page.getByText(t('chat.errors.network_failed'))).toBeVisible();
			await expect(page.getByTestId('arena-round')).toHaveCount(0);
			await expect(messages(page, 'user')).toHaveCount(1);
			await page.locator('textarea').first().fill('Next');
			await expect(page.getByTestId('composer-send')).toBeEnabled();
		} finally {
			await api.delete(`/api/v1/presets/${arena.id}`);
			await api.delete(`/api/v1/admin/providers/${providerId}`);
		}
	});
});
