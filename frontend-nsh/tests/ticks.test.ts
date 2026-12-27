import {expect, test} from 'nsh/test';
import {inTicks} from '../lib/ticks';

test('work beyond the budget of a tick is done later, once', async () => {
	let runs = 0;
	let finished!: () => void;
	const done = new Promise<void>(resolve => (finished = resolve));
	const run = inTicks<string>(finished, 0);
	const ask = (key: string) => run(key, () => (runs++, key));
	expect(ask('a')).toBe(undefined);
	expect(ask('b')).toBe(undefined);
	await done;
	expect([ask('a'), ask('b')]).toEqual(['a', 'b']);
	expect(runs).toBe(2);
	expect(inTicks<string>(() => {}, 1000)('c', () => 'c')).toBe('c');
});
