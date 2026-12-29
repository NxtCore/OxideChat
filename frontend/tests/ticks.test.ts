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

test('resetting deferred work drops pending highlights', async () => {
	let runs = 0;
	const run = inTicks<string>(() => {}, 0);
	run('private', () => String(++runs));
	run.clear();
	await new Promise(done => setTimeout(done, 20));
	expect(runs).toBe(0);
	expect(run('private', () => 'new')).toBe(undefined);
	run.clear();
});

test('resetting deferred work releases completed results immediately', async () => {
	let finish!: () => void;
	const done = new Promise<void>(resolve => (finish = resolve));
	const run = inTicks<string>(finish, 0);
	run('private', () => 'old');
	await done;
	expect(run('private', () => 'new')).toBe('old');
	run.clear();
	expect(run('private', () => 'new')).toBe(undefined);
	run.clear();
});
