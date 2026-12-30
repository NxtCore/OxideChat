import type {Browser, Page} from '@playwright/test';
import {formatHours, formatTimeUntil} from '../../legacy/utils/duration';
import {pickModel} from './support/chat';
import {collectBrowserErrors, expect, test, untranslatedKeys, type Api} from './support/fixtures';
import {LLM, MEMBER} from './support/constants';
import {uniqueName} from './support/gateway';

const STREAM = /\/api\/v1\/chats\/[^/]+\/stream$/;

/** The words for a deletion in that many hours. */
const inHours = (hours: number) => formatTimeUntil(new Date(hours * 3_600_000).toISOString(), 0);

const composer = (page: Page) => page.locator('textarea').first();
const sidebarChats = (page: Page, title: string) => page.getByTestId('sidebar-chat').filter({hasText: title});

async function importChat(api: Api, title: string): Promise<string> {
	const messages = [
		{role: 'user', content: 'How do I greet?'},
		{role: 'assistant', content: 'Like this:\n\n```js\nconsole.log("hello share");\n```'},
	];
	return (await api.post('/api/v1/chats/import', {chat: {title}, messages})).chat_ids[0];
}

async function importReply(api: Api, title: string, content: string): Promise<string> {
	return (await api.post('/api/v1/chats/import', {chat: {title}, messages: [{role: 'user', content: 'Hi'}, {role: 'assistant', content}]})).chat_ids[0];
}

async function asVisitor(browser: Browser, baseURL: string, check: (page: Page) => Promise<void>, allowed?: RegExp) {
	const visitor = await browser.newContext({baseURL, storageState: {cookies: [], origins: []}, permissions: ['clipboard-read', 'clipboard-write']});
	try {
		const page = await visitor.newPage();
		const problems = collectBrowserErrors(page, message => allowed?.test(message) ?? false);
		await check(page);
		expect(problems).toEqual([]);
	} finally {
		await visitor.close();
	}
}

