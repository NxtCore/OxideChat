import type {Page, Route} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {LLM} from './support/constants';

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
	await expect(page.getByTestId('streaming-message')).toHaveCount(0, {timeout: 30_000});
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
		await page.locator('.group\\/chat-item button').first().click();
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
});
