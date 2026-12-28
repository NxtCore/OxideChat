import {describe, expect, it} from 'bun:test';
import {clearInflight, guardFetch, sessionEpoch, StaleResponseError} from './inflight';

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
