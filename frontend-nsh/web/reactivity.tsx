// NSH's signals over Solid 1.9, whose algorithm they follow. Only the names differ.
import {
	batch,
	createContext,
	createEffect,
	createMemo,
	createRenderEffect,
	createRoot,
	createSignal,
	getOwner,
	onCleanup,
	runWithOwner,
	untrack as untracked,
	useContext,
} from 'solid-js';
import type {JSX} from 'solid-js';

export {batch, untracked};

interface Options<T> {
	equals?: false | ((a: T, b: T) => boolean);
}

export function signal<T>(initial: T, options?: Options<T>) {
	const [read, write] = createSignal(initial, options);
	return Object.assign(() => read(), {
		set: (value: T) => void write(() => value),
		update: (change: (value: T) => T) => void write(previous => change(previous)),
	});
}

/** Computed at the first read, as in Vue: the ported components declare many values that a page never shows. */
export function computed<T>(read: () => T, options?: Options<T>): () => T {
	const owner = getOwner();
	let memo: (() => T) | undefined;
	return () => (memo ??= runWithOwner(owner, () => createMemo(read, undefined, options))!)();
}

export const effect = (run: () => void) => createEffect(() => void run());

export function cleanup(run: () => void) {
	if (getOwner()) onCleanup(run);
}

/** Calls `write` whenever `read` gives another value. */
export function bind<T>(read: () => T, write: (value: T, previous?: T) => void) {
	createRenderEffect<T | undefined>(previous => {
		const value = read();
		if (value !== previous) untracked(() => write(value, previous));
		return value;
	}, undefined);
}

export function context<T>(fallback: T) {
	const own = createContext<T>(fallback);
	return Object.assign(() => useContext(own), {Provider: own.Provider});
}

/** Reading `children` or `else` builds them, so each is read once per change. */
export function If(props: {when: any; else?: JSX.Element; children?: any}): JSX.Element {
	const shown = createMemo(() => !!props.when);
	// Kept while the children go away: what still reads it in that moment expects a value.
	const value = createMemo<any>(last => props.when || last);
	return createMemo(() => {
		if (!shown()) return props.else;
		const child = props.children;
		return typeof child === 'function' && child.length ? untracked(() => child(value)) : child;
	}) as unknown as JSX.Element;
}

interface Row {
	item: ReturnType<typeof signal<any>>;
	index: ReturnType<typeof signal<number>>;
	element: JSX.Element;
	dispose: () => void;
}

/** A keyed list whose rows get their item and index as accessors: Solid's own lists have one or the other. */
export function Each(props: {
	of: Iterable<any>;
	key?: 'index' | ((item: any, index: number) => any);
	children: (item: () => any, index: () => number) => JSX.Element;
}): JSX.Element {
	const owner = getOwner();
	let rows = new Map<any, Row>();
	const keyOf = (item: any, index: number) => (props.key === 'index' ? index : props.key ? props.key(item, index) : item);
	const make = (value: any, at: number) =>
		createRoot(dispose => {
			const item = signal(value);
			const index = signal(at);
			return {item, index, dispose, element: props.children(item, index)};
		}, owner);
	onCleanup(() => rows.forEach(row => row.dispose()));
	return createMemo(() => {
		const items = [...(props.of ?? [])];
		return untracked(() => {
			const next = new Map<any, Row>();
			const elements = items.map((item, index) => {
				let key = keyOf(item, index);
				if (next.has(key)) key = {};
				let row = rows.get(key);
				if (row) {
					rows.delete(key);
					batch(() => {
						row!.item.set(item);
						row!.index.set(index);
					});
				} else row = make(item, index);
				next.set(key, row);
				return row.element;
			});
			rows.forEach(row => row.dispose());
			rows = next;
			return elements;
		});
	}) as unknown as JSX.Element;
}
