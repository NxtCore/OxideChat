import {expect, open, test} from 'nsh/test';
import type {MockTransportOptions} from './host-transport-mock';

function base64(s: string): string {
	return btoa(s);
}

async function openFixture(params: MockTransportOptions = {}) {
	return open('./host-transport.fixture.tsx', {
		host: {params: params as Record<string, unknown>},
	});
}

test('data: and blob: URLs go to the fallback, HTTP(S) goes to the native transport', async () => {
	const app = await openFixture();

	await app.press('id:fetch-data');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('200:fallback');

	await app.press('id:fetch-blob');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('200:fallback');

	await app.press('id:fallback-count');
	expect(app.texts('id:result')[0]).toBe('2');
});

test('an HTTP request reaches the native transport and returns its response', async () => {
	const app = await openFixture({
		chunks: [base64('{"ok":true}')],
		metaResponse: {
			status: 200,
			status_text: 'OK',
			headers: [['content-type', 'application/json']],
		},
	});

	await app.press('id:fetch');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('200:{"ok":true}');
});

test('a streaming response delivers chunks in order', async () => {
	const app = await openFixture({
		chunks: [base64('hello '), base64('world'), base64('!')],
	});

	await app.press('id:fetch-stream');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('hello world!');
});

test('clear bumps the epoch and a stale in-flight response is discarded', async () => {
	const app = await openFixture({deferMeta: true});

	await app.press('id:fetch');
	await app.wait(10);
	await app.press('id:clear');

	await app.waitFor('text:error');
	expect(app.texts('id:result')[0]).toContain('session cleared');
});

test('abort cancels the native request and the next read fails', async () => {
	const app = await openFixture({
		chunks: [base64('chunk')],
		deferReads: true,
	});

	await app.press('id:fetch-abort');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('aborted:AbortError');
	expect(app.texts('id:cancelled-count')[0]).not.toBe('0');
});

test('a foreign origin is refused by the native transport', async () => {
	const app = await openFixture({startError: 'transport: origin not allowed'});

	await app.press('id:fetch');
	await app.waitFor('text:error');
	expect(app.texts('id:result')[0]).toContain('origin not allowed');
});

test('a request stopped before its answer rejects with an AbortError', async () => {
	const app = await openFixture({deferMeta: true});

	await app.press('id:fetch-aborted');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('AbortError');
});

test('a local address is reached only after the user allowed it', async () => {
	const app = await openFixture({chunks: [base64('tools')]});

	await app.press('id:fetch-local-refused');
	await app.waitFor('text:error');
	expect(app.texts('id:result')[0]).toContain('local address not allowed');
	expect(app.texts('id:last-credentials')[0]).toBe('none');

	await app.press('id:fetch-local-allowed');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('200:tools');
	expect(app.texts('id:asked')[0]).toBe('http://nas.local:4000 http://localhost:3000 ');

	await app.press('id:fetch');
	await app.waitFor('text:ok');
	expect(app.texts('id:asked')[0]).not.toContain('chat.example.com');
});

for (const id of ['upload', 'upload-file']) {
	test(`a large body arrives as it was (${id})`, async () => {
		const app = await openFixture();
		await app.press(`id:${id}`);
		await app.waitUntil(() => app.texts('id:body-matches')[0] !== '');
		expect(app.texts('id:body-matches')[0]).toBe('true');
	});
}

test('credentials: omit is passed through to the native transport', async () => {
	const app = await openFixture();

	await app.press('id:fetch-omit');
	await app.waitFor('text:ok');
	expect(app.texts('id:last-credentials')[0]).toBe('omit');
});

test('204 responses have a null body', async () => {
	const app = await openFixture({
		metaResponse: {status: 204, status_text: 'No Content', headers: []},
	});

	await app.press('id:fetch-204');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('204:');
});

test('status_text from Rust maps to statusText on the Response', async () => {
	const app = await openFixture({
		metaResponse: {
			status: 404,
			status_text: 'Not Found',
			headers: [['content-type', 'text/plain']],
		},
		chunks: [base64('missing')],
	});

	await app.press('id:fetch');
	await app.waitFor('text:ok');
	expect(app.texts('id:result')[0]).toBe('404:missing');
});

test('a session reset during the local permission prompt prevents dispatch', async () => {
	const app = await openFixture();
	await app.press('id:fetch-local-stale');
	await app.waitFor('text:error');
	expect(app.texts('id:result')[0]).toContain('session cleared');
});

test('a session reset after a native read resolves discards its bytes', async () => {
	const app = await openFixture({chunks: [base64('private')], clearOnRead: true});
	await app.press('id:fetch-stream');
	await app.waitUntil(() => ['ok', 'error'].includes(app.texts('id:status')[0]));
	expect(app.texts('id:result')[0]).toContain('session cleared');
});

test('aborting a file upload stops reading the file after the first slice', async () => {
	const app = await openFixture();
	await app.press('id:abort-upload');
	await app.waitFor('text:AbortError');
	expect(app.texts('id:result')).toEqual(['1']);
});
