import {platform} from 'nsh';
import {realPage} from './page-parts';

let page: any = realPage ? globalThis : ((globalThis as any).window?.parent ?? globalThis);

export const native = platform.os !== 'web';

let storageFlush: ((purge: boolean) => boolean) | undefined;

export function registerStorageFlush(flush: (purge: boolean) => boolean) {
	storageFlush = flush;
}

export function flushSessionStorage(purge = false) {
	return storageFlush?.(purge) ?? true;
}

let credentialClear: (() => void) | null = null;

export function registerCredentialClear(clear: () => void) {
	credentialClear = clear;
}

export function clearSessionCredentials() {
	credentialClear?.();
}

const inputs = new Map<string, {focus: () => void}>();

export function registerInput(id: string, node: {focus: () => void}) {
	inputs.set(id, node);
	return () => {
		if (inputs.get(id) === node) inputs.delete(id);
	};
}

const documentOf = (page: any): any =>
	page.document &&
	new Proxy(page.document, {
		get(target, key) {
			if (key === 'getElementById') return (id: string) => (realPage && target.getElementById(id)) || (inputs.get(id) ?? target.getElementById(id));
			const value = target[key];
			return typeof value === 'function' ? value.bind(target) : value;
		},
		set(target, key, value) {
			target[key] = value;
			return true;
		},
	});

export let window: any = page;
export let navigator: any = page.navigator;
export let document: any = documentOf(page);

export function usePage(next: any) {
	page = window = next;
	navigator = next.navigator;
	document = documentOf(next);
}

export const requestAnimationFrame = (fn: (time: number) => void): number => page.requestAnimationFrame(fn);
export const cancelAnimationFrame = (id: number) => page.cancelAnimationFrame(id);
