import {computed, deferComputed, reactive, isRef, toRaw, toRef} from './vue';

type Setup = () => Record<string, any>;
interface Options {
	state?: () => any;
	getters?: Record<string, (this: any, state: any) => any>;
	actions?: Record<string, (...args: any[]) => any>;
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
