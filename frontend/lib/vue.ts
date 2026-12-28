// The Vue API the ported stores, composables and components use, over NSH signals. Writes reach
// NSH once per microtask, as Vue flushes, so a binding never sees the middle of an update.
import {signal, computed as memo, effect, batch, untracked, cleanup} from 'nsh';
import {paint, tagFor} from '../ui/html';
import type {JSX, Signal, Accessor} from 'nsh';

export interface Ref<T = any> {
	value: T;
}
export type ComputedRef<T = any> = Readonly<Ref<T>>;
export type WritableComputedRef<T = any> = Ref<T>;
export type ShallowRef<T = any> = Ref<T>;
export type MaybeRef<T> = T | Ref<T>;
export type MaybeRefOrGetter<T> = T | Ref<T> | (() => T);
export type UnwrapNestedRefs<T> = T;
export type UnwrapRef<T> = T;
export type InjectionKey<T> = symbol & {__type?: T};
export type Component = any;
export type HTMLAttributes = {class?: any; [key: string]: any};
export type WatchStopHandle = () => void;
export type ComponentProps = {children?: any; class?: any; ref?: any; [key: string]: any};

const IS_REF = '__v_isRef';
const RAW = '__v_raw';
const SKIP = '__v_skip';

let pending = new Set<Signal<number>>();
let flushed: Promise<void> | null = null;
let writes = 0;

function flush() {
	const deps = pending;
	pending = new Set();
	flushed = null;
	batch(() => deps.forEach(dep => dep.update(n => n + 1)));
}

function trigger(dep: Signal<number> | undefined) {
	if (!dep) return;
	pending.add(dep);
	writes++;
	flushed ??= Promise.resolve().then(flush);
}

export function nextTick(fn?: () => any): Promise<any> {
	const done = flushed ?? Promise.resolve();
	return fn ? done.then(fn) : done;
}

type Deps = Map<any, Signal<number>>;
const depsOf = new WeakMap<object, Deps>();
const proxies = new WeakMap<object, any>();
const ALL = Symbol('all');

function track(target: object, key: any) {
	let deps = depsOf.get(target);
	if (!deps) depsOf.set(target, (deps = new Map()));
	let dep = deps.get(key);
	if (!dep) deps.set(key, (dep = signal(0)));
	dep();
}

function touch(target: object, key: any) {
	trigger(depsOf.get(target)?.get(key));
}

export function toRaw<T>(value: T): T {
	return ((value as any)?.[RAW] as T) ?? value;
}

function kind(value: any): 'object' | 'array' | 'collection' | null {
	if (value === null || typeof value !== 'object' || value[SKIP]) return null;
	if (Array.isArray(value)) return 'array';
	const tag = Object.prototype.toString.call(value);
	if (tag === '[object Map]' || tag === '[object Set]') return 'collection';
	if (tag !== '[object Object]' || !Object.isExtensible(value)) return null;
	const proto = Object.getPrototypeOf(value);
	return proto === null || Object.getPrototypeOf(proto) === null ? 'object' : null;
}

const SEARCH = new Set(['includes', 'indexOf', 'lastIndexOf']);

const arrayHandler: ProxyHandler<any[]> = {
	get(target, key, receiver) {
		if (key === RAW) return target;
		if (typeof key === 'symbol' && key !== Symbol.iterator) return Reflect.get(target, key);
		track(target, ALL);
		// A plain array that was stored whole can hold items as proxies.
		if (SEARCH.has(key as string))
			return (item: any, ...from: number[]) => {
				const found = (target as any)[key](item, ...from);
				return found === -1 || found === false ? (target as any)[key](toRaw(item), ...from) : found;
			};
		const value = Reflect.get(target, key, receiver);
		return typeof value === 'function' ? value : unwrap(value);
	},
	set(target, key, value) {
		const next = toRaw(value);
		if ((target as any)[key] === next && key in target) return true;
		(target as any)[key] = next;
		touch(target, ALL);
		return true;
	},
	deleteProperty(target, key) {
		delete (target as any)[key];
		touch(target, ALL);
		return true;
	},
	has(target, key) {
		track(target, ALL);
		return key in target;
	},
	ownKeys(target) {
		track(target, ALL);
		return Reflect.ownKeys(target);
	},
};

