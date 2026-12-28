import {nativeModule} from 'nsh';

export interface SyncStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
	keys(): string[];
}

interface Snapshot {
	version: number;
	revision: string;
	values: Record<string, string>;
}

export interface NativeScopedStorage {
	read(): string;
	write(snapshot: string): string;
}

function nativeStorage(): NativeScopedStorage {
	return nativeModule<{ScopedStorage: NativeScopedStorage}>('oxide-host').ScopedStorage;
}

function parseSnapshot(serialized: string): Snapshot {
	const snapshot = JSON.parse(serialized) as Snapshot;
	if (!snapshot || typeof snapshot !== 'object' || typeof snapshot.revision !== 'string' || !snapshot.values || typeof snapshot.values !== 'object' || Array.isArray(snapshot.values)) {
		throw new Error('Invalid host storage snapshot');
	}
	return snapshot;
}

export function createHostStorage(native: NativeScopedStorage): SyncStorage {
	let snapshot = parseSnapshot(native.read());
	let values = new Map<string, string>(Object.entries(snapshot.values));

	function commit(next: Map<string, string>): void {
		const candidate = {...snapshot, values: Object.fromEntries(next)};
		const written = parseSnapshot(native.write(JSON.stringify(candidate)));
		snapshot = written;
		values = new Map<string, string>(Object.entries(written.values));
	}

	return {
		getItem: key => values.get(key) ?? null,
		setItem(key, value) {
			const previous = values;
			const next = new Map(previous);
			next.set(key, String(value));
			try {
				commit(next);
			} catch (error) {
				values = previous;
				throw error;
			}
		},
		removeItem(key) {
			if (!values.has(key)) return;
			const previous = values;
			const next = new Map(previous);
			next.delete(key);
			try {
				commit(next);
			} catch (error) {
				values = previous;
				throw error;
			}
		},
		keys: () => [...values.keys()],
	};
}

export function openHostStorage(): SyncStorage {
	return createHostStorage(nativeStorage());
}

export function prefixStorage(server: string, storage: SyncStorage): SyncStorage {
	const prefix = `${server}|`;
	return {
		getItem: key => storage.getItem(prefix + key),
		setItem: (key, value) => storage.setItem(prefix + key, value),
		removeItem: key => storage.removeItem(prefix + key),
		keys: () => storage.keys().filter(key => key.startsWith(prefix)).map(key => key.slice(prefix.length)),
	};
}
