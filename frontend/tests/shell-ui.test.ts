import {expect, open, test} from 'nsh/test';
import {shellText} from '../lib/shell-text';
import {activeConnection} from './shell-mock';

test('the real connect screen reports a native check error and accepts another attempt', async () => {
	const app = await open('./shell-ui.fixture.tsx', {
		platform: 'android',
		host: {params: {checkError: 'damaged'}, handlers: {'shell.run': () => null}},
	});

	expect(app.enabled('id:shell-connect')).toBe(false);
	await app.type('id:shell-address', 'new.example.com');
	expect(app.enabled('id:shell-connect')).toBe(true);
	await app.press('id:shell-connect');
	await app.waitFor('id:shell-error');
	expect(app.texts('id:shell-error')).toEqual([shellText('damaged')]);
	expect(app.enabled('id:shell-connect')).toBe(true);
	expect(app.host.calls()).toEqual([]);
	expect(app.storage().shell).toBeUndefined();
});

test('an installed connect screen reloads exactly once after restoration', async () => {
	const app = await open('./shell-ui.fixture.tsx', {
		platform: 'android',
		host: {params: {connection: activeConnection, verifyResult: 'restored'}, handlers: {'shell.run': () => null}},
	});

	await app.wait(20);
	expect(app.host.calls().map(call => call.data)).toEqual([null]);
	expect(app.shows('id:shell-error')).toBe(false);
});

test('a failed restoration reload shows an error without retrying', async () => {
	const app = await open('./shell-ui.fixture.tsx', {
		platform: 'android',
		host: {
			params: {connection: activeConnection, verifyResult: 'restored'},
			handlers: {
				'shell.run': () => {
					throw new Error('restart failed');
				},
			},
		},
	});

	await app.waitFor('id:shell-error');
	await app.wait(20);
	expect(app.texts('id:shell-error')).toEqual([shellText('failed')]);
	expect(app.host.calls().map(call => call.data)).toEqual([null]);
	expect(app.enabled('id:shell-connect')).toBe(true);
});

test('other verification statuses do not reload the installed connect screen', async () => {
	const app = await open('./shell-ui.fixture.tsx', {
		platform: 'android',
		host: {params: {connection: activeConnection, verifyResult: 'failed'}, handlers: {'shell.run': () => null}},
	});

	expect(app.host.calls()).toEqual([]);
	expect(app.texts('id:shell-error')).toEqual([shellText('refused')]);
});

test('the real connect screen installs through Updates and reloads without a payload', async () => {
	const app = await open('./shell-ui.fixture.tsx', {
		platform: 'android',
		host: {params: {}, handlers: {'shell.run': () => null}},
	});

	await app.type('id:shell-address', 'new.example.com');
	await app.press('id:shell-connect');
	await app.waitUntil(() => app.host.calls().length === 1);
	expect(app.host.calls().map(call => call.data)).toEqual([null]);
	expect(app.shows('id:shell-error')).toBe(false);
	expect(app.enabled('id:shell-connect')).toBe(true);
	expect(app.storage().shell).toBeUndefined();
});

test('iOS shows the next-launch instruction after installing without an Android handler', async () => {
	const app = await open('./shell-ui.fixture.tsx', {platform: 'ios', host: {params: {}}});
	await app.type('id:shell-address', 'new.example.com');
	await app.press('id:shell-connect');
	await app.waitFor('id:shell-reopen');
	expect(app.texts('id:shell-reopen')).toEqual([shellText('reopen')]);
	expect(app.shows('id:shell-connect')).toBe(false);
	expect(app.host.calls()).toEqual([]);
});

test('iOS restoration goes straight to the next-launch instruction', async () => {
	const app = await open('./shell-ui.fixture.tsx', {
		platform: 'ios',
		host: {params: {connection: activeConnection, verifyResult: 'restored'}},
	});
	await app.waitFor('id:shell-reopen');
	expect(app.shows('id:shell-error')).toBe(false);
	expect(app.host.calls()).toEqual([]);
});