const objectHandler: ProxyHandler<any> = {
	get(target, key) {
		if (key === RAW) return target;
		if (key === IS_REF) return undefined;
		const value = target[key];
		if (typeof key === 'symbol' || typeof value === 'function') return value;
		if (isRef(value)) return value.value;
		track(target, key);
		return reactive(value);
	},
	set(target, key, value) {
		const next = toRaw(value);
		const existed = Object.prototype.hasOwnProperty.call(target, key);
		if (existed && isRef(target[key]) && !isRef(next)) {
			target[key].value = next;
			return true;
		}
		if (existed && Object.is(target[key], next)) return true;
		target[key] = next;
		touch(target, key);
		if (!existed) touch(target, ALL);
		return true;
	},
	deleteProperty(target, key) {
		if (!(key in target)) return true;
		delete target[key];
		touch(target, key);
		touch(target, ALL);
		return true;
	},
	has(target, key) {
		if (key === RAW) return true;
		track(target, ALL);
		return key in target;
	},
	ownKeys(target) {
		track(target, ALL);
		return Reflect.ownKeys(target);
	},
};

const collectionHandler: ProxyHandler<any> = {
	get(target, key) {
		if (key === RAW) return target;
		if (key === 'size') {
			track(target, ALL);
			return target.size;
		}
		const method = target[key];
		if (typeof method !== 'function') return method;
		if (key === 'set' || key === 'add' || key === 'delete' || key === 'clear') {
			return function (this: any, ...args: any[]) {
				const raw = args.map(toRaw);
				const changed =
					key === 'set'
						? !target.has(raw[0]) || target.get(raw[0]) !== raw[1]
						: key === 'add'
							? !target.has(raw[0])
							: key === 'delete'
								? target.has(raw[0])
								: target.size > 0;
				const result = method.apply(target, raw);
				if (changed) touch(target, ALL);
				return result === target ? this : result;
			};
		}
		return (...args: any[]) => {
			track(target, ALL);
			if (key === 'get') return reactive(target.get(toRaw(args[0])));
			if (key === 'has') return target.has(toRaw(args[0]));
			if (key === 'forEach') return target.forEach((value: any, k: any) => args[0](reactive(value), k));
			const wrapped = [...method.apply(target, args)].map(item =>
				key === 'entries' || (key === Symbol.iterator && '[object Map]' === Object.prototype.toString.call(target))
					? [item[0], reactive(item[1])]
					: reactive(item)
			);
			return wrapped[Symbol.iterator]();
		};
	},
};

function unwrap(value: any) {
	return isRef(value) ? value : reactive(value);
}

export function reactive<T>(value: T): T {
	if (isRef(value)) return value;
	const raw: any = toRaw(value);
	if (raw !== value) return value;
	const type = kind(raw);
	if (!type) return value;
	let proxy = proxies.get(raw);
	if (!proxy) {
		proxy = new Proxy(raw, type === 'array' ? arrayHandler : type === 'object' ? objectHandler : collectionHandler);
		proxies.set(raw, proxy);
	}
	return proxy;
}

export const shallowReactive = <T>(value: T): T => reactive(value);
export const readonly = <T>(value: T): T => value;
export const markRaw = <T extends object>(value: T): T => Object.defineProperty(value, SKIP, {value: true, configurable: true});

export function isRef(value: any): value is Ref {
	return value !== null && typeof value === 'object' && Object.prototype.hasOwnProperty.call(toRaw(value) ?? {}, IS_REF);
}

function makeRef<T>(get: () => T, set: (value: T) => void): Ref<T> {
	return Object.defineProperties({} as any, {
		[IS_REF]: {value: true},
		value: {get, set, enumerable: true},
	});
}

function box<T>(initial: T, wrap: (value: any) => any): Ref<T> {
	if (isRef(initial)) return initial as any;
	let raw = toRaw(initial);
	const dep = signal(0);
	return makeRef(
		() => {
			dep();
			return wrap(raw);
		},
		value => {
			const next = toRaw(value);
			if (Object.is(raw, next)) return;
			raw = next;
			trigger(dep);
		}
	);
}

