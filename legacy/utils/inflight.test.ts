import {describe, expect, it} from 'bun:test';
import {clearInflight, guardFetch, sessionAbortController, sessionEpoch, StaleResponseError} from './inflight';

describe('guardFetch', () => {
	it('passes through resolved responses in the same session', async () => {
		const fetch = guardFetch(async (_path: string) => ({data: 'ok'}));
		const result = await fetch('/api/test');
		expect(result).toEqual({data: 'ok'});
	});

	it('passes through rejected errors in the same session', async () => {
		const fetch = guardFetch(async (_path: string) => {
			throw new Error('network error');
		});
		await expect(fetch('/api/test')).rejects.toThrow('network error');
	});

	it('rejects resolved responses after clearInflight', async () => {
		let resolve: (value: any) => void;
		const fetch = guardFetch(
			(_path: string) =>
				new Promise(resolvePromise => {
					resolve = resolvePromise;
				})
		);
		const promise = fetch('/api/test');
		clearInflight();
		resolve!({data: 'stale'});
		await expect(promise).rejects.toThrow(StaleResponseError);
	});

	it('rejects rejected responses after clearInflight', async () => {
		let reject: (error: any) => void;
		const fetch = guardFetch(
			(_path: string) =>
				new Promise((_, rejectPromise) => {
					reject = rejectPromise;
				})
		);
		const promise = fetch('/api/test');
		clearInflight();
		reject!(new Error('original error'));
		await expect(promise).rejects.toThrow(StaleResponseError);
	});

	it('allows requests started after clearInflight', async () => {
		clearInflight();
		const fetch = guardFetch(async (_path: string) => ({data: 'fresh'}));
		const result = await fetch('/api/test');
		expect(result).toEqual({data: 'fresh'});
	});

	it('preserves the create method and guards its result', async () => {
		const baseFetch = Object.assign(
			async (path: string) => ({path}),
			{
				create: (defaults: any) => async (path: string) => ({path, defaults}),
			}
		);
		const fetch = guardFetch(baseFetch);
		expect(typeof (fetch as any).create).toBe('function');
		const created = (fetch as any).create({baseURL: '/api'});
		const result = await created('/test');
		expect(result).toEqual({path: '/test', defaults: {baseURL: '/api'}});
	});

	it('guards responses from created fetches after clearInflight', async () => {
		let resolve: (value: any) => void;
		const baseFetch = Object.assign(
			async () => ({}),
			{
				create: () => () =>
					new Promise(resolvePromise => {
						resolve = resolvePromise;
					}),
			}
		);
		const fetch = guardFetch(baseFetch);
		const created = (fetch as any).create({});
		const promise = created('/test');
		clearInflight();
		resolve!({data: 'stale'});
		await expect(promise).rejects.toThrow(StaleResponseError);
	});

	it('sessionEpoch increments on clearInflight', () => {
		const before = sessionEpoch();
		clearInflight();
		expect(sessionEpoch()).toBe(before + 1);
	});
});

describe('sessionAbortController', () => {
	it('aborts a pending controller when the session resets', () => {
		const controller = sessionAbortController();
		expect(controller.signal.aborted).toBe(false);
		clearInflight();
		expect(controller.signal.aborted).toBe(true);
	});

	it('rejects a pending raw request bound to the session on reset', async () => {
		const controller = sessionAbortController();
		const request = new Promise((_, reject) => {
			controller.signal.addEventListener('abort', () => reject(new Error('Aborted')), {once: true});
		});
		clearInflight();
		await expect(request).rejects.toThrow('Aborted');
	});

	it('leaves a controller the caller already aborted out of the next reset', () => {
		const controller = sessionAbortController();
		let abortEvents = 0;
		controller.signal.addEventListener('abort', () => abortEvents++);
		controller.abort();
		expect(abortEvents).toBe(1);
		clearInflight();
		expect(abortEvents).toBe(1);
		expect(controller.signal.aborted).toBe(true);
	});

	it('does not abort controllers created after the reset', () => {
		clearInflight();
		const controller = sessionAbortController();
		expect(controller.signal.aborted).toBe(false);
		controller.abort();
	});
});

it('runs cache and error hooks only for the session that sent the request', async () => {
	const events: string[] = [];
	const hooks = {
		success: (path: string | {url: string}, method?: string) => events.push(method + ' ' + path),
		failure: () => events.push('failed'),
	};
	const fetch = guardFetch(async (path: string, _options: {method: string}) => {
		if (path === '/failed') throw new Error('offline');
	}, hooks);
	const write = fetch('/providers', {method: 'POST'});
	const failure = fetch('/failed', {method: 'GET'});
	clearInflight();
	for (const result of await Promise.allSettled([write, failure])) {
		expect(result).toMatchObject({status: 'rejected', reason: expect.any(StaleResponseError)});
	}
	expect(events).toEqual([]);
	await fetch('/providers', {method: 'POST'});
	await expect(fetch('/failed', {method: 'GET'})).rejects.toThrow('offline');
	expect(events).toEqual(['POST /providers', 'failed']);
});

it('passes the effective method of a created fetch to cache invalidation', async () => {
	const methods: (string | undefined)[] = [];
	const raw = Object.assign(async () => {}, {
		create: (_defaults: {method: string}) => async (_path: string, _options?: {method: string}) => {},
	});
	const fetch = guardFetch(raw, {
		success: (_, method) => methods.push(method),
		failure: () => {},
	}).create({method: 'POST'});
	await fetch('/providers');
	await fetch('/providers', {method: 'GET'});
	expect(methods).toEqual(['POST', 'GET']);
});