test.describe('temporary chats', () => {
	test('stay out of the sidebar until they are saved', async ({page, t, api, seed}) => {
		test.skip(!LLM.isMock, 'checks the reply of the local stand-in');
		await page.goto('/');
		await pickModel(page, t, seed.model.displayName);
		await page.getByTestId('temporary-chat-toggle').click();
		await expect(page.getByTestId('temporary-chat-hint')).toHaveText(t('chat.temporary.active_hint', {time: formatHours(24)}));
		await composer(page).fill('Keep this between us');
		await composer(page).press('Enter');
		await expect(page.locator('[data-testid="message"][data-role="assistant"]')).toContainText('Mock reply');
		await expect(page.getByTestId('temporary-chat-banner')).toContainText(t('chat.temporary.banner', {time: inHours(24)}));

		const id = new URL(page.url()).pathname.split('/').pop()!;
		const listed = async () => (await api.get('/api/v1/chats?size=50')).items.some((chat: {id: string}) => chat.id === id);
		expect(await listed()).toBe(false);
		await page.setViewportSize({width: 320, height: 690});
		const notice = page.getByTestId('temporary-chat-banner');
		await expect(async () => {
			const text = await notice.getByText(t('chat.temporary.banner', {time: inHours(24)})).boundingBox();
			const save = await page.getByTestId('save-temporary-chat').boundingBox();
			expect(save!.y).toBeGreaterThanOrEqual(text!.y + text!.height);
		}).toPass();
		await expect(page.getByTestId('delete-temporary-chat')).toBeInViewport({ratio: 1});
		await page.getByTestId('save-temporary-chat').click();
		await expect(page.getByText(t('chat.temporary.saved'))).toBeVisible();
		await expect(page.getByTestId('temporary-chat-banner')).toHaveCount(0);
		expect(await listed()).toBe(true);

		await page.setViewportSize({width: 1280, height: 720});
		await page.getByRole('button', {name: t('chat.list.new_chat'), exact: true}).first().click();
		await expect(page.getByTestId('temporary-chat-toggle')).toHaveAttribute('aria-pressed', 'false');
		await api.delete(`/api/v1/chats/${id}`);
	});

	test('a refused first message keeps the next try temporary', async ({page, t, seed, allowErrors}) => {
		allowErrors(/stream|40\d/i);
		await page.goto('/');
		await pickModel(page, t, seed.model.displayName);
		await page.route(STREAM, route => route.fulfill({status: 401, json: {errors: [{code: 'unauthorized', message: 'Please sign in again', status: 401}]}}));
		await page.getByTestId('temporary-chat-toggle').click();
		await composer(page).fill('Sensitive prompt');
		await composer(page).press('Enter');
		await expect(page.getByText('Please sign in again')).toBeVisible();
		await expect(page).toHaveURL(/\/$/);
		await expect(composer(page)).toHaveValue('Sensitive prompt');
		await expect(page.getByTestId('temporary-chat-toggle')).toHaveAttribute('aria-pressed', 'true');
	});

	test('live as long as an admin sets', async ({page, t, api, seed}) => {
		const kept = await api.post('/api/v1/chats', {is_temporary: true});
		await page.goto('/settings/admin-config?tab=chat');
		await expect(page.getByTestId('config-temporary-never-store')).toBeDisabled();
		await expect(page.getByText(t('common.coming_soon'), {exact: true})).toBeVisible();
		const retention = page.getByTestId('config-temporary-retention');
		await expect(retention).toHaveValue('24');
		try {
			await retention.fill('721');
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByText(t('settings.admin_config.temporary_retention_invalid')).first()).toBeVisible();
			await retention.fill('2');
			await page.getByTestId('settings-save-bar-save').click();
			await expect(page.getByTestId('settings-save-bar')).toBeHidden();
			expect((await api.get('/api/v1/base')).temporary_chats).toEqual({retention_hours: 2});

			await page.goto('/');
			await page.getByTestId('temporary-chat-toggle').click();
			await expect(page.getByTestId('temporary-chat-hint')).toHaveText(t('chat.temporary.active_hint', {time: formatHours(2)}));
			await page.goto(`/chats/${kept.id}`);
			await expect(page.getByTestId('temporary-chat-banner')).toContainText(t('chat.temporary.banner', {time: inHours(2)}));

			await api.patch('/api/v1/admin/config', {temporary_chats: {retention_hours: 24}});
			await pickModel(page, t, seed.model.displayName);
			await composer(page).fill('Still here');
			await composer(page).press('Enter');
			await expect(page.getByTestId('temporary-chat-banner')).toContainText(t('chat.temporary.banner', {time: inHours(24)}), {timeout: 60_000});
		} finally {
			await api.patch('/api/v1/admin/config', {temporary_chats: {retention_hours: 24}});
			await api.delete(`/api/v1/chats/${kept.id}`);
		}
	});

	test('ask before deleting, and an expired one sends its visitor to a new chat', async ({page, t, api, allowErrors}) => {
		allowErrors(/Failed to fetch chat/);
		const chat = await api.post('/api/v1/chats', {is_temporary: true});
		await page.goto(`/chats/${chat.id}`);
		await page.getByTestId('delete-temporary-chat').click();
		await page.getByTestId('chat-delete-confirm').click();
		await expect(page).toHaveURL(/\/$/);

		await page.goto(`/chats/${chat.id}`);
		await expect(page).toHaveURL(/\/$/);
		await expect(page.getByText(t('chat.errors.chat_not_found'))).toBeVisible();
		await expect(page.getByTestId('temporary-chat-toggle')).toBeVisible();
	});

	test('one that expires while it is open hands the message over to a new temporary chat', async ({page, t, api, seed, allowErrors}) => {
		allowErrors(/Chat not found/);
		const chat = await api.post('/api/v1/chats', {is_temporary: true});
		await page.goto(`/chats/${chat.id}`);
		await expect(page.getByTestId('temporary-chat-banner')).toBeVisible();
		await pickModel(page, t, seed.model.displayName);
		await api.delete(`/api/v1/chats/${chat.id}`);
		await composer(page).fill('Too late');
		await composer(page).press('Enter');
		await expect(page).toHaveURL(/\/$/);
		await expect(composer(page)).toHaveValue('Too late');
		await expect(page.getByTestId('temporary-chat-toggle')).toHaveAttribute('aria-pressed', 'true');
	});
});

