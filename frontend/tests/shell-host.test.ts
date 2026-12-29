import {expect, open, test, type App} from 'nsh/test';
import {
	activeConnection,
	activeHash,
	activeInterface,
	newHash,
	newInterface,
	server,
	type MockOptions,
} from './shell-mock';

const previous = {server: 'https://old.example.com', sha256: activeHash, servers: ['https://old.example.com']};

function openAndroid(params: MockOptions = {}) {
	return open('./shell-host.fixture.tsx', {
		platform: 'android',
		clock: {time: 1_000_000},
		host: {params: params as any, handlers: {'shell.run': () => null}},
	});
}

function openDesktop(params: MockOptions, restarts: string[]) {
	return open('./shell-host.fixture.tsx', {
		platform: 'linux',
		host: {params: params as any},
		modules: {'nsh/updater': {shellInfo: {nshVersion: '0.11.1', packages: true}}, 'nsh/desktop': {'Application.restart': () => restarts.push('restart')}},
	});
}

function log(app: App): string {
	return app.texts('id:log')[0] ?? '';
}

function saved(app: App) {
	return JSON.parse(app.texts('id:saved')[0] ?? 'null');
}

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>(done => {
		resolve = done;
	});
	return {promise, resolve};
}

test('a native check error stops before install or reload', async () => {
	const app = await openAndroid({checkError: 'outdated'});
	await app.press('id:connect');
	await app.waitFor('text:outdated');
	expect(log(app)).not.toContain('install:');
	expect(app.host.calls()).toEqual([]);
	expect(saved(app)).toBeNull();
	expect(app.storage().shell).toBeUndefined();
});

test('a malformed native check response fails closed before install', async () => {
	const app = await openAndroid({checkResponse: JSON.stringify({...newInterface, error: 'unknown'})});
	await app.press('id:connect');
	await app.waitFor('text:unsupported');
	expect(log(app)).not.toContain('install:');
	expect(app.host.calls()).toEqual([]);
});

test('a native install error preserves the previous connection and does not reload', async () => {
	const app = await openAndroid({connection: previous, installResult: 'damaged'});
	await app.press('id:connect');
	await app.waitFor('text:damaged');
	expect(log(app)).toContain(`install:${server}:${newHash}`);
	expect(log(app)).toContain('install:damaged');
	expect(app.host.calls()).toEqual([]);
	expect(saved(app)).toEqual(previous);
	expect(app.storage().shell).toBeUndefined();
});

test('a successful Android install reloads through shell.run without a payload', async () => {
	const app = await openAndroid();
	await app.press('id:connect');
	await app.waitUntil(() => app.texts('id:status')[0] === 'ok');
	expect(log(app)).toContain(`install:${server}:${newHash}`);
	expect(log(app)).toContain('install:ok');
	expect(app.host.calls().map(call => call.data)).toEqual([null]);
	expect(saved(app).sha256).toBe(newHash);
	expect(app.storage().shell).toBeUndefined();
});

test('disconnect during a native check prevents a late install', async () => {
	const app = await openAndroid({connection: previous, deferCheck: true});
	await app.press('id:connect');
	await app.waitUntil(() => log(app).includes('check:'));
	await app.press('id:disconnect');
	await app.waitFor('text:disconnected');
	await app.press('id:finish-check');
	await app.waitUntil(() => app.texts('id:status')[0] === 'ok');
	expect(log(app)).not.toContain('install:');
	expect(app.host.calls().map(call => call.data)).toEqual([null]);
	expect(saved(app).sha256).toBe('');
});

test('disconnect supersedes a pending native install and prevents its stale reload', async () => {
	const app = await openAndroid({connection: previous, deferInstall: true});
	await app.press('id:connect');
	await app.waitUntil(() => log(app).includes(`install:${server}:${newHash}`));
	await app.press('id:disconnect');
	await app.waitFor('text:disconnected');
	expect(saved(app).sha256).toBe('');
	await app.press('id:finish-install');
	await app.waitUntil(() => log(app).includes('install:stale'));
	await app.waitUntil(() => app.texts('id:status')[0] === 'ok');
	expect(app.host.calls().map(call => call.data)).toEqual([null]);
	expect(log(app).indexOf(`install:${server}:${newHash}`)).toBeLessThan(log(app).indexOf('disconnect:ok'));
	expect(saved(app).sha256).toBe('');
});

