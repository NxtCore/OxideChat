import {afterEach, beforeEach, expect, test} from 'bun:test';
import {clearInflight} from '../../legacy/utils/inflight';
import {imageBlob} from '../lib/image-cache';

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
