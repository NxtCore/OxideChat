import {expect, open, test, type LayoutTreeNode} from 'nsh/test';

const mobile = () => open('./mobile.fixture.tsx', {platform: 'android', width: 390, height: 844});

function descendants(nodes: LayoutTreeNode[]): LayoutTreeNode[] {
	return nodes.flatMap(node => [node, ...descendants(node.children)]);
}

test('HTML code blocks have visible preview and copy icons', async () => {
	const app = await mobile();
	const code = descendants(app.layoutTree()).find(node => node.testID === 'code');
	const icons = descendants(code?.children ?? []).filter(node => node.type === 'image' && !node.hidden && !node.clipped);
	expect(icons.length).toBe(2);
	for (const icon of icons) {
		expect(icon.frame.width).toBeGreaterThan(0);
		expect(icon.frame.height).toBeGreaterThan(0);
	}
});

test('a chat selection dismisses the drawer after navigation', async () => {
	const app = await mobile();
	await app.press('id:drawer');
	await app.press('id:sidebar-chat');
	await app.waitUntil(() => app.texts().includes('/chats/abc'));
	await app.waitUntil(() => !app.layout('id:sidebar-chat'));
});

test('the refresh button reloads the active workspace from its first page', async () => {
	const app = await mobile();
	await app.press('id:drawer');
	await app.press('id:chat-list-refresh');
	expect(app.texts()).toContain('Fetched xyz');
});

test('pulling down in the drawer refreshes the same workspace', async () => {
	const app = await mobile();
	await app.press('id:drawer');
	await app.drag('id:chat-list-scroll', {x: 0, y: 150});
	expect(app.texts()).toContain('Fetched xyz');
});

test('submitting a message dismisses the keyboard', async () => {
	const app = await mobile();
	const input = 'label:chat.composer.placeholder_model';
	await app.type(input, 'abc');
	await app.submit(input);
	expect(app.texts()).toContain('abc');
	expect(app.texts()).toContain('dismissed 1');
});

test('a desktop send leaves keyboard focus alone', async () => {
	const app = await open('./mobile.fixture.tsx', {platform: 'windows', width: 1280, height: 800});
	const input = 'label:chat.composer.placeholder_model';
	await app.type(input, 'abc');
	await app.submit(input);
	expect(app.texts()).toContain('abc');
	expect(app.texts()).toContain('dismissed 0');
	expect(app.layout('id:chat-list-refresh')).toBe(null);
});

test('selecting a search result dismisses the model picker keyboard', async () => {
	const app = await mobile();
	await app.press('id:model-selector');
	await app.type('label:chat.model_selector.search_models', 'Pro');
	await app.waitFor('id:picker-model');
	await app.press('text:mock');
	await app.waitUntil(() => !app.layout('id:picker-model'));
	expect(app.texts()).toContain('dismissed 1');
});
