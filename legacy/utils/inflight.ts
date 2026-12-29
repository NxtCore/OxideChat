const pending = new Map<string, Promise<void>>();
const sessionAborts = new Set<AbortController>();
let epoch = 0;

export function sessionEpoch(): number {
	return epoch;
}

/**
 * An AbortController that clearInflight() aborts, so a raw request bound to the session stops
 * when the session resets. The controller leaves the registry once aborted, so callers abort it
 * when their request settles.
 */
export function sessionAbortController(): AbortController {
	const controller = new AbortController();
	sessionAborts.add(controller);
	controller.signal.addEventListener('abort', () => sessionAborts.delete(controller), {once: true});
	return controller;
}

export class StaleResponseError extends Error {
	constructor() {
		super('Response from a previous session');
		this.name = 'StaleResponseError';
	}
}

type FetchLike = (...args: any[]) => Promise<unknown>;

interface FetchHooks {
	success(request: string | {url: string}, method?: string): void;
	failure(error: unknown): void;
}

export function guardFetch<T extends FetchLike>(fetch: T, hooks?: FetchHooks, defaultMethod?: string): T {
	return new Proxy(fetch, {
		async apply(target, receiver, args) {
			const started = epoch;
			let result: unknown;
			try {
				result = await Reflect.apply(target, receiver, args);
			} catch (error) {
				if (started !== epoch) throw new StaleResponseError();
				hooks?.failure(error);
				throw error;
			}
			if (started !== epoch) throw new StaleResponseError();
			hooks?.success(args[0], args[1]?.method ?? defaultMethod ?? args[0]?.method);
			return result;
		},
		get(target, key, receiver) {
			const value = Reflect.get(target, key, receiver);
			if (key === 'create' && typeof value === 'function') {
				return (defaults?: {method?: string}, ...rest: unknown[]) =>
					guardFetch(value.call(target, defaults, ...rest), hooks, defaults?.method ?? defaultMethod);
			}
			return value;
		},
	});
}

export function inflight(key: string, load: () => Promise<unknown>): Promise<void> {
	let request = pending.get(key);
	if (!request) {
		request = load()
			.then(() => undefined)
			.finally(() => {
				if (pending.get(key) === request) pending.delete(key);
			});
		pending.set(key, request);
	}
	return request;
}

export function clearInflight() {
	epoch++;
	pending.clear();
	for (const controller of sessionAborts) controller.abort();
	sessionAborts.clear();
}
