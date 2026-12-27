import {cleanup} from 'nsh';
import {document, window} from './browser';
import {IntersectionObserver, ResizeObserver} from './dom';
import {computed, ref, unref, watch, type Ref} from './vue';
import {copyText} from './nuxt';

type Stop = () => void;

export function useEventListener(target: any, type: string, listener: (event: any) => void, options?: any): Stop {
	const element = unref(target) ?? window;
	element.addEventListener(type, listener, options);
	const stop = () => element.removeEventListener(type, listener, options);
	cleanup(stop);
	return stop;
}

export function onKeyStroke(key: string, listener: (event: any) => void) {
	return useEventListener(document, 'keydown', event => event.key === key && listener(event));
}

export function useMediaQuery(query: string): Ref<boolean> {
	const list = window.matchMedia(query);
	const matches = ref(list.matches as boolean);
	useEventListener(list, 'change', event => (matches.value = event.matches));
	return matches as Ref<boolean>;
}

export const usePreferredReducedMotion = () => {
	const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
	return computed(() => (reduced.value ? 'reduce' : 'no-preference'));
};

export function useIntervalFn(fn: () => void, interval: number, _options?: any) {
	const id = setInterval(fn, interval);
	const pause = () => clearInterval(id);
	cleanup(pause);
	return {pause};
}

export function useNow(options: {interval: number}): Ref<Date> {
	const now = ref(new Date());
	useIntervalFn(() => (now.value = new Date()), options.interval);
	return now;
}

export function useDebounceFn<A extends any[]>(fn: (...args: A) => any, wait: number) {
	let id: ReturnType<typeof setTimeout> | undefined;
	return (...args: A) => {
		clearTimeout(id);
		id = setTimeout(() => fn(...args), wait);
	};
}

export function refDebounced<T>(source: Ref<T>, wait: number): Ref<T> {
	const out = ref(source.value) as Ref<T>;
	watch(
		source,
		useDebounceFn(value => (out.value = value), wait)
	);
	return out;
}

export function useLocalStorage<T>(key: string, initial: T): Ref<T> {
	let start = initial;
	try {
		const stored = localStorage.getItem(key);
		if (stored !== null) start = typeof initial === 'string' ? (stored as any) : JSON.parse(stored);
	} catch {}
	const value = ref(start) as Ref<T>;
	watch(value, next => localStorage.setItem(key, typeof next === 'string' ? next : JSON.stringify(next)), {deep: true});
	return value;
}

export function useClipboard(options: {copiedDuring?: number} = {}) {
	const copied = ref(false);
	const reset = useDebounceFn(() => (copied.value = false), options.copiedDuring ?? 1500);
	return {
		copied,
		copy: async (text: string) => {
			await copyText(text);
			copied.value = true;
			reset();
		},
	};
}

export function useObjectUrl(source: Ref<Blob | null | undefined>): Ref<string | undefined> {
	const url = ref<string>();
	const release = () => url.value && URL.revokeObjectURL(url.value);
	watch(
		source,
		blob => {
			release();
			url.value = blob ? URL.createObjectURL(blob) : undefined;
		},
		{immediate: true}
	);
	cleanup(() => void release());
	return url;
}

export function useElementSize(target: Ref<any>) {
	const size = {width: ref(0), height: ref(0)};
	const observer = new ResizeObserver(([entry]) => {
		size.width.value = entry.contentRect.width;
		size.height.value = entry.contentRect.height;
	});
	watch(
		target,
		(now, before) => {
			if (before) observer.unobserve(before);
			if (now) observer.observe(now);
		},
		{immediate: true}
	);
	cleanup(() => observer.disconnect());
	return size;
}

export function useIntersectionObserver(target: Ref<any>, callback: (entries: any[]) => void, options: any = {}) {
	const observer = new IntersectionObserver(callback, {...options, root: unref(options.root)});
	watch(
		target,
		(now, before) => {
			if (before) observer.unobserve(before);
			if (now) observer.observe(now);
		},
		{immediate: true}
	);
	const stop = () => observer.disconnect();
	cleanup(stop);
	return {stop};
}

export function moveArrayElement(list: any[], from: number, to: number) {
	const items = [...list];
	items.splice(to, 0, ...items.splice(from, 1));
	list.splice(0, list.length, ...items);
}
