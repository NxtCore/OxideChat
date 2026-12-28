const pending = new Map<string, Promise<void>>();
let epoch = 0;

export function sessionEpoch(): number {
	return epoch;
}

export class StaleResponseError extends Error {
	constructor() {
		super('Response from a previous session');
		this.name = 'StaleResponseError';
	}
}

type FetchLike = (...args: any[]) => Promise<unknown>;

export function guardFetch<T extends FetchLike>(fetch: T): T {
	return new Proxy(fetch, {
		async apply(target, receiver, args) {
			const started = epoch;
			let result: unknown;
			try {
				result = await Reflect.apply(target, receiver, args);
			} catch (error) {
				if (started !== epoch) throw new StaleResponseError();
				throw error;
			}
			if (started !== epoch) throw new StaleResponseError();
			return result;
		},
		get(target, key, receiver) {
			const value = Reflect.get(target, key, receiver);
			if (key === 'create' && typeof value === 'function') return (...args: unknown[]) => guardFetch(value.apply(target, args));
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
}