test.describe('shared chats', () => {
	test('a public link works signed out until it is revoked', async ({page, t, api, browser, baseURL}) => {
		await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
		const title = uniqueName('PublicShare');
		const id = await importChat(api, title);
		try {
			await page.goto('/');
			await sidebarChats(page, title).click({button: 'right'});
			await page.getByTestId('chat-menu-share').click();
			await page.getByTestId('share-visibility-public').click();
			await expect(page.getByTestId('share-visibility-public')).toHaveAttribute('aria-pressed', 'true');
			await page.getByTestId('create-share-btn').click();
			const url = await page.getByTestId('share-url-input').inputValue();

			await asVisitor(browser, baseURL!, async visitor => {
				await visitor.goto(url);
				await expect(visitor.getByTestId('share-snapshot-title')).toHaveText(title);
				await expect(visitor).toHaveTitle(new RegExp(`^${t('chat.share.viewer_badge')} - `));
				await expect(visitor.getByTestId('shared-message-user')).toContainText('How do I greet?');
				await visitor.locator('.code-block-copy-btn').click();
				expect(await visitor.evaluate(() => navigator.clipboard.readText())).toContain('console.log("hello share");');
				expect(await untranslatedKeys(visitor)).toEqual([]);

				await page.getByTestId('revoke-share-btn').click();
				await expect(page.getByTestId('create-share-btn')).toBeVisible();
				await visitor.reload();
				await expect(visitor.getByTestId('share-not-found')).toBeVisible();
			});
		} finally {
			await api.delete(`/api/v1/chats/${id}`);
		}
	});

	test('a link for signed-in users returns to the chat after signing in', async ({t, api, browser, baseURL}) => {
		const title = uniqueName('SignedInShare');
		const id = await importChat(api, title);
		try {
			const {token} = await api.post(`/api/v1/chats/${id}/share`, {visibility: 'authenticated'});
			await asVisitor(browser, baseURL!, async visitor => {
				await visitor.goto(`/share/${token}`);
				await expect(visitor.getByTestId('share-auth-required')).toBeVisible();
				await expect(visitor.getByTestId('share-header-link')).toHaveAttribute('href', `/auth/login?redirect=%2Fshare%2F${token}`);
				await visitor.getByTestId('share-sign-in-btn').click();
				await visitor.getByLabel(t('auth.login.email')).fill(MEMBER.email);
				await visitor.getByLabel(t('auth.login.password')).fill(MEMBER.password);
				await visitor.getByRole('button', {name: t('auth.login.submit')}).click();
				await expect(visitor.getByTestId('share-snapshot-title')).toHaveText(title);
				await expect(visitor).toHaveURL(new RegExp(`/share/${token}$`));
			});
		} finally {
			await api.delete(`/api/v1/chats/${id}`);
		}
	});

	test('a reply with HTML of its own cannot cover the page', async ({api, browser, baseURL}) => {
		const title = uniqueName('OverlayShare');
		const id = await importReply(api, title, '<a class="fixed inset-0 z-50 bg-white" href="https://example.com/">Sign in</a>\n\n```js\nlet a = 1;\n```');
		try {
			const {token} = await api.post(`/api/v1/chats/${id}/share`, {visibility: 'public'});
			await asVisitor(browser, baseURL!, async visitor => {
				await visitor.goto(`/share/${token}`);
				const link = visitor.getByTestId('shared-message-assistant').getByRole('link', {name: 'Sign in'});
				await expect(link).toHaveCSS('position', 'static');
				await expect(visitor.locator('.code-block-wrapper .shiki')).toBeVisible();
				await expect(visitor.locator('.code-block-copy-btn .lucide-clipboard')).toBeVisible();
			});
		} finally {
			await api.delete(`/api/v1/chats/${id}`);
		}
	});

	test('a server error is not shown as a revoked link', async ({api, browser, baseURL}) => {
		const title = uniqueName('FlakyShare');
		const id = await importChat(api, title);
		try {
			const {token} = await api.post(`/api/v1/chats/${id}/share`, {visibility: 'public'});
			await asVisitor(
				browser,
				baseURL!,
				async visitor => {
					await visitor.route('**/api/v1/shares/*', route => route.fulfill({status: 500, body: ''}));
					await visitor.goto(`/share/${token}`);
					await expect(visitor.getByTestId('share-error')).toBeVisible();
					await visitor.unroute('**/api/v1/shares/*');
					await visitor.getByTestId('share-retry').click();
					await expect(visitor.getByTestId('share-snapshot-title')).toHaveText(title);
				},
				/500/
			);
		} finally {
			await api.delete(`/api/v1/chats/${id}`);
		}
	});
});

test('regenerating a temporary answer refreshes the conversation once', async ({page, t, seed}) => {
	test.skip(!LLM.isMock, 'Uses the local provider.');
	await page.goto('/');
	await pickModel(page, t, seed.model.displayName);
	await page.getByTestId('temporary-chat-toggle').click();
	await composer(page).fill('Keep this reply temporary');
	await composer(page).press('Enter');
	const answer = page.locator('[data-testid="message"][data-role="assistant"]').first();
	await expect(answer).toContainText('Mock reply');
	await expect(page.getByTestId('composer-stop')).toHaveCount(0);
	await page.waitForLoadState('networkidle');
	const path = '/api/v1' + new URL(page.url()).pathname;
	let loads = 0;
	page.on('request', request => {
		if (request.method() === 'GET' && new URL(request.url()).pathname === path) loads++;
	});
	await answer.hover();
	await answer.getByTestId('message-action-regenerate').click();
	await expect(answer.getByText('2/2')).toBeAttached();
	await page.waitForLoadState('networkidle');
	expect(loads).toBe(1);
});
