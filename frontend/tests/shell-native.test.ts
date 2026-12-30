import {expect, open, test} from 'nsh/test';
import {activeConnection} from './shell-mock';

const runtime = (packages: boolean) => ({
	'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages}},
});

test('development without the Rust host has no connection and an empty verification', async () => {
	const app = await open('./shell-native.fixture.tsx', {platform: 'linux', modules: runtime(false)});
	expect(JSON.parse(app.texts('id:status')[0])).toEqual({saved: null, verification: 'empty'});
});

test('an injected Updates mock preserves synchronous contract methods in package mode', async () => {
	const app = await open('./shell-native.fixture.tsx', {
		platform: 'linux',
		host: {params: {mock: true}},
		modules: runtime(true),
	});
	expect(JSON.parse(app.texts('id:status')[0])).toEqual({saved: activeConnection, verification: 'ok'});
});

test('the real signed main entry fails closed when oxide-host is missing', async () => {
	await expect(open('./shell-main.fixture.tsx', {platform: 'linux', modules: runtime(true)})).rejects.toThrow('oxide-host');
});

test('the real main entry still loads in development without oxide-host', async () => {
	const app = await open('./shell-main.fixture.tsx', {
		platform: 'linux',
		modules: runtime(false),
		network: {'*': {status: 500, body: {}}},
		host: {handlers: {'shell.run': () => null}},
	});
	await app.waitFor('id:main-status');
	expect(app.texts('id:main-status')).toEqual(['main loaded']);
});
