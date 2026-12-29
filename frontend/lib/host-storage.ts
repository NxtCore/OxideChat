import {nativeModule} from 'nsh';

export interface SyncStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
	keys(): string[];
}

export interface HostStorage extends SyncStorage {
	/** Writes what is still waiting: before the app goes to the background, restarts or leaves its server. */
	flush(): boolean;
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

const COMMIT_AFTER_MS = 300;

/** Changes show at once and reach the disk together a moment later, because every commit rewrites and syncs the whole file. */
export function createHostStorage(native: NativeScopedStorage): HostStorage {
	let snapshot = parseSnapshot(native.read());
	const values = new Map<string, string>(Object.entries(snapshot.values));
	let timer: ReturnType<typeof setTimeout> | undefined;

	let dirty = false;

	function flush(): boolean {
		if (!dirty) return true;
		clearTimeout(timer);
		timer = undefined;
		try {
			snapshot = parseSnapshot(native.write(JSON.stringify({...snapshot, values: Object.fromEntries(values)})));
			dirty = false;
			return true;
		} catch (error) {
			console.warn('Not stored:', error);
			return false;
		}
	}

	const changed = () => {
		dirty = true;
		timer ??= setTimeout(flush, COMMIT_AFTER_MS);
	};

	return {
		getItem: key => values.get(key) ?? null,
		setItem(key, value) {
			const text = String(value);
			if (values.get(key) === text) return;
			values.set(key, text);
			changed();
		},
		removeItem(key) {
			if (values.delete(key)) changed();
		},
		keys: () => [...values.keys()],
		flush,
	};
}

export function openHostStorage(): HostStorage {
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