test('a failed native disconnect does not reload or clear the mock connection', async () => {
	const app = await openAndroid({connection: previous, disconnectResult: 'failed'});
	await app.press('id:disconnect');
	await app.waitFor('text:failed');
	expect(app.host.calls()).toEqual([]);
	expect(saved(app)).toEqual(previous);
});

test('A-B-A offers dismiss stale actions and never install the active package or duplicate a notice', async () => {
	const app = await openAndroid({connection: activeConnection, manifest: activeInterface});
	const clock = app.clock!;
	await app.press('id:follow');
	expect(app.texts('id:offers')).toEqual(['0']);
	await app.press('id:manifest-new');
	await clock.fastForward(600_000);
	expect(app.texts('id:offers')).toEqual(['1']);
	await app.press('id:manifest-active');
	await clock.fastForward(600_000);
	expect(app.texts('id:offers')).toEqual(['1']);
	expect(app.texts('id:dismissals')).toEqual(['1']);

	await app.press('id:accept-first');
	await app.wait(20);
	expect(log(app)).not.toContain('install:');
	expect(app.host.calls()).toEqual([]);
	await app.press('id:manifest-new');
	await clock.fastForward(600_000);
	expect(app.texts('id:offers')).toEqual(['2']);
	await clock.fastForward(600_000);
	expect(app.texts('id:offers')).toEqual(['2']);
});

test('a native stale result leaves the offer retryable without reloading', async () => {
	const app = await openAndroid({connection: activeConnection, manifest: activeInterface, installResult: 'stale'});
	const clock = app.clock!;
	await app.press('id:follow');
	await app.press('id:manifest-new');
	await clock.fastForward(600_000);
	expect(app.texts('id:offers')).toEqual(['1']);
	await app.press('id:accept-first');
	await app.waitUntil(() => log(app).includes('install:stale'));
	expect(app.host.calls()).toEqual([]);
	await clock.fastForward(600_000);
	expect(app.texts('id:offers')).toEqual(['2']);
});

test('a reload that finishes after A returns is recorded before A is offered again', async () => {
	const started = deferred();
	const finish = deferred();
	const app = await open('./shell-host.fixture.tsx', {
		platform: 'android',
		clock: {time: 1_000_000},
		host: {
			params: {connection: activeConnection, manifest: activeInterface} as any,
			handlers: {
				'shell.run': async () => {
					started.resolve();
					await finish.promise;
				},
			},
		},
	});
	const clock = app.clock!;
	let now = 1_000_000;
	const check = async () => {
		now += 600_000;
		clock.setSystemTime(now);
		await app.setLifecycle('inactive');
		await app.setLifecycle('active');
	};

	await app.press('id:follow');
	await app.press('id:manifest-new');
	await check();
	expect(app.texts('id:offers')).toEqual(['1']);
	await app.press('id:accept-first');
	await started.promise;
	await app.press('id:manifest-active');
	await check();
	expect(app.texts('id:offers')).toEqual(['1']);
	expect(app.texts('id:dismissals')).toEqual(['1']);

	finish.resolve();
	await app.wait(20);
	await check();
	expect(app.texts('id:offers')).toEqual(['2']);
	expect(app.host.calls()).toHaveLength(1);
	expect(saved(app).sha256).toBe(newHash);
});

