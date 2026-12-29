import {expect, open, test} from 'nsh/test';

function fixture() {
	return open('./session.fixture.tsx', {
		platform: 'android',
		clock: {time: 1_000_000},
		modules: {'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages: false}}},
		host: {handlers: {'shell.run': () => null}},
	});
}

test('logout clears credentials and private data even when the server stalls', async () => {
	const app = await fixture();
	await app.press('id:logout');
	await app.waitFor('text:waiting');
	await app.clock!.fastForward(5000);
	await app.waitFor('text:cleared');
	expect(app.texts('id:flushed')).toEqual(['purged']);
	expect(app.texts('id:status')).toEqual(['[false,"",null]']);
});

test('changing servers from the signed-out screen clears drafts and the workspace', async () => {
	const app = await fixture();
	await app.press('id:change');
	await app.waitUntil(() => app.host.calls().length === 1);
	expect(app.texts('id:status')).toEqual(['[false,"",null]']);
});

test('a stalled bootstrap has a deadline and the server can be changed immediately', async () => {
	const app = await fixture();
	await app.press('id:boot');
	await app.waitFor('text:waiting');
	expect(app.layout('id:change-server')).not.toBe(null);
	await app.clock!.fastForward(30_000);
	await app.waitFor('text:timed out');
});

test('the bootstrap deadline still applies after response headers arrive', async () => {
	const app = await fixture();
	await app.press('id:body');
	await app.waitFor('text:waiting');
	await app.clock!.fastForward(30_000);
	await app.waitFor('text:timed out');
});

test('server change waits for private deletions to be written', async () => {
	const app = await fixture();
	await app.press('id:storage');
	await app.press('id:change');
	await app.waitFor('text:purged');
	expect(app.host.calls()).toEqual([]);
	await app.clock!.fastForward(600_000);
	expect(app.texts('id:checks')).toEqual(['2']);
	await app.clock!.fastForward(600_000);
	expect(app.texts('id:checks')).toEqual(['3']);
	await app.press('id:storage');
	await app.press('id:change');
	await app.waitUntil(() => app.host.calls().length === 1);
});

test('opening a chat at startup times out even with a stalled response body', async () => {
	const app = await fixture();
	await app.press('id:chat');
	await app.waitFor('text:waiting');
	await app.clock!.fastForward(30_000);
	await app.waitFor('text:timed out');
});

test('finishing an update during sign-out cannot interrupt a server change', async () => {
	const app = await fixture();
	await app.press('id:install');
	await app.press('id:switch');
	await app.waitFor('text:waiting');
	await app.clock!.fastForward(100);
	expect(app.host.calls()).toEqual([]);
	await app.clock!.fastForward(5000);
	await app.waitFor('text:cleared');
	expect(app.host.calls()).toHaveLength(1);
});

test('a model lookup stops after an account switch during the initial page load', async () => {
	const app = await fixture();
	await app.press('id:lookup');
	await app.waitFor('text:["/api/v1/models?size=100"]');
});

test('an update waits for ordinary sign-out to clear credentials and drafts', async () => {
	const app = await fixture();
	await app.press('id:install');
	await app.press('id:logout');
	await app.waitFor('text:waiting');
	await app.press('id:finish-install');
	await app.clock!.fastForward(100);
	expect(app.host.calls()).toEqual([]);
	await app.clock!.fastForward(5000);
	await app.waitFor('text:cleared');
	expect(app.texts('id:flushed')).toEqual(['purged']);
	expect(app.host.calls()).toHaveLength(1);
});

test('a provider refresh does not join the request for the invalidated cache', async () => {
	const app = await fixture();
	await app.press('id:options');
	await app.waitFor('text:after');
});

test('automatic updates retry after sign-out cleanup reaches storage', async () => {
	const app = await fixture();
	await app.press('id:storage');
	await app.press('id:offer');
	await app.clock!.fastForward(600_000);
	await app.press('id:logout');
	await app.waitFor('text:waiting');
	await app.press('id:finish-install');
	await app.clock!.fastForward(5000);
	await app.waitFor('text:cleared');
	await app.waitFor('text:failed');
	expect(app.texts('id:flushed')).toEqual(['purged']);
	expect(app.host.calls()).toEqual([]);
	await app.press('id:storage');
	await app.clock!.fastForward(600_000);
	await app.waitUntil(() => app.host.calls().length === 1);
});