export function ref<T>(value: T): Ref<T>;
export function ref<T = any>(): Ref<T | undefined>;
export function ref(value?: any) {
	return box(value, reactive);
}

export function shallowRef<T>(value: T): Ref<T>;
export function shallowRef<T = any>(): Ref<T | undefined>;
export function shallowRef(value?: any) {
	return box(value, v => v);
}

export function unref<T>(value: MaybeRef<T>): T {
	return isRef(value) ? (value.value as T) : (value as T);
}

export function toValue<T>(value: MaybeRefOrGetter<T>): T {
	return typeof value === 'function' ? (value as () => T)() : unref(value);
}

export function toRef(source: any, key?: any): Ref<any> {
	if (key === undefined) return typeof source === 'function' ? computed(source) : isRef(source) ? source : ref(source);
	return makeRef(
		() => source[key],
		value => void (source[key] = value)
	);
}

export function toRefs<T extends object>(source: T): {[K in keyof T]: Ref<T[K]>} {
	return Object.fromEntries(Object.keys(source).map(key => [key, toRef(source, key)])) as any;
}

let deferred: (() => void)[] | null = null;

/** Runs `fn` and creates the computed values made in it only afterwards, so none is owned by another. */
export function deferComputed(fn: () => void) {
	const list: (() => void)[] = (deferred = []);
	fn();
	deferred = null;
	list.forEach(create => create());
}

/** The object handed out before, while the new one holds the same: callers compare a computed value by identity. */
function settle<T>(next: T, last?: {value?: T}): T {
	const old = last?.value;
	if (!old || !next || typeof old !== 'object' || typeof next !== 'object' || kind(toRaw(old)) !== kind(toRaw(next))) return next;
	if (kind(toRaw(next)) !== 'object' && kind(toRaw(next)) !== 'array') return next;
	const [a, b] = [Object.keys(old) as (keyof T)[], Object.keys(next)];
	return a.length === b.length && a.every(key => key in (next as object) && Object.is(old[key], next[key])) ? old : next;
}

export function computed<T>(options: (() => T) | {get: () => T; set: (value: any) => void}): Ref<T> {
	const get = typeof options === 'function' ? options : options.get;
	const set = typeof options === 'function' ? () => {} : options.set;
	const retry = signal(0);
	let queued = false;
	// The value as of the latest write, for reads before that write is flushed to NSH.
	let early: {state: object; writes: number; value: T} | undefined;
	// NSH evaluates at once where Vue waits for the first read, so a failure (a constant declared
	// further down, a closed dialog's data) is kept until somebody reads the value.
	let cached: Accessor<{value?: T; failed?: boolean}> | undefined;
	const create = () =>
		void (cached = memo(
			(): {value?: T; failed?: boolean} => {
				retry();
				try {
					return {value: settle(get(), early)};
				} catch {
					return {failed: true};
				}
			},
			{equals: (a, b) => !a.failed && !b.failed && Object.is(a.value, b.value)}
		));
	if (deferred) deferred.push(create);
	else create();
	return makeRef(() => {
		if (!cached) return get();
		const state = cached();
		if (pending.size) {
			if (early?.state !== state || early.writes !== writes) early = {state, writes, value: settle(get(), state)};
			return early.value;
		}
		early = undefined;
		if (!state.failed) return state.value as T;
		if (!queued) {
			queued = true;
			queueMicrotask(() => {
				queued = false;
				retry.update(n => n + 1);
			});
		}
		return get();
	}, set);
}

function traverse(value: any, seen = new Set<any>()): any {
	if (value === null || typeof value !== 'object' || seen.has(value)) return value;
	seen.add(value);
	if (isRef(value)) traverse(value.value, seen);
	else if (Array.isArray(value)) value.forEach(item => traverse(item, seen));
	else if (kind(toRaw(value)) === 'collection') value.forEach((item: any) => traverse(item, seen));
	else if (kind(toRaw(value))) for (const key of Object.keys(value)) traverse(value[key], seen);
	return value;
}

interface WatchOptions {
	immediate?: boolean;
	deep?: boolean | number;
	flush?: 'pre' | 'post' | 'sync';
	once?: boolean;
}

