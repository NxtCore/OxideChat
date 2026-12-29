import {expect, test} from 'bun:test';
import type {ModelList} from '../types/chat';
import {createModelCache, modelCacheState} from './modelCache';

test('model lookups coalesce and only a complete result can cache a miss', async () => {
	const exact = {id: 'exact', model_id: 'model'} as ModelList;
	let calls = 0;
	const cache = createModelCache({
		models: async () => {
			calls++;
			return {items: calls === 2 ? [exact] : [], has_more: calls === 1};
		},
		preset: async () => null,
		providers: async () => { throw new Error('unexpected provider lookup'); },
	});
	const store = {...modelCacheState(), ...cache.actions, modelsLoaded: true};
	await Promise.all([store.findModelByKey('model'), store.findModelByKey('model')]);
	expect(calls).toBe(1);
	expect(await store.findModelByKey('model')).toEqual(exact);
	expect(await store.findModelByKey('model')).toEqual(exact);
	expect(calls).toBe(2);
	expect(await store.findModelByKey('missing')).toBeNull();
	expect(await store.findModelByKey('missing')).toBeNull();
	expect(calls).toBe(3);
	store.invalidateModels();
	expect(await store.findModelByKey('missing')).toBeNull();
	expect(calls).toBe(4);
});
