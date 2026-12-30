import type {Page} from '@playwright/test';
import {ADMIN, MEMBER} from './support/constants';
import {test, expect} from './support/fixtures';

async function pickModel(page: Page, t: (key: string) => string, displayName: string) {
	await page.getByTestId('model-selector').click();
	const search = page.getByPlaceholder(t('chat.model_selector.search_models'));
	await search.fill(displayName);
	await page.getByText(displayName, {exact: true}).last().click();
	await expect(search).toBeHidden();
}

const assistantMessages = (page: Page) => page.locator('[data-testid="message"][data-role="assistant"]');

async function chatWithReply(page: Page, t: (key: string) => string, displayName: string) {
	await page.goto('/');
	await pickModel(page, t, displayName);
	const composer = page.locator('textarea').first();
	await composer.fill('Say ok in one word.');
	await composer.press('Enter');
	await expect(assistantMessages(page)).toHaveCount(1, {timeout: 60_000});
	await expect(page.getByTestId('composer-stop')).toHaveCount(0, {timeout: 60_000});
	const reply = assistantMessages(page).first();
	await expect(reply.getByTestId('message-action-copy')).toBeAttached();
	if (!(await page.evaluate(() => matchMedia('(pointer: coarse)').matches))) await reply.hover();
	return reply;
}

async function editPrompt(page: Page, t: (key: string) => string) {
	const user = page.locator('[data-testid="message"][data-role="user"]').first();
	await user.hover();
	await user.getByRole('button', {name: t('chat.message_item.edit_message')}).click();
	await user.locator('textarea').fill('Edited private prompt');
	return user.getByRole('button', {name: t('chat.message_item.save_and_fork')});
}

test.describe('message actions', () => {
	test('editing reloads the fork once before generating a reply', async ({page, t, seed}) => {
		await chatWithReply(page, t, seed.model.displayName);
		const save = await editPrompt(page, t);
		const path = '/api/v1' + new URL(page.url()).pathname;
		let loads = 0;
		page.on('request', request => {
			if (new URL(request.url()).pathname === path && request.method() === 'GET') loads++;
		});
		const stream = page.waitForRequest('**' + path + '/stream');
		await save.click();
		expect((await stream).postDataJSON().content).toBe('Edited private prompt');
		expect(loads).toBe(1);
		await expect(page.getByTestId('composer-stop')).toHaveCount(0, {timeout: 60_000});
	});

	test('copy puts the reply on the clipboard', async ({page, t, seed, context}) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		const reply = await chatWithReply(page, t, seed.model.displayName);
		const text = (await reply.locator('.prose').first().innerText()).trim();
		await reply.getByTestId('message-action-copy').click();
		await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
	});

	test('branch opens a new chat', async ({page, t, seed}) => {
		const reply = await chatWithReply(page, t, seed.model.displayName);
		const url = page.url();
		await reply.getByTestId('message-action-branch').click();
		await expect(page).not.toHaveURL(url);
		await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/);
	});

	test('regenerate adds a second version of the reply', async ({page, t, seed}) => {
		const reply = await chatWithReply(page, t, seed.model.displayName);
		await reply.getByTestId('message-action-regenerate').click();
		await expect(assistantMessages(page).first().getByText('2/2')).toBeAttached({timeout: 60_000});
	});

	test('every action shows a tooltip on hover', async ({page, t, seed}) => {
		const reply = await chatWithReply(page, t, seed.model.displayName);
		for (const [id, key] of [
			['copy', 'chat.message_actions.copy_message'],
			['regenerate', 'chat.message_actions.regenerate'],
			['branch', 'chat.message_actions.branch_to_new_chat'],
		]) {
			await page.mouse.move(0, 0);
			await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0);
			await reply.getByTestId(`message-action-${id}`).hover();
			await expect(page.locator('[data-slot="tooltip-content"]').filter({hasText: t(key)})).toBeVisible();
		}
	});

	test('hovering info shows the reply details', async ({page, t, seed}) => {
		const reply = await chatWithReply(page, t, seed.model.displayName);
		await reply.getByTestId('message-action-info').hover();
		const details = page.locator('[data-slot="tooltip-content"]').filter({hasText: t('chat.message_actions.details')});
		await expect(details).toBeVisible();
		await expect(details).toContainText(t('chat.message_actions.total_cost'));
		await expect(details).toContainText(t('chat.message_actions.input_tokens'));
		await expect(details.getByTestId('message-details-ttft')).toContainText(t('chat.message_actions.time_to_first_token'));
		await expect(details.getByTestId('message-details-speed')).toContainText(/\d/);
		await expect(details.getByTestId('message-details-finish')).toContainText(t('chat.message_actions.finish_reasons.stop'));
	});
});

