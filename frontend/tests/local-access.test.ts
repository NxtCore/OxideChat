import {expect, test} from 'bun:test';
import {localAccess} from '../lib/local-access';

function fakeStorage(values: Record<string, string> = {}) {
	return {
		values,
		getItem: (key: string) => values[key] ?? null,
		setItem: (key: string, value: string) => void (values[key] = value),
		removeItem: (key: string) => void delete values[key],
		keys: () => Object.keys(values),
	};
}
const mcp = new URL('http://localhost:3000/mcp');

test('a yes covers the whole origin and survives a restart', async () => {
	const storage = fakeStorage();
	const asked: string[] = [];
	const ask = async (origin: string) => (asked.push(origin), true);
	const allow = localAccess(storage, ask);
	expect(await Promise.all([allow(mcp), allow(new URL('http://localhost:3000/other'))])).toEqual([true, true]);
	expect(await localAccess(storage, ask)(mcp)).toBe(true);
	expect(asked).toEqual(['http://localhost:3000']);
	expect(await allow(new URL('http://localhost:3001/mcp'))).toBe(true);
	expect(asked).toEqual(['http://localhost:3000', 'http://localhost:3001']);
});

test('a no is asked again only after a restart, and an error counts as no', async () => {
	const storage = fakeStorage();
	let asked = 0;
	const allow = localAccess(storage, async () => (asked++, false));
	expect([await allow(mcp), await allow(mcp)]).toEqual([false, false]);
	expect(asked).toBe(1);
	expect(storage.values).toEqual({});
	expect(await localAccess(storage, () => Promise.reject(new Error('no dialog')))(mcp)).toBe(false);
});

test('a damaged list allows nothing', async () => {
	expect(await localAccess(fakeStorage({'oxide-local-access': '{'}), async () => false)(mcp)).toBe(false);
	expect(await localAccess(fakeStorage({'oxide-local-access': '"http://localhost:3000"'}), async () => false)(mcp)).toBe(false);
});
