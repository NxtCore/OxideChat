import type {Frame, Page} from '@playwright/test';
import {test, expect} from './support/fixtures';
import {uniqueName} from './support/gateway';

const HTML = `<!DOCTYPE html>
<html>
<head><style>h1{color:rgb(255, 0, 0)}</style></head>
<body>
<h1>Not run</h1>
<button onclick="this.textContent='Clicked'">Click</button>
<script>
const result = {origin: self.origin};
try { result.parent = top.document.title; } catch { result.parent = 'refused'; }
try { result.storage = String(localStorage.length); } catch { result.storage = 'refused'; }
fetch('/api/v1/base').then(() => 'reached', () => 'refused').then(network => {
	document.querySelector('h1').textContent = JSON.stringify({...result, network});
});
</script>
</body>
</html>`;

async function previewFrame(page: Page): Promise<Frame> {
	await expect.poll(() => page.frames().length).toBe(2);
	return page.frames()[1]!;
}

async function expectSandboxed(frame: Frame) {
	const heading = frame.locator('h1');
	await expect(heading).toHaveText(JSON.stringify({origin: 'null', parent: 'refused', storage: 'refused', network: 'refused'}));
	await expect(heading).toHaveCSS('color', 'rgb(255, 0, 0)');
	await frame.getByRole('button').click();
	await expect(frame.getByRole('button')).toHaveText('Clicked');
}

test('an HTML preview runs its scripts without access to the app or the network', async ({page, t, api, context, allowErrors}) => {
	test.skip(process.env.E2E_WEB !== 'solid', 'The Nuxt app is frozen and has no preview page.');
	allowErrors(/Content.Security.Policy/i, /access control checks/i, /sandboxed/i, /cross-origin/i);
	const content = '```html\n' + HTML + '\n```';
	const id = (await api.post('/api/v1/chats/import', {chat: {title: uniqueName('Preview')}, messages: [{role: 'user', content: 'Hi'}, {role: 'assistant', content}]})).chat_ids[0];
	try {
		await page.goto(`/chats/${id}`);
		await page.locator('.code-block-preview-btn').click();
		await expectSandboxed(await previewFrame(page));

		const opened = context.waitForEvent('page');
		await page.getByRole('button', {name: t('chat.code_preview.open_in_tab')}).click();
		const tab = await opened;
		await expectSandboxed(await previewFrame(tab));
		expect(await tab.evaluate(() => window.opener)).toBeNull();
	} finally {
		await api.delete(`/api/v1/chats/${id}`);
	}
});