test('an interface that failed its trial is offered, not installed again', async () => {
	const restarts: string[] = [];
	const app = await openDesktop({connection: {...activeConnection, failed: newHash}, manifest: newInterface, verifyResult: 'ok'}, restarts);
	await app.press('id:verify-follow');
	await app.waitFor('text:verified');
	await app.waitUntil(() => app.texts('id:offers')[0] === '1');
	expect(log(app)).toContain('verify:ok');
	expect(log(app)).not.toContain('install:');
	expect(restarts).toEqual([]);
	expect(app.host.calls()).toEqual([]);
});

test('a later interface is installed at once although an earlier one failed', async () => {
	const restarts: string[] = [];
	const app = await openDesktop({connection: {...activeConnection, failed: 'c'.repeat(64)}, manifest: newInterface, verifyResult: 'ok'}, restarts);
	await app.press('id:verify-follow');
	await app.waitUntil(() => restarts.length === 1);
	expect(log(app)).toContain('install:ok');
	expect(app.texts('id:offers')).toEqual(['0']);
	expect(saved(app).sha256).toBe(newHash);
});

test('a successful desktop install restarts only after the native host answers', async () => {
	const restarts: string[] = [];
	const app = await openDesktop({}, restarts);
	await app.press('id:connect');
	await app.waitUntil(() => app.texts('id:status')[0] === 'ok');
	expect(log(app)).toContain('install:ok');
	expect(restarts).toEqual(['restart']);
	expect(saved(app).sha256).toBe(newHash);
	expect(app.host.calls()).toEqual([]);
});

test('a rollback during a slow installation restores the active interface before restarting', async () => {
	const app = await openAndroid({connection: activeConnection, manifest: activeInterface, deferInstall: true});
	await app.press('id:follow');
	await app.press('id:manifest-new');
	await app.clock!.fastForward(600_000);
	await app.press('id:accept-first');
	await app.waitUntil(() => log(app).includes(`install:${server}:${newHash}`));
	await app.press('id:manifest-active');
	await app.clock!.fastForward(600_000);
	await app.press('id:finish-install');
	await app.waitUntil(() => app.host.calls().length === 1);
	expect(saved(app).sha256).toBe(activeHash);
	expect(log(app)).toContain(`install:${server}:${activeHash}`);
});

for (const verifyResult of ['empty', 'failed'] as const) {
	test(`an orphaned package returns to the installed shell after ${verifyResult} verification`, async () => {
		const restarts: string[] = [];
		const app = await openDesktop({connection: null, verifyResult}, restarts);
		await app.press('id:verify-follow');
		await app.waitFor('text:restarting');
		expect(log(app)).toContain('disconnect:ok');
		expect(restarts).toEqual(['restart']);
	});
}

test('a saved digest cannot override failed verification', async () => {
	const restarts: string[] = [];
	const app = await openDesktop({connection: activeConnection, manifest: activeInterface, verifyResult: 'failed'}, restarts);
	await app.press('id:verify-follow');
	await app.waitUntil(() => app.texts('id:status')[0] !== 'verifying');
	expect(app.texts('id:status')).toEqual(['restarting']);
	expect(log(app)).not.toContain('check:');
	expect(restarts).toEqual(['restart']);
});

test('iOS leaves a staged update alone until the next launch', async () => {
	const app = await open('./shell-host.fixture.tsx', {
		platform: 'ios',
		clock: {time: 1_000_000},
		host: {params: {connection: activeConnection, manifest: newInterface}},
	});
	await app.press('id:follow');
	await app.waitUntil(() => saved(app).sha256 === newHash);
	await app.press('id:manifest-active');
	await app.clock!.fastForward(600_000);
	expect(log(app).split('check:')).toHaveLength(2);
	expect(saved(app).sha256).toBe(newHash);
	expect(app.host.calls()).toEqual([]);
});

test('iOS disconnect clears the connection without requiring a host reload handler', async () => {
	const app = await open('./shell-host.fixture.tsx', {platform: 'ios', host: {params: {connection: activeConnection}}});
	await app.press('id:disconnect');
	await app.waitFor('text:disconnected');
	expect(saved(app).sha256).toBe('');
	expect(app.host.calls()).toEqual([]);
});