test.describe('touchscreen message actions', () => {
	test.use({hasTouch: true, viewport: {width: 360, height: 780}});
	test('a tap opens generation details on a phone', async ({page, t, seed}) => {
		test.skip(process.env.E2E_WEB !== 'solid', 'The NSH port is required.');
		const reply = await chatWithReply(page, t, seed.model.displayName);
		await reply.getByTestId('message-action-info').tap();
		const details = page.getByTestId('message-details');
		await expect(details).toContainText(t('chat.message_actions.total_cost'));
		await expect(details).toContainText(t('chat.message_actions.input_tokens'));
		await page.keyboard.press('Escape');
		await expect(details).toBeHidden();
	});

	test('a tap on usage shows the breakdown and a second tap closes it', async ({page, t, seed}) => {
		test.skip(process.env.E2E_WEB !== 'solid', 'The NSH port is required.');
		await chatWithReply(page, t, seed.model.displayName);
		await page.goto('/settings/usage');
		const chart = page.getByTestId('request-chart');
		await chart.tap();
		const details = page.getByTestId('chart-details');
		await expect(details).toBeVisible();
		await expect(details).toContainText(/\d/);
		await chart.tap();
		await expect(details).toBeHidden();
	});
});

test.describe('branching', () => {
	const userMessages = (page: Page) => page.locator('[data-testid="message"][data-role="user"]');

	async function branchFromFirstUserMessage(page: Page, t: (key: string) => string, sourceUrl: string) {
		const userMessage = userMessages(page).first();
		await userMessage.hover();
		await userMessage.getByRole('button', {name: t('chat.message_item.branch_to_new_chat')}).click();
		await expect(page).not.toHaveURL(sourceUrl);
		await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/);
	}

	test('branching from a user message prefills the new chat and keeps the source draft', async ({page, api, t, seed}) => {
		const created: string[] = [];
		try {
			await page.goto('/');
			await pickModel(page, t, seed.model.displayName);
			const composer = page.locator('textarea').first();
			await composer.fill('Branch source prompt');
			await composer.press('Enter');
			await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/);
			created.push(page.url().split('/').pop()!);
			await expect(assistantMessages(page)).toHaveCount(1, {timeout: 60_000});
			await expect(page.getByTestId('composer-stop')).toHaveCount(0, {timeout: 60_000});
			const sourceUrl = page.url();

			await composer.fill('Unsent draft in the source chat');
			await expect(composer).toHaveValue('Unsent draft in the source chat');

			await branchFromFirstUserMessage(page, t, sourceUrl);
			created.push(page.url().split('/').pop()!);
			await expect(composer).toHaveValue('Branch source prompt');

			await page.goto(sourceUrl);
			await expect(composer).toHaveValue('Unsent draft in the source chat');
		} finally {
			for (const id of created) await api.delete(`/api/v1/chats/${id}`).catch(() => {});
		}
	});

	test('branching from a user message with a file attachment restores the attachment chip', async ({page, api, t, seed}) => {
		const created: string[] = [];
		try {
			await page.goto('/');
			await pickModel(page, t, seed.model.displayName);
			await page.getByTestId('composer-file-input').setInputFiles({name: 'branch-notes.md', mimeType: 'text/markdown', buffer: Buffer.from('# Branch notes\n')});
			await expect(page.getByTestId('attached-file')).toHaveText('branch-notes.md');
			const composer = page.locator('textarea').first();
			await composer.fill('Branch file prompt');
			await composer.press('Enter');
			await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/);
			created.push(page.url().split('/').pop()!);
			await expect(assistantMessages(page)).toHaveCount(1, {timeout: 60_000});
			await expect(page.getByTestId('composer-stop')).toHaveCount(0, {timeout: 60_000});
			const sourceUrl = page.url();

			await composer.fill('Unsent draft next to the file');

			await branchFromFirstUserMessage(page, t, sourceUrl);
			created.push(page.url().split('/').pop()!);
			await expect(composer).toHaveValue('Branch file prompt');
			await expect(page.getByTestId('attached-file')).toHaveText('branch-notes.md');

			await page.goto(sourceUrl);
			await expect(composer).toHaveValue('Unsent draft next to the file');
		} finally {
			for (const id of created) await api.delete(`/api/v1/chats/${id}`).catch(() => {});
		}
	});
});