export function watch(source: any, callback: (value: any, old: any, onCleanup: (fn: () => void) => void) => any, options: WatchOptions = {}): WatchStopHandle {
	const many = Array.isArray(source) && !toRawIsReactive(source);
	const deep = options.deep || (!many && !isRef(source) && typeof source !== 'function');
	// A reactive object stays the same object when it changes, so a watch over several sources counts any run as a change.
	const always = deep || (many && source.some((item: any) => typeof item !== 'function' && !isRef(item)));
	const read = () => {
		const one = (item: any) => (typeof item === 'function' ? item() : isRef(item) ? item.value : traverse(item));
		const value = many ? source.map(one) : one(source);
		return deep ? traverse(value) : value;
	};
	let stopped = false;
	let undo: (() => void) | undefined;
	let previous: any;
	let first = true;
	const run = (value: any) => {
		undo?.();
		undo = undefined;
		const old = previous;
		previous = value;
		if (options.once) stopped = true;
		untracked(() => callback(value, old, fn => (undo = fn)));
	};
	if (options.immediate) {
		previous = many ? [] : undefined;
		run(untracked(read));
	} else previous = untracked(read);
	effect(() => {
		if (stopped) return;
		const value = read();
		const changed = always ? !first : many ? value.some((item: any, i: number) => !Object.is(item, previous[i])) : !Object.is(value, previous);
		first = false;
		if (changed) run(value);
	});
	cleanup(() => {
		stopped = true;
		undo?.();
	});
	return () => {
		stopped = true;
		undo?.();
	};
}

function toRawIsReactive(value: any) {
	return toRaw(value) !== value;
}

export function watchEffect(fn: (onCleanup: (fn: () => void) => void) => void): WatchStopHandle {
	let stopped = false;
	effect(() => {
		if (!stopped) fn(cleanup);
	});
	return () => void (stopped = true);
}

export function onMounted(fn: () => any) {
	effect(() => {
		untracked(() => void fn());
	});
}
export const onUnmounted = (fn: () => any) => cleanup(() => void fn());
export const onBeforeUnmount = onUnmounted;
export const onScopeDispose = onUnmounted;

const provided = new Map<any, any[]>();

// shortcut: the nearest provider is the newest mounted one, use an NSH context where two can be on screen at once.
export function provide(key: any, value: any) {
	const stack = provided.get(key) ?? [];
	provided.set(key, stack);
	stack.push(value);
	cleanup(() => void stack.splice(stack.lastIndexOf(value), 1));
}

export function inject<T = any>(key: InjectionKey<T> | string, fallback?: any, factory = false): T | undefined {
	const stack = provided.get(key);
	if (stack?.length) return stack[stack.length - 1];
	return factory ? fallback() : fallback;
}

let ids = 0;
export const useId = () => `v-${ids++}`;
export const useSlots = (props?: any) => new Proxy({}, {get: (_, name) => props?.[slotName(String(name))]}) as any;
export const useAttrs = (props?: any) => props ?? {};

const camel = (name: string) => name.replace(/[-:](\w)/g, (_, letter: string) => letter.toUpperCase());
const pascal = (name: string) => camel(name).replace(/^\w/, letter => letter.toUpperCase());

export function useEmit(props: any) {
	return (event: string, ...args: any[]) => props[`on${pascal(event)}`]?.(...args);
}

export function useModel(props: any, name: string, options: {default?: any} = {}): Ref<any> {
	const local = ref(typeof options.default === 'function' ? options.default() : options.default);
	const emit = useEmit(props);
	return makeRef(
		() => (props[name] === undefined ? local.value : props[name]),
		value => {
			local.value = value;
			emit(`update:${name}`, value);
		}
	);
}

export function withDefaults<T extends object>(props: T, defaults: Record<string, any>): T {
	const made: Record<string, any> = {};
	return new Proxy(props, {
		get(target: any, key: string) {
			const value = target[key];
			if (value !== undefined || !(key in defaults)) return value;
			if (!(key in made)) made[key] = typeof defaults[key] === 'function' ? defaults[key]() : defaults[key];
			return made[key];
		},
	});
}

