import {computed, deferComputed, reactive, isRef, toRaw, toRef} from './vue';
import type {Ref} from './vue';

type Setup = () => Record<string, any>;
interface Options {
	state?: () => any;
	getters?: Record<string, (this: any, state: any) => any>;
	actions?: Record<string, (...args: any[]) => any>;
}

type StateTree = Record<PropertyKey, any>;

/** Getters read the state as their first argument and the store as `this`. */
type GettersTree<S extends StateTree> = Record<string, ((state: S) => any) | (() => any)>;

/** A state property holding a ref reads as the ref's value on the store, as the reactive proxy unwraps refs. */
type UnwrapState<S extends StateTree> = {[K in keyof S]: S[K] extends Ref<infer V> ? V : S[K]};

/** The store holds what a getter returns, not the getter function itself. */
type StoreGetters<G> = {
	readonly [K in keyof G]: G[K] extends (...args: any[]) => infer R ? R : never;
};

type Store<Id extends string, S extends StateTree, G, A> = UnwrapState<S> &
	StoreGetters<G> &
	A & {
		$id: Id;
		$reset: () => void;
		$patch(patch: Partial<UnwrapState<S>> | ((store: Store<Id, S, G, A>) => void)): void;
	};

interface OptionDefinition<Id extends string, S extends StateTree, G extends GettersTree<UnwrapState<S>>, A> {
	state?: () => S;
	getters?: G & ThisType<UnwrapState<S> & StoreGetters<G>> & GettersTree<UnwrapState<S>>;
	actions?: A & ThisType<Store<Id, S, G, A>>;
}

interface StoreDefinition<Id extends string, S extends StateTree, G, A> {
	(): Store<Id, S, G, A>;
}

type UnwrapSetup<SS> = {[K in keyof SS]: SS[K] extends Ref<infer V> ? V : SS[K]};

interface SetupStoreDefinition<Id extends string, SS extends Record<string, any>> {
	(): UnwrapSetup<SS> & {
		$id: Id;
		$patch(patch: Partial<UnwrapSetup<SS>> | ((store: UnwrapSetup<SS>) => void)): void;
	};
}

const factories: (() => any)[] = [];
export const stores: Record<string, any> = {};

// Stores own computed values and watchers, which NSH ends with the component that creates them:
// main.tsx makes every store before it mounts so that no component does.
export const createStores = () => deferComputed(() => factories.forEach(use => use()));

function fromOptions(options: Options) {
	const state = reactive(options.state?.() ?? {});
	const store: any = reactive({});
	const raw: any = toRaw(store);
	for (const key of Object.keys(state)) raw[key] = toRef(state, key);
	for (const [key, get] of Object.entries(options.getters ?? {})) raw[key] = computed(() => get.call(store, store));
	for (const [key, action] of Object.entries(options.actions ?? {})) raw[key] = action.bind(store);
	raw.$reset = () => void Object.assign(state, options.state?.() ?? {});
	return store;
}

export function defineStore<Id extends string, S extends StateTree = {}, G extends GettersTree<UnwrapState<S>> = {}, A = {}>(
	id: Id,
	options: OptionDefinition<Id, S, G, A>,
	_options?: any
): StoreDefinition<Id, S, G, A>;
export function defineStore<Id extends string, SS extends Record<string, any>>(
	id: Id,
	setup: () => SS,
	_options?: any
): SetupStoreDefinition<Id, SS>;
export function defineStore(id: string, definition: any, _options?: any): any {
	let store: any;
	const use = () => {
		if (store) return store;
		store = typeof definition === 'function' ? reactive((definition as Setup)()) : fromOptions(definition);
		const raw: any = toRaw(store);
		raw.$id = id;
		stores[id] = store;
		raw.$patch = (patch: any) => (typeof patch === 'function' ? patch(store) : Object.assign(store, patch));
		return store;
	};
	factories.push(use);
	return use;
}

export function storeToRefs(store: any): any {
	const raw = toRaw(store);
	return Object.fromEntries(
		Object.keys(raw)
			.filter(key => typeof raw[key] !== 'function' && !key.startsWith('$'))
			.map(key => [key, isRef(raw[key]) ? raw[key] : toRef(store, key)])
	);
}

export const acceptHMRUpdate = () => () => {};