test.describe('editing across sessions', () => {
	test.use({storageState: {cookies: [], origins: []}});

	test('a delayed edit cannot send the previous prompt after signing in again', async ({page, t, seed}) => {
		const login = async (account: typeof ADMIN) => {
			await page.getByLabel(t('auth.login.email')).fill(account.email);
			await page.getByLabel(t('auth.login.password')).fill(account.password);
			await page.getByRole('button', {name: t('auth.login.submit')}).click();
			await expect(page.getByTestId('model-selector')).toBeVisible();
		};
		await page.goto('/auth/login');
		await login(ADMIN);
		await chatWithReply(page, t, seed.model.displayName);
		const save = await editPrompt(page, t);

		const path = '**/api/v1' + new URL(page.url()).pathname;
		const held = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let loads = 0;
		let streams = 0;
		await page.route(path, async route => {
			loads++;
			const response = await route.fetch();
			held.resolve();
			await release.promise;
			await route.fulfill({response});
		});
		await page.route(path + '/stream', route => {
			streams++;
			return route.fulfill({status: 200, body: ''});
		});
		await save.click();
		await held.promise;
		await page.getByTestId('user-menu-trigger').click();
		await page.getByText(t('sidebar.logout')).click();
		await expect(page).toHaveURL(/\/auth\/login/);
		await login(MEMBER);
		const refreshed = page.waitForResponse(path);
		release.resolve();
		await (await refreshed).finished();
		await page.waitForLoadState('networkidle');
		expect(loads).toBe(1);
		expect(streams).toBe(0);
	});
});

test('a late branch response preserves a newer chat selection', async ({page, t, api, seed}) => {
	const next = await api.post('/api/v1/chats', {title: 'Branch destination'});
	const reply = await chatWithReply(page, t, seed.model.displayName);
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const pattern = '**/messages/*/branch';
	await page.route(pattern, async route => {
		const response = await route.fetch();
		held.resolve();
		await release.promise;
		await route.fulfill({response});
	});
	await reply.getByTestId('message-action-branch').click();
	await held.promise;
	const response = page.waitForResponse(pattern);
	const active = () => page.evaluate(() => window.__oxideApp.$pinia.state.value.chat?.activeChat?.id);
	try {
		await page.getByTestId('sidebar-chat').filter({hasText: next.title}).first().click();
		await expect.poll(active).toBe(next.id);
	} finally {
		release.resolve();
	}
	await (await response).finished();
	await page.waitForLoadState('networkidle');
	expect(await active()).toBe(next.id);
});

test('missing historical models are looked up only once across chat switches', async ({page, t, api, seed}) => {
	const next = await api.post('/api/v1/chats', {title: 'Model lookup destination'});
	await chatWithReply(page, t, seed.model.displayName);
	const source = new URL(page.url()).pathname;
	const missing = 'missing/model-historical';
	await page.route('**/api/v1' + source, async route => {
		const response = await route.fetch();
		const json = await response.json();
		const message = json.messages.findLast((item: {role: string}) => item.role === 'assistant');
		Object.assign(message, {model_key: missing, model_id: '00000000-0000-0000-0000-000000000001', routed_model: null});
		await route.fulfill({response, json});
	});
	let lookups = 0;
	page.on('request', request => {
		const url = new URL(request.url());
		if (url.pathname === '/api/v1/models' && url.searchParams.get('query') === missing) lookups++;
	});
	for (const path of ['/chats/' + next.id, source, '/chats/' + next.id, source]) {
		await page.evaluate(target => window.__oxideApp.$router.push(target), path);
		await expect.poll(() => page.evaluate(() => window.__oxideApp.$pinia.state.value.chat?.activeChat?.id)).toBe(path.split('/').pop());
		await page.waitForLoadState('networkidle');
	}
	expect(lookups).toBe(1);
});

test('images in messages keep their proportions', async ({page, t, seed}) => {
	await chatWithReply(page, t, seed.model.displayName);
	const chat = new URL(page.url()).pathname;
	const sizes = {square: [1024, 1024], wide: [1536, 640], tall: [640, 1536], small: [100, 50]};
	const images = Object.keys(sizes).map(name => ({type: 'image', image_id: `shape-${name}`}));
	await page.route('**/api/v1/files/shape-*', route => {
		const [width, height] = sizes[route.request().url().split('shape-')[1] as keyof typeof sizes];
		return route.fulfill({
			contentType: 'image/svg+xml',
			body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%"/></svg>`,
		});
	});
	await page.route('**/api/v1' + chat, async route => {
		const response = await route.fetch();
		const json = await response.json();
		for (const message of json.messages)
			message.content_parts = [{type: 'tool_call', id: 'draw', name: 'generate_image', arguments: '{}'}, {type: 'text', text: 'Look'}, ...images];
		await route.fulfill({response, json});
	});
	for (const viewport of [
		{width: 1280, height: 800},
		{width: 390, height: 844},
	]) {
		await page.setViewportSize(viewport);
		await page.reload();
		for (const role of ['user', 'assistant']) {
			for (const name of Object.keys(sizes)) {
				const image = page.locator(`[data-testid="message"][data-role="${role}"] img[src*="shape-${name}"]`);
				const distortion = () =>
					image.evaluate((element: HTMLImageElement) => {
						const box = element.getBoundingClientRect();
						return Math.abs(box.width / box.height / (element.naturalWidth / element.naturalHeight) - 1);
					});
				await expect.poll(distortion, {message: `${role} ${name} at ${viewport.width}`}).toBeLessThan(0.02);
			}
		}
	}
});