export function expose(props: any, api: object) {
	const target = props.ref;
	if (typeof target === 'function') target(api);
}

export function css(style: any): any {
	if (Array.isArray(style)) return Object.assign({}, ...style.map(css));
	if (typeof style === 'string') {
		return css(
			Object.fromEntries(
				style
					.split(';')
					.filter(part => part.includes(':'))
					.map(part => [camel(part.slice(0, part.indexOf(':')).trim()), part.slice(part.indexOf(':') + 1).trim()])
			)
		);
	}
	const out: any = {};
	for (const [key, value] of Object.entries(style ?? {})) {
		if (key.startsWith('--') || value === null || value === undefined) continue;
		const px = typeof value === 'string' && /^-?[\d.]+(px|rem)$/.exec(value.trim());
		out[camel(key)] = px
			? parseFloat(value as string) * (px[1] === 'rem' ? 16 : 1)
			: typeof value === 'string'
				? value.replace(/var\(--([\w-]+)\)/g, (all, name) => paint(name) ?? all)
				: value;
	}
	return out;
}

export function each(source: any): any[] {
	if (source === null || source === undefined) return [];
	if (typeof source === 'number') return Array.from({length: source}, (_, i) => i + 1);
	if (typeof source === 'string') return [...source];
	if (typeof source[Symbol.iterator] === 'function') return [...source];
	return Object.keys(source).map(key => ({key, value: source[key]}));
}

export const slotName = (name: string) => (name === 'default' ? 'children' : `${camel(name)}Slot`);

export function renderSlot(slot: any, args?: any): JSX.Element {
	return typeof slot === 'function' && slot.length > 0 ? slot(args ?? {}) : slot;
}

const KEYS: Record<string, string[]> = {
	enter: ['enter', 'return'],
	esc: ['escape'],
	escape: ['escape'],
	space: ['space', ' '],
	tab: ['tab'],
	delete: ['delete', 'backspace'],
	up: ['up', 'arrowup'],
	down: ['down', 'arrowdown'],
	left: ['left', 'arrowleft'],
	right: ['right', 'arrowright'],
};
const MODIFIERS: Record<string, string> = {ctrl: 'control', shift: 'shift', alt: 'alt', meta: 'platform'};

export function onKeys(spec: string, fn: (event: any) => any) {
	const parts = spec.split('.').filter(part => part !== 'prevent' && part !== 'stop' && part !== 'self');
	const exact = parts.includes('exact');
	const modifiers = parts.filter(part => part in MODIFIERS).map(part => MODIFIERS[part]);
	const keys = parts.filter(part => part !== 'exact' && !(part in MODIFIERS)).flatMap(part => KEYS[part] ?? [part]);
	const handle = (event: any) => {
		if (keys.length && !keys.includes(String(event.key).toLowerCase())) return;
		if (modifiers.some(name => !event.modifiers?.[name])) return;
		if (exact && Object.values(MODIFIERS).some(name => event.modifiers?.[name] && !modifiers.includes(name))) return;
		return fn(event);
	};
	return Object.assign(handle, {takes: (key: string) => !modifiers.length && (!keys.length || keys.includes(key.toLowerCase()))});
}

/** Several `@keydown` listeners of one element. */
export function allKeys(...handlers: any[]) {
	return Object.assign((event: any) => handlers.forEach(handler => handler(event)), {
		takes: (key: string) => handlers.some(handler => (handler.takes ? handler.takes(key) : true)),
	});
}

export function Dynamic(props: any): JSX.Element {
	const rest = new Proxy(props, {
		get: (target, key) => (key === 'is' ? undefined : target[key]),
		has: (target, key) => key !== 'is' && key in target,
		ownKeys: target => Reflect.ownKeys(target).filter(key => key !== 'is'),
		getOwnPropertyDescriptor: (target, key) => ({enumerable: true, configurable: true, get: () => target[key]}),
	});
	const component = memo(() => props.is);
	return memo(() => {
		const target = component();
		if (!target) return null;
		const Tag: any = typeof target === 'function' ? target : tagFor(target);
		return untracked(() => Tag(rest));
	});
}
