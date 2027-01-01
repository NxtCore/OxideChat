import {chromium, expect, webkit, type Browser, type BrowserType, type Page} from '@playwright/test';
import {mkdtemp, readdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';

const upstream = process.env.UPSTREAM ?? 'http://localhost:3100';
const admin = {email: 'admin@spike.test', username: 'spikeadmin', password: 'Spike-Admin-Passw0rd!'};
const root = import.meta.dir;
setTimeout(() => {
	console.error('The self-test took longer than 60 seconds');
	process.exit(1);
}, 60_000).unref();
const resultsDir = await mkdtemp(path.join(tmpdir(), 'office-spike-'));

const provider = Bun.serve({
	port: 0,
	async fetch(request) {
		if (new URL(request.url).pathname.endsWith('/models')) return Response.json({object: 'list', data: [{id: 'spike-model', object: 'model', owned_by: 'spike'}]});
		const {stream} = (await request.json()) as {stream?: boolean};
		const base = {id: 'spike', created: 1, model: 'spike-model'};
		if (!stream) return Response.json({...base, object: 'chat.completion', choices: [{index: 0, finish_reason: 'stop', message: {role: 'assistant', content: 'Title'}}], usage: {prompt_tokens: 1, completion_tokens: 1, total_tokens: 2}});
		const encoder = new TextEncoder();
		return new Response(
			new ReadableStream({
				async start(controller) {
					const send = (value: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(value)}\n\n`));
					for (let word = 1; word <= 20; word++) {
						send({...base, object: 'chat.completion.chunk', choices: [{index: 0, delta: {content: `${word}\n`}, finish_reason: null}]});
						await Bun.sleep(40);
					}
					send({...base, object: 'chat.completion.chunk', choices: [{index: 0, delta: {}, finish_reason: 'stop'}], usage: {prompt_tokens: 5, completion_tokens: 20, total_tokens: 25}});
					controller.enqueue(encoder.encode('data: [DONE]\n\n'));
					controller.close();
				},
			}),
			{headers: {'Content-Type': 'text/event-stream'}},
		);
	},
});
const officeJs = Bun.serve({port: 0, fetch: () => new Response(Bun.file(path.join(root, 'selftest/fake-office.js')))});

const providerName = `Spike ${Date.now()}`;

async function seed(): Promise<void> {
	const call = async (url: string, body?: unknown, cookie = '') => {
		const response = await fetch(upstream + url, {method: body === undefined ? 'GET' : 'POST', headers: {'Content-Type': 'application/json', cookie}, body: body === undefined ? undefined : JSON.stringify(body)});
		if (!response.ok) throw new Error(`${url}: ${response.status} ${await response.text()}`);
		return response;
	};
	const setup = await fetch(`${upstream}/api/v1/auth/setup`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(admin)});
	console.log(`[seed] first-run setup ${setup.status}`);
	const login = await call('/api/v1/auth/login', {email: admin.email, password: admin.password});
	const cookie = login.headers.get('set-cookie')!.split(';')[0]!;
	const created = (await (await call('/api/v1/admin/providers', {kind: 'OPENAI_COMPAT', name: providerName, base_url: `http://127.0.0.1:${provider.port}`, api_key: 'spike'}, cookie)).json()) as {id: string};
	await call(`/api/v1/admin/providers/${created.id}/sync`, {}, cookie);
}

function startServer(port: number, frameAncestors: string) {
	return Bun.spawn(['bun', 'server.ts'], {
		cwd: root,
		stdout: 'pipe',
		stderr: 'inherit',
		env: {...process.env, PORT: String(port), PUBLIC_ORIGIN: `http://localhost:${port}`, UPSTREAM: upstream, OFFICE_JS: `http://localhost:${officeJs.port}/office.js`, FRAME_ANCESTORS: frameAncestors, RESULTS_DIR: resultsDir},
	});
}

async function ready(port: number): Promise<void> {
	for (let attempt = 0; attempt < 100; attempt++) {
		if (await fetch(`http://localhost:${port}/office/manifest.xml`).then(response => response.ok, () => false)) return;
		await Bun.sleep(100);
	}
	throw new Error(`The test server on port ${port} did not start`);
}

async function drive(browserType: BrowserType, port: number): Promise<void> {
	const name = browserType.name();
	const word = Bun.serve({
		port: 0,
		fetch: request => {
			const target = new URL(request.url).searchParams.get('target');
			return new Response(`<!doctype html><title>Word</title><iframe id="pane" src="${target}" width="400" height="900"></iframe>`, {headers: {'Content-Type': 'text/html'}});
		},
	});
	const frameAncestor = `http://127.0.0.1:${word.port}`;
	const server = startServer(port, frameAncestor);
	const closed = startServer(port + 1, 'https://*.officeapps.live.com');
	let browser: Browser | undefined;
	try {
		browser = await browserType.launch({executablePath: browserType === webkit ? process.env.WEBKIT_PATH : undefined});
		await Promise.all([ready(port), ready(port + 1)]);
		const context = await browser.newContext();
		context.setDefaultTimeout(8_000);
		const page = await context.newPage();
		const open = (target: string) => page.goto(`${frameAncestor}/?target=${encodeURIComponent(target)}`);
		const frame = page.frameLocator('#pane');

		await open(`http://localhost:${port + 1}/office/word.html`);
		await expect(frame.locator('#steps')).toHaveCount(0);
		await open(`http://localhost:${port}/`);
		await page.waitForTimeout(500);
		await expect(frame.locator('#app, #email, input')).toHaveCount(0);

		await open(`http://localhost:${port}/office/word.html`);
		await expect(frame.locator('#status')).toHaveText('Ready.');
		await frame.locator('#run-environment').click();
		await expect(frame.locator('#result-app-refuses-framing')).toHaveClass('pass');
		await expect(frame.locator('#result-window-parent')).toContainText('throws SecurityError');
		await expect(frame.locator('#result-history-after-office-js')).toContainText('"pushState":"object"');
		await expect(frame.locator('#result-history-restored')).toHaveClass('pass');

		const popup = page.waitForEvent('popup');
		await frame.locator('#sign-in').click();
		await logIn(await popup);
		await expect(frame.locator('#result-token')).toHaveClass('pass');
		await expect(frame.locator('#model option')).not.toHaveCount(0);

		await frame.locator('#model').selectOption({value: `${providerName.toLowerCase()}/spike-model`});
		await frame.locator('#run-stream').click();
		await expect(frame.locator('#result-stream')).toHaveClass('pass', {timeout: 15_000});

		await frame.locator('#run-edits').click();
		await expect(frame.locator('#result-leave-one-change')).toHaveClass('pass');
		await expect(frame.locator('#results .skip')).toHaveCount(0);
		await expect(frame.locator('#result-tracked-edit-long')).toContainText('"lastRangeHasMark":true');
		await frame.locator('#run-edits').click();
		await expect(frame.locator('#result-edit-document')).toHaveClass('skip');
		await expect(frame.locator('#result-search-length')).toContainText('"300":"SearchStringInvalidOrTooLong"');
		await expect(frame.locator('#results .fail')).toHaveCount(0);

		await frame.locator('#save').click();
		await expect(frame.locator('#status')).toContainText('Saved as');

		await open(`http://localhost:${port}/office/word.html`);
		await expect(frame.locator('#result-still-signed-in')).toHaveClass('pass');
		await frame.locator('#run-environment').click();
		await expect(frame.locator('#result-cookie-in-pane')).toContainText('Signed in, but');
		await expect(frame.locator('#result-csp-violations')).toHaveClass('pass');
		console.log(`[${name}] pass`);
	} catch (error) {
		console.error(`[${name}] results so far:`, await browser?.contexts()[0]?.pages()[0]?.frameLocator('#pane').locator('#results li').allTextContents().catch(() => []));
		throw error;
	} finally {
		await browser?.close();
		server.kill();
		closed.kill();
		word.stop(true);
	}
}

async function logIn(popup: Page): Promise<void> {
	await popup.locator('#email').fill(admin.email);
	await popup.locator('#password').fill(admin.password);
	await popup.locator('#password').press('Enter');
}

await seed();
const runs = await Promise.allSettled([drive(chromium, 3210), drive(webkit, 3220)]);
for (const file of await readdir(resultsDir)) {
	const report = (await Bun.file(path.join(resultsDir, file)).json()) as {results: {id: string; status: string; detail: unknown}[]};
	console.log(report.results.map(result => `${result.status} ${result.id} ${JSON.stringify(result.detail)}`.slice(0, 200)).join('\n'));
	break;
}
await rm(resultsDir, {recursive: true});
provider.stop(true);
officeJs.stop(true);
const failed = runs.filter(run => run.status === 'rejected');
for (const run of failed) console.error(run.reason);
process.exit(failed.length ? 1 : 0);
