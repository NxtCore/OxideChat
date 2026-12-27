import {expect, test} from 'bun:test';
import {createRoot} from 'solid-js';
import {batch, computed, Each, If, signal} from './reactivity';

const inRoot = <T>(run: () => T) => createRoot(() => run());

test('a computed runs at its first read and once per change', () =>
	inRoot(() => {
		let runs = 0;
		const count = signal(1);
		const double = computed(() => (runs++, count() * 2));
		expect(runs).toBe(0);
		expect([double(), double(), runs]).toEqual([2, 2, 1]);
		count.set(2);
		expect([double(), runs]).toEqual([4, 2]);
	}));

test('If builds its children once, not again for another true value', () =>
	inRoot(() => {
		let built = 0;
		const when = signal<any>(1);
		const shown = If({
			get when() {
				return when();
			},
			get children() {
				return ++built;
			},
		}) as any;
		expect(shown()).toBe(1);
		when.set(2);
		expect([shown(), built]).toEqual([1, 1]);
		when.set(null);
		expect(shown()).toBe(undefined);
	}));

test('Each keeps the row of a key when the items move', () =>
	inRoot(() => {
		let built = 0;
		const items = signal([{id: 1}, {id: 2}]);
		const rows = Each({
			get of() {
				return items();
			},
			key: item => item.id,
			children: (item, index) => (++built, (() => `${index()}:${item().id}`) as any),
		}) as any;
		const text = () => rows().map((row: any) => row());
		expect(text()).toEqual(['0:1', '1:2']);
		batch(() => items.set([{id: 2}, {id: 1}, {id: 3}]));
		expect([text(), built]).toEqual([['0:2', '1:1', '2:3'], 3]);
	}));
