import {readFileSync} from 'node:fs';
import {test, expect} from './support/fixtures';
import {uniqueName} from './support/gateway';

function oxideChat(title: string, messages: {role: string; content: string; created_at?: string}[]) {
	return {chat: {title}, messages};
}

async function importChats(api: any, payload: unknown, workspaceId?: string) {
	const query = workspaceId ? `?workspace_id=${workspaceId}` : '';
	return api.post(`/api/v1/chats/import${query}`, payload);
}

function sidebarChat(page: any, title: string) {
	return page.getByTestId('sidebar-chat').filter({hasText: title});
}

async function openSearch(page: any) {
	await expect(page.getByTestId('sidebar-search-trigger')).toBeVisible();
	const modal = page.getByTestId('chat-search-modal');
	await page.waitForLoadState('networkidle');
	await page.keyboard.press('ControlOrMeta+k');
	await expect(modal).toBeVisible();
	return modal;
}

async function switchWorkspace(page: any, workspaceId: string) {
	await page.evaluate((id: string) => localStorage.setItem('oxide-active-workspace', id), workspaceId);
	await page.reload();
}

test.describe('chat history', () => {
	test('the mobile drawer refreshes chats from another device and closes on selection', async ({page, api}) => {
		test.skip(process.env.E2E_WEB !== 'solid', 'The refresh control belongs to the NSH port.');
		await page.setViewportSize({width: 390, height: 844});
		await page.goto('/');
		await page.locator('[data-sidebar="trigger"]:visible').click();
		const refresh = page.getByTestId('chat-list-refresh');
		await expect(refresh).toBeEnabled();
		const title = uniqueName('OtherDevice');
		const chat = await api.post('/api/v1/chats', {title});
		try {
			await expect(sidebarChat(page, title)).toHaveCount(0);
			await refresh.click();
			await sidebarChat(page, title).click();
			await expect(page).toHaveURL(new RegExp(`/chats/${chat.id}$`));
			await expect(refresh).toBeHidden();
		} finally {
			await api.delete(`/api/v1/chats/${chat.id}`);
		}
	});

	test('archives a chat from the context menu, unarchives it, and deletes an archived chat permanently', async ({page, t, api}) => {
		const titleA = uniqueName('ArchiveRestore');
		const titleB = uniqueName('ArchiveDelete');
		const chatA = await api.post('/api/v1/chats', {title: titleA});
		const chatB = await api.post('/api/v1/chats', {title: titleB});
		try {
			await page.goto('/');
			await sidebarChat(page, titleA).click({button: 'right'});
			await page.getByRole('menuitem', {name: t('chat.context_menu.archive')}).click();
			await expect(sidebarChat(page, titleA)).toHaveCount(0);

			await api.patch(`/api/v1/chats/${chatB.id}`, {is_archived: true});

			await page.getByTestId('user-menu-trigger').click();
			await page.getByTestId('sidebar-archived-chats').click();
			const dialog = page.getByTestId('archived-chats-dialog');
			await expect(dialog).toBeVisible();

			const rowA = dialog.getByTestId('archived-chat-row').filter({hasText: titleA});
			await expect(rowA).toBeVisible();
			await rowA.getByTestId('archived-chat-unarchive').click();
			await expect(rowA).toHaveCount(0);

			const rowB = dialog.getByTestId('archived-chat-row').filter({hasText: titleB});
			await expect(rowB).toBeVisible();
			await rowB.getByTestId('archived-chat-delete').click();
			await page.getByTestId('archived-chat-delete-confirm-submit').click();
			await expect(rowB).toHaveCount(0);

			await page.keyboard.press('Escape');
			await expect(sidebarChat(page, titleA)).toBeVisible();
		} finally {
			await api.delete(`/api/v1/chats/${chatA.id}`).catch(() => {});
			await api.delete(`/api/v1/chats/${chatB.id}`).catch(() => {});
		}
	});

	test('imports OxideChat JSON through the import dialog', async ({page, api}) => {
		const title = uniqueName('ImportedJson');
		const payload = JSON.stringify(oxideChat(title, [
			{role: 'user', content: 'Tell me about quantum entanglement'},
			{role: 'assistant', content: 'Quantum entanglement links particle states.'},
		]));
		let importedId: string | null = null;
		try {
			await page.goto('/');
			await page.getByTestId('user-menu-trigger').click();
			await page.getByTestId('sidebar-import-chats').click();
			const importDialog = page.getByTestId('import-chats-dialog');
			await expect(importDialog).toBeVisible();

			await importDialog.getByTestId('import-chats-file-input').setInputFiles({
				name: 'backup.json',
				mimeType: 'application/json',
				buffer: Buffer.from(payload, 'utf-8'),
			});
			await importDialog.getByTestId('import-chats-submit').click();
			await expect(importDialog.getByTestId('import-chats-result')).toBeVisible();
			await page.keyboard.press('Escape');

			await page.getByTestId('sidebar-search-trigger').click();
			const searchModal = page.getByTestId('chat-search-modal');
			await expect(searchModal).toBeVisible();
			await searchModal.getByTestId('chat-search-input').fill('entanglement');

			const hit = searchModal.getByTestId('chat-search-result-item').filter({hasText: title});
			await expect(hit).toBeVisible();
			await hit.click();
			await expect(page).toHaveURL(/\/chats\/[0-9a-f-]{36}$/);
			importedId = page.url().split('/chats/')[1] ?? null;
			await expect(page.locator('[data-testid="message"]')).toHaveCount(2);
		} finally {
			if (importedId) {
				await api.delete(`/api/v1/chats/${importedId}`).catch(() => {});
			}
		}
	});

	test('searches past chats via keyboard shortcut', async ({page, api}) => {
		const title = uniqueName('ShortcutSearch');
		const importResult = await importChats(api, oxideChat(title, [
			{role: 'user', content: 'Tell me about quantum entanglement'},
			{role: 'assistant', content: 'Quantum entanglement links particle states.'},
		]));
		const importedId = importResult.chat_ids[0];
		try {
			await page.goto('/');
			const searchModal = await openSearch(page);
			await searchModal.getByTestId('chat-search-input').fill('entanglement');

			const hit = searchModal.getByTestId('chat-search-result-item').filter({hasText: title});
			await expect(hit).toBeVisible();
			await hit.click();
			await expect(page).toHaveURL(new RegExp(`/chats/${importedId}$`));
			await expect(page.locator('[data-testid="message"]')).toHaveCount(2);
		} finally {
			if (importedId) {
				await api.delete(`/api/v1/chats/${importedId}`).catch(() => {});
			}
		}
	});

	test('arrow keys keep the selected search result in view', async ({page, api}) => {
		const word = uniqueName('scroll').replace(/[^a-z0-9]/gi, '');
		const {chat_ids} = await importChats(
			api,
			Array.from({length: 15}, (_, i) => oxideChat(`${word} ${i}`, [{role: 'user', content: 'Hello'}]))
		);
		try {
			await page.goto('/');
			const searchModal = await openSearch(page);
			await searchModal.getByTestId('chat-search-input').fill(word);
			const hits = searchModal.getByTestId('chat-search-result-item');
			await expect(hits).toHaveCount(15);
			await expect(hits.last()).not.toBeInViewport();

			await page.keyboard.press('ArrowUp');
			await expect(hits.last()).toBeInViewport();
			await page.keyboard.press('ArrowDown');
			await expect(hits.first()).toBeInViewport();
		} finally {
			for (const id of chat_ids) await api.delete(`/api/v1/chats/${id}`).catch(() => {});
		}
	});

	test('the search shortcut leaves an open menu alone', async ({page}) => {
		await page.goto('/');
		await page.getByTestId('user-menu-trigger').click();
		await expect(page.getByTestId('sidebar-archived-chats')).toBeVisible();
		await page.keyboard.press('ControlOrMeta+k');
		await expect(page.getByTestId('sidebar-archived-chats')).toBeVisible();
		await expect(page.getByTestId('chat-search-modal')).toHaveCount(0);
	});

	test('the archive recovers when loading more chats failed once', async ({page, api, allowErrors}) => {
		allowErrors(/Failed to fetch archived chats/);
		const {chat_ids} = await importChats(
			api,
			Array.from({length: 25}, (_, i) => ({chat: {title: uniqueName(`Archived${i}`), is_archived: true}, messages: [{role: 'user', content: 'Hello'}]}))
		);
		try {
			await page.goto('/');
			await page.getByTestId('user-menu-trigger').click();
			await page.getByTestId('sidebar-archived-chats').click();
			const dialog = page.getByTestId('archived-chats-dialog');
			await expect(dialog.getByTestId('archived-chat-row')).toHaveCount(20);

			await page.route('**/api/v1/chats?*before_id=*', route => route.fulfill({status: 400, json: {}}), {times: 1});
			await dialog.getByTestId('archived-chats-load-more').click();
			await expect(dialog.getByTestId('archived-chats-load-failed')).toBeVisible();
			await expect(dialog.getByTestId('archived-chat-row')).toHaveCount(20);

			await dialog.getByTestId('archived-chats-load-more').click();
			await expect.poll(() => dialog.getByTestId('archived-chat-row').count()).toBeGreaterThanOrEqual(25);
			await expect(dialog.getByTestId('archived-chats-load-failed')).toHaveCount(0);
		} finally {
			for (const id of chat_ids) await api.delete(`/api/v1/chats/${id}`).catch(() => {});
		}
	});

	test('refuses an import file above the size limit before uploading it', async ({page, t}) => {
		await page.goto('/');
		await page.getByTestId('user-menu-trigger').click();
		await page.getByTestId('sidebar-import-chats').click();
		const importDialog = page.getByTestId('import-chats-dialog');
		await importDialog.getByTestId('import-chats-file-input').setInputFiles({
			name: 'conversations.json',
			mimeType: 'application/json',
			buffer: Buffer.alloc(25 * 1024 * 1024 + 1, ' '),
		});
		await expect(importDialog.getByTestId('import-chats-error')).toHaveText(t('files.error.too_large'));
		await expect(importDialog.getByTestId('import-chats-submit')).toBeDisabled();
	});

	test('loads more than 50 chats without losing any when one is archived from the first page', async ({page, t, api}) => {
		const workspaceName = uniqueName('PageWorkspace');
		const workspace = await api.post('/api/v1/workspaces', {name: workspaceName});
		const titles = Array.from({length: 55}, (_, i) => uniqueName(`PageChat${i}`));
		const payload = titles.map((title, i) => {
			const created_at = new Date(Date.now() - i * 60_000).toISOString();
			return oxideChat(title, [{role: 'user', content: `Hello from ${title}`, created_at}]);
		});
		try {
			await importChats(api, payload, workspace.id);
			await page.goto('/');
			await switchWorkspace(page, workspace.id);

			const sidebarChats = page.getByTestId('sidebar-chat');
			await expect(sidebarChats).toHaveCount(50);
			await expect(page.getByTestId('chat-list-load-more')).toBeVisible();

			await sidebarChat(page, titles[0]).click({button: 'right'});
			await page.getByRole('menuitem', {name: t('chat.context_menu.archive')}).click();
			await expect(sidebarChat(page, titles[0])).toHaveCount(0);
			await expect(sidebarChats).toHaveCount(49);

			await page.getByTestId('chat-list-load-more').click();
			await expect(sidebarChats).toHaveCount(54);

			for (const title of titles.slice(1)) {
				await expect(sidebarChat(page, title)).toBeVisible();
			}
		} finally {
			await api.delete(`/api/v1/workspaces/${workspace.id}?action=delete`).catch(() => {});
		}
	});

	test('exports JSON and Markdown of a chat that is not open', async ({page, t, api}) => {
		const exportTitle = uniqueName('ExportTarget');
		const openTitle = uniqueName('OpenChat');
		const userContent = `Unique message content ${Date.now()}`;
		const importResult = await importChats(api, oxideChat(exportTitle, [
			{role: 'user', content: userContent},
			{role: 'assistant', content: 'A reply to remember.'},
		]));
		const exportChatId = importResult.chat_ids[0];
		const openChat = await api.post('/api/v1/chats', {title: openTitle});
		try {
			await page.goto(`/chats/${openChat.id}`);
			await expect(page).toHaveURL(new RegExp(`/chats/${openChat.id}$`));

			await sidebarChat(page, exportTitle).click({button: 'right'});
			const jsonDownloadPromise = page.waitForEvent('download');
			await page.getByTestId('chat-export-json').click();
			const jsonDownload = await jsonDownloadPromise;
			expect(jsonDownload.suggestedFilename()).toMatch(/\.json$/);
			const jsonPath = await jsonDownload.path();
			const jsonContent = readFileSync(jsonPath!, 'utf-8');
			expect(jsonContent).toContain(userContent);
			expect(jsonContent).toContain(exportTitle);
			await expect(page).toHaveURL(new RegExp(`/chats/${openChat.id}$`));

			await sidebarChat(page, exportTitle).click({button: 'right'});
			const mdDownloadPromise = page.waitForEvent('download');
			await page.getByTestId('chat-export-markdown').click();
			const mdDownload = await mdDownloadPromise;
			expect(mdDownload.suggestedFilename()).toMatch(/\.md$/);
			const mdPath = await mdDownload.path();
			const mdContent = readFileSync(mdPath!, 'utf-8');
			expect(mdContent).toContain(userContent);
			expect(mdContent).toContain(exportTitle);
			await expect(page).toHaveURL(new RegExp(`/chats/${openChat.id}$`));
		} finally {
			await api.delete(`/api/v1/chats/${exportChatId}`).catch(() => {});
			await api.delete(`/api/v1/chats/${openChat.id}`).catch(() => {});
		}
	});

	test('prefix search finds a chat and highlights the matched word', async ({page, api}) => {
		const title = uniqueName('PrefixSearch');
		const importResult = await importChats(api, oxideChat(title, [
			{role: 'user', content: 'Tell me about quantum entanglement'},
			{role: 'assistant', content: 'Quantum entanglement links particle states.'},
		]));
		const importedId = importResult.chat_ids[0];
		try {
			await page.goto('/');
			const searchModal = await openSearch(page);
			await searchModal.getByTestId('chat-search-input').fill('entangle');

			const hit = searchModal.getByTestId('chat-search-result-item').filter({hasText: title});
			await expect(hit).toBeVisible();
			await expect(hit.locator('mark').first()).toBeVisible();
			await expect(hit.locator('mark').first()).toContainText('entangle');
		} finally {
			if (importedId) {
				await api.delete(`/api/v1/chats/${importedId}`).catch(() => {});
			}
		}
	});

	test('imports a file with one good and one malformed chat, showing one warning', async ({page, t, api}) => {
		const goodTitle = uniqueName('GoodImport');
		const badTitle = uniqueName('BadImport');
		const payload = JSON.stringify([
			oxideChat(goodTitle, [{role: 'user', content: 'A valid message'}]),
			{chat: {title: badTitle}, messages: 'not-an-array'},
		]);
		let importedId: string | null = null;
		try {
			await page.goto('/');
			await page.getByTestId('user-menu-trigger').click();
			await page.getByTestId('sidebar-import-chats').click();
			const importDialog = page.getByTestId('import-chats-dialog');
			await expect(importDialog).toBeVisible();

			await importDialog.getByTestId('import-chats-file-input').setInputFiles({
				name: 'mixed.json',
				mimeType: 'application/json',
				buffer: Buffer.from(payload, 'utf-8'),
			});
			await importDialog.getByTestId('import-chats-submit').click();

			const result = importDialog.getByTestId('import-chats-result');
			await expect(result).toBeVisible();
			await expect(result).toContainText(t('chat.import.success', {imported: 1}));
			await expect(result.locator('li')).toHaveCount(1);

			const listResponse = await api.get('/api/v1/chats?size=100');
			const imported = listResponse.items.find((c: any) => c.title === goodTitle);
			importedId = imported?.id ?? null;
			expect(importedId).toBeTruthy();
		} finally {
			if (importedId) {
				await api.delete(`/api/v1/chats/${importedId}`).catch(() => {});
			}
		}
	});
});
