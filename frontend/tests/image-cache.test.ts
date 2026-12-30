import {afterEach, beforeEach, expect, test} from 'bun:test';
import {clearInflight} from '../../legacy/utils/inflight';
import {clearImageCache, imageBlob} from '../lib/image-cache';

const realFetch = globalThis.fetch;
const {signal} = new AbortController();
let requests: string[] = [];
let size = 10;

beforeEach(() => {
	clearInflight();
	requests = [];
	size = 10;
	globalThis.fetch = (async (src: string) => {
		requests.push(src);
		return new Response(new Uint8Array(size), {status: src.endsWith('missing') ? 404 : 200});
	}) as typeof fetch;
});
afterEach(() => void (globalThis.fetch = realFetch));

test('a picture is loaded once per session', async () => {
	await imageBlob('/a', signal);
	expect((await imageBlob('/a', signal)).size).toBe(10);
	expect(requests).toEqual(['/a']);
	clearInflight();
	await imageBlob('/a', signal);
	expect(requests).toEqual(['/a', '/a']);
});

test('reset releases cached pictures immediately even without an epoch change', async () => {
	const old = await imageBlob('/a', signal);
	clearImageCache();
	expect(await imageBlob('/a', signal)).not.toBe(old);
});

test('the oldest pictures make room for new ones', async () => {
	size = 5 * 1024 * 1024;
	for (const src of ['/1', '/2', '/3', '/4', '/5']) await imageBlob(src, signal);
	requests = [];
	await imageBlob('/5', signal);
	await imageBlob('/1', signal);
	expect(requests).toEqual(['/1']);
});

test('errors are not kept', async () => {
	await expect(imageBlob('/missing', signal)).rejects.toThrow('HTTP 404');
	await expect(imageBlob('/missing', signal)).rejects.toThrow('HTTP 404');
	expect(requests).toHaveLength(2);
});

test('concurrent consumers share a download and can cancel independently', async () => {
	const first = new AbortController();
	const cancelled = imageBlob('/a', first.signal);
	const others = Array.from({length: 39}, () => imageBlob('/a', signal));
	first.abort();
	await expect(cancelled).rejects.toThrow('Aborted');
	const blobs = await Promise.all(others);
	expect(new Set(blobs).size).toBe(1);
	expect(requests).toEqual(['/a']);
});

test('a late response cannot be returned or cached after the session ends', async () => {
	const old = Promise.withResolvers<Response>();
	const normal = globalThis.fetch;
	globalThis.fetch = (() => old.promise) as typeof fetch;
	const previous = imageBlob('/a', signal);
	clearInflight();
	globalThis.fetch = normal;
	const fresh = imageBlob('/a', signal);
	old.resolve(new Response('old'));
	await expect(previous).rejects.toThrow('Aborted');
	expect((await fresh).size).toBe(10);
	expect((await imageBlob('/a', signal)).size).toBe(10);
	expect(requests).toEqual(['/a']);
});

test('the last cancellation releases the pending request for a retry', async () => {
	const normal = globalThis.fetch;
	let stopped = false;
	globalThis.fetch = ((_url, init) => new Promise((_resolve, reject) => {
		init?.signal?.addEventListener('abort', () => {
			stopped = true;
			reject(new Error('cancelled'));
		});
	})) as typeof fetch;
	const controller = new AbortController();
	const previous = imageBlob('/a', controller.signal);
	controller.abort();
	expect(stopped).toBe(true);
	globalThis.fetch = normal;
	await expect(previous).rejects.toThrow('Aborted');
	expect((await imageBlob('/a', signal)).size).toBe(10);
});
