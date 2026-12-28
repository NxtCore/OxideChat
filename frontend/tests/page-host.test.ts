import {expect, open, test} from 'nsh/test';

const runtime = (packages: boolean) => ({
	'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages}},
});

test('an installed page fails closed when oxide-host is missing', async () => {
	const app = await open('./page-host.fixture.tsx', {
		platform: 'linux',
		host: {params: {active: true}},
		modules: runtime(true),
	});
	await app.waitFor('id:result');
	expect(app.texts('id:result')[0]).toContain('oxide-host');
	expect(app.texts('id:result')[0]).not.toContain('ok:stored');
});

test('a development page keeps the JavaScript storage adapter', async () => {
	const app = await open('./page-host.fixture.tsx', {platform: 'linux', modules: runtime(false)});
	await app.waitFor('id:result');
	expect(app.texts('id:result')).toEqual(['ok:stored']);
});
