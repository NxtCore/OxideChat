import {test, expect} from './support/fixtures';
import {createKeyViaApi, uniqueName} from './support/gateway';

test.describe('developer area', () => {
	test('the navigation lands on API keys, has an endpoints page and one gateway controls link', async ({page, t}) => {
		await page.goto('/developer');
		await expect(page).toHaveURL(/\/developer\/keys$/);
		await expect(page.getByRole('link', {name: t('developer.nav.gateway_admin')})).toHaveAttribute('href', '/developer/gateway-admin');
		await expect(page.locator('a[href="/settings/admin-config"]')).toHaveCount(0);
		await expect(page.getByTestId('endpoint-openai')).toHaveCount(0);
		await page.getByRole('link', {name: t('developer.endpoints.title')}).click();
		await expect(page.getByTestId('endpoint-openai')).toContainText('/openai/v1');
		await expect(page.getByTestId('endpoint-url-anthropic')).toHaveText(/\/anthropic\/v1$/);
		await expect(page.getByTestId('gateway-route-anthropic-messages')).toContainText(t('developer.model_type.chat'));
		await expect(page.getByTestId('endpoint-anthropic')).toContainText(t('developer.endpoints.anthropic_hint'));
	});

	test('models can be found by search and opened in the playground', async ({page, api, seed}) => {
		await createKeyViaApi(api, seed.teamId, uniqueName('models-key'));
		await page.goto('/developer/models');
		await page.getByTestId('model-search').fill(seed.model.publicId);
		const row = page.getByTestId(`model-row-${seed.model.publicId}`);
		await expect(row).toBeVisible();

		await page.getByTestId('model-search').fill('no-such-model-exists');
		await expect(row).toHaveCount(0);

		await page.getByTestId('model-search').fill(seed.model.publicId);
		await row.getByRole('link').click();
		await expect(page).toHaveURL(/\/developer\/playground\?model=/);
		await expect(page.getByRole('combobox').filter({hasText: seed.model.displayName})).toBeVisible();
	});

	test('models show their price and can be filtered and sorted by real attributes', async ({page, seed}) => {
		await page.goto('/developer/models');
		const row = page.getByTestId(`model-row-${seed.model.publicId}`);
		await expect(row).toContainText(seed.model.displayName);
		await expect(row).toContainText(`$${seed.pricing.input}`);
		await expect(row).toContainText(`$${seed.pricing.output}`);

		const count = page.getByTestId('model-count');
		const unfiltered = await count.textContent();
		await page.getByTestId('model-filter-image').click();
		await expect(page.getByTestId('model-filter-image')).toHaveAttribute('aria-pressed', 'true');
		await expect(row).toHaveCount(0);
		expect(await count.textContent()).not.toBe(unfiltered);
		await page.getByTestId('model-filter-image').click();
		await expect(row).toBeVisible();

		const firstRow = page.locator('tbody tr').first();
		const firstByName = await firstRow.getAttribute('data-testid');
		await page.getByTestId('model-sort-name').click();
		const header = page.locator('th[aria-sort]');
		await expect(header).toHaveAttribute('aria-sort', 'descending');
		expect(await page.locator('tbody tr').last().getAttribute('data-testid')).toBe(firstByName);
	});

	test('the model list scrolls instead of being cut off', async ({page, seed}) => {
		await page.setViewportSize({width: 1440, height: 400});
		await page.goto('/developer/models');
		await page.getByTestId('model-search').fill(seed.model.publicId);
		const row = page.getByTestId(`model-row-${seed.model.publicId}`);
		await row.scrollIntoViewIfNeeded();
		await expect(row).toBeInViewport();
	});

	test('the playground sends a conversation, reports metrics and generates code', async ({page, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('playground-key'));
		await page.goto(`/developer/playground?key=${key.id}&model=${encodeURIComponent(seed.model.publicId)}`);
		await page.reload();

		await expect(page.getByTestId('playground-session-auth')).toBeVisible();
		await page.getByTestId('playground-prompt').fill('Reply with the single word: pong');
		await page.getByTestId('playground-prompt').press('Control+Enter');

		await expect(page.getByTestId('playground-user')).toContainText('pong');
		const reply = page.getByTestId('playground-assistant').last();
		await expect(reply.getByTestId('playground-metrics')).toBeVisible({timeout: 30_000});
		await expect(reply.getByTestId('playground-metrics')).toContainText(/\d+ \S+ \/ \d+/);
		await expect(reply.locator('[role=alert]')).toHaveCount(0);

		await page.getByTestId('playground-regenerate').click();
		await expect(page.getByTestId('playground-assistant')).toHaveCount(1);
		await expect(page.getByTestId('playground-assistant').getByTestId('playground-metrics')).toBeVisible({timeout: 30_000});

		await page.getByTestId('playground-tab-code').click();
		await expect(page.getByTestId('playground-code-curl')).toContainText(seed.model.publicId);
		await expect(page.getByTestId('playground-code-curl')).toContainText('YOUR_API_KEY');
		await expect(page.getByTestId('playground-code-curl')).not.toContainText(key.token);

		await page.getByTestId('playground-tab-details').click();
		await expect(page.getByTestId('playground-request')).toContainText(seed.model.publicId);
	});

	test('a rejected request shows the error with a retry', async ({page, t, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('playground-bad-key'));
		await page.goto(`/developer/playground?key=${key.id}`);
		await expect(page.getByTestId('playground-session-auth')).toBeVisible();
		await api.post(`/api/v1/developer/keys/${key.id}/revoke`);
		await page.getByTestId('playground-prompt').fill('hello');
		await page.getByTestId('playground-send').click();
		const alert = page.getByTestId('playground-assistant').locator('[role=alert]');
		await expect(alert).toBeVisible();
		await expect(alert).toContainText(t('gateway.errors.key_unusable'));
		await expect(alert.getByRole('button', {name: t('developer.playground.retry')})).toBeVisible();
	});

	test('an expired session shows a sign-in hint with a retry', async ({page, t, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('playground-expired-session'));
		await page.goto(`/developer/playground?key=${key.id}`);
		await expect(page.getByTestId('playground-session-auth')).toBeVisible();
		await page.context().clearCookies();
		await page.getByTestId('playground-prompt').fill('hello');
		await page.getByTestId('playground-send').click();
		const alert = page.getByTestId('playground-assistant').locator('[role=alert]');
		await expect(alert).toContainText(t('developer.playground.session_expired'));
		await expect(alert.getByRole('button', {name: t('developer.playground.retry')})).toBeVisible();
	});

	test('the playground shows streamed reasoning above the reply', async ({page, api, seed}) => {
		const key = await createKeyViaApi(api, seed.teamId, uniqueName('playground-reasoning'));
		const chunk = (delta: Record<string, string>) => `data: ${JSON.stringify({id: 'chatcmpl-e2e', object: 'chat.completion.chunk', created: 0, model: seed.model.publicId, choices: [{index: 0, delta, finish_reason: null}]})}\n\n`;
		await page.route('**/api/v1/developer/playground/completions', route =>
			route.fulfill({
				status: 200,
				headers: {'content-type': 'text/event-stream'},
				body: chunk({reasoning_content: 'Thinking it through', reasoning: 'Thinking it through'}) + chunk({content: 'pong'}) + 'data: [DONE]\n\n',
			})
		);
		await page.goto(`/developer/playground?key=${key.id}&model=${encodeURIComponent(seed.model.publicId)}`);
		await page.getByTestId('playground-prompt').fill('ping');
		await page.getByTestId('playground-send').click();

		const reply = page.getByTestId('playground-assistant').last();
		await expect(reply).toContainText('pong');
		await expect(reply.getByTestId('reasoning-content')).toHaveCount(0);
		await reply.getByTestId('reasoning-toggle').click();
		await expect(reply.getByTestId('reasoning-content')).toHaveText('Thinking it through');
	});
});
