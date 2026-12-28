import {expect, test} from 'nsh/test';
import {chatDraftKey} from '../../legacy/utils/chatDraft';
import {createHostStorage, prefixStorage, type NativeScopedStorage} from '../lib/host-storage';

function fakeNative() {
	let snapshot = {version: 1, revision: 'revision-0', values: {} as Record<string, string>};
	const writes: string[] = [];
	let fail = false;
	const native: NativeScopedStorage = {
		read: () => JSON.stringify(snapshot),
		write(serialized: string) {
			if (fail) throw new Error('stale storage snapshot');
			const next = JSON.parse(serialized);
			if (next.revision !== snapshot.revision) throw new Error('stale storage snapshot');
			writes.push(serialized);
			snapshot = {...next, revision: `revision-${writes.length}`};
			return JSON.stringify(snapshot);
		},
	};
	return {
		native,
		writes,
		snapshot: () => snapshot,
		failWrites: () => (fail = true),
	};
}

test('host storage keeps the synchronous localStorage adapter and draft keys', () => {
	const origin = 'https://one.example';
	const fake = fakeNative();
	const draft = chatDraftKey('user-1', 'chat-1');
	fake.snapshot().values[`${origin}|${draft}`] = 'saved draft';
	const storage = prefixStorage(origin, createHostStorage(fake.native));

	expect(storage.getItem(draft)).toBe('saved draft');
	storage.setItem(draft, 'updated draft');
	expect(storage.getItem(draft)).toBe('updated draft');
	expect(fake.writes.length).toBe(1);
	expect(fake.snapshot().values[`${origin}|${draft}`]).toBe('updated draft');
	storage.setItem('plain', 'value');
	expect(storage.getItem('plain')).toBe('value');
	expect(fake.writes.length).toBe(2);
	storage.removeItem(draft);
	expect(storage.getItem(draft)).toBeNull();
	expect(storage.keys()).toEqual(['plain']);
});

test('host storage only exposes keys for the selected origin prefix', () => {
	const origin = 'https://one.example';
	const fake = fakeNative();
	fake.snapshot().values = {
		[`${origin}|mine`]: 'one',
		'https://two.example|other': 'two',
		unprefixed: 'three',
	};
	const storage = prefixStorage(origin, createHostStorage(fake.native));
	expect(storage.keys()).toEqual(['mine']);
	expect(storage.getItem('other')).toBeNull();
	storage.setItem('new', 'value');
	expect(fake.snapshot().values['https://two.example|other']).toBe('two');
	expect(fake.snapshot().values.unprefixed).toBe('three');
});

test('a rejected stale write does not change the visible snapshot', () => {
	const fake = fakeNative();
	const storage = createHostStorage(fake.native);
	storage.setItem('key', 'before');
	fake.failWrites();
	expect(() => storage.setItem('key', 'after')).toThrow('stale storage snapshot');
	expect(storage.getItem('key')).toBe('before');
	expect(() => storage.removeItem('key')).toThrow('stale storage snapshot');
	expect(storage.getItem('key')).toBe('before');
});

test('removing a missing key does not write a snapshot', () => {
	const fake = fakeNative();
	const storage = createHostStorage(fake.native);
	storage.removeItem('missing');
	expect(fake.writes.length).toBe(0);
	expect(storage.keys()).toEqual([]);
});
