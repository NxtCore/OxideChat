import {expect, open, test} from 'nsh/test';

const previous = {server: 'https://old.example.com', sha256: 'oldhash', servers: ['https://old.example.com']};

const mocks = {
	network: {
		'GET https://new.example.com/app/interface.json': {
			body: {version: '1.0.0', runtime: '1.0.0', sha256: '6d7a1b79071879a34fd36db44dc600fc2c9d3f0e17c30853967e853fe5f34410'},
		},
		'GET https://new.example.com/app/interface.nshpkg': {
			body: 'packagedata',
		},
	},
	modules: {
		'nsh/updater': {
			shellInfo: {nshVersion: '1.0.0', packages: true},
		},
	},
};

test('a damaged package never reaches the host or changes the connection', async () => {
	const app = await open('./shell-host.fixture.tsx', {
		platform: 'android',
		storage: {shell: JSON.stringify(previous)},
		network: {...mocks.network, 'GET https://new.example.com/app/interface.nshpkg': {body: 'truncated'}},
		modules: mocks.modules,
	});

	await app.press('id:connect');
	await app.waitFor('text:damaged');
	expect(app.host.calls()).toEqual([]);
	expect(JSON.parse(app.storage().shell)).toEqual(previous);
});

test('an incompatible runtime stops before staging and reports outdated', async () => {
	const app = await open('./shell-host.fixture.tsx', {
		platform: 'android',
		network: mocks.network,
		modules: {'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages: true}}},
	});

	await app.press('id:connect');
	await app.waitFor('text:outdated');
	expect(app.host.calls()).toEqual([]);
	expect(app.storage().shell).toBeUndefined();
});

test('Android host failure during staging restores the previous connection', async () => {
	const app = await open('./shell-host.fixture.tsx', {
		platform: 'android',
		storage: {shell: JSON.stringify(previous)},
		host: {
			handlers: {
				'shell.run': () => {
					throw new Error('staging failed');
				},
			},
		},
		network: mocks.network,
		modules: mocks.modules,
	});

	await app.press('id:connect');
	await app.waitFor('text:staging failed');

	const stored = app.storage().shell;
	expect(app.host.calls().map(call => call.name)).toEqual(['shell.run']);
	expect(JSON.parse(stored)).toEqual(previous);
});

test('Android host failure during staging with no prior connection clears storage', async () => {
	const app = await open('./shell-host.fixture.tsx', {
		platform: 'android',
		host: {
			handlers: {
				'shell.run': () => {
					throw new Error('staging failed');
				},
			},
		},
		network: mocks.network,
		modules: mocks.modules,
	});

	await app.press('id:connect');
	await app.waitFor('text:staging failed');

	expect(app.host.calls().map(call => call.name)).toEqual(['shell.run']);
	expect(app.storage().shell).toBeUndefined();
});
