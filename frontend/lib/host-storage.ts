import {nativeModule} from 'nsh';
import {THEME_STORE_KEY} from '../../legacy/utils/themeStorage';
import {ACTIVE_WORKSPACE_KEY, DRAFT_PREFIX} from '../../legacy/utils/chatDraft';

export interface SyncStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
	keys(): string[];
}

export interface HostStorage extends SyncStorage {
	/** Writes what is still waiting: before the app goes to the background, restarts or leaves its server. */
	flush(): boolean;
	purgeSession(server: string): boolean;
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

const PURGE_MARKER = 'oxide-session-purge:';

function deviceTheme(value: string) {
	try {
		const {modePreference, currentMode} = JSON.parse(value);
		return JSON.stringify({modePreference, currentMode});
	} catch {
		return '{}';
	}
}

function privatePrefix(key: string) {
	const separator = key.indexOf('|');
	if (separator < 0) return;
	const name = key.slice(separator + 1);
	if (name === THEME_STORE_KEY || name === ACTIVE_WORKSPACE_KEY || name.startsWith(DRAFT_PREFIX)) return key.slice(0, separator + 1);
}

const COMMIT_AFTER_MS = 300;
const MAX_COMMIT_DELAY_MS = 1500;

/** Changes show at once and reach the disk together a moment later, because every commit rewrites and syncs the whole file. */
export function createHostStorage(native: NativeScopedStorage, stillConnected = () => true): HostStorage {
	let snapshot = parseSnapshot(native.read());
	let values = new Map<string, string>(Object.entries(snapshot.values));
	let timer: ReturnType<typeof setTimeout> | undefined;

	const pending = new Set<string>();
	let firstChange = 0;
	let purgePrefix: string | undefined;

	function purge(map: Map<string, string>, revision: string) {
		if (!purgePrefix) return;
		map.set(PURGE_MARKER + purgePrefix, revision);
		map.delete(purgePrefix + ACTIVE_WORKSPACE_KEY);
		const themeKey = purgePrefix + THEME_STORE_KEY;
		const theme = map.get(themeKey) ?? values.get(themeKey);
		if (theme !== undefined) map.set(themeKey, deviceTheme(theme));
		const drafts = purgePrefix + DRAFT_PREFIX;
		for (const key of map.keys()) if (key.startsWith(drafts)) map.delete(key);
	}

	function commit() {
		return parseSnapshot(native.write(JSON.stringify({...snapshot, values: Object.fromEntries(values)})));
	}

	function commitPending() {
		try {
			return commit();
		} catch (error) {
			const latest = parseSnapshot(native.read());
			if (latest.revision === snapshot.revision || !stillConnected()) throw error;
			const merged = new Map(Object.entries(latest.values));
			const purgedSinceRead = (prefix: string) => latest.values[PURGE_MARKER + prefix] !== snapshot.values[PURGE_MARKER + prefix];
			if (purgePrefix && purgedSinceRead(purgePrefix)) purgePrefix = undefined;
			purge(merged, latest.revision);
			for (const key of pending) {
				const prefix = privatePrefix(key);
				if (prefix && purgedSinceRead(prefix)) {
					pending.delete(key);
					continue;
				}
				const value = values.get(key);
				if (value === undefined) merged.delete(key);
				else merged.set(key, value);
			}
			values = merged;
			snapshot = latest;
			return pending.size || purgePrefix ? commit() : latest;
		}
	}

	function flush(): boolean {
		if (!pending.size && !purgePrefix) return true;
		clearTimeout(timer);
		timer = undefined;
		try {
			snapshot = commitPending();
			pending.clear();
			purgePrefix = undefined;
			return true;
		} catch (error) {
			console.warn('Not stored:', error);
			return false;
		}
	}

	const changed = (key: string) => {
		pending.add(key);
		if (timer === undefined) firstChange = Date.now();
		clearTimeout(timer);
		timer = setTimeout(flush, Math.min(COMMIT_AFTER_MS, Math.max(0, firstChange + MAX_COMMIT_DELAY_MS - Date.now())));
	};

	return {
		getItem: key => values.get(key) ?? null,
		setItem(key, value) {
			const text = String(value);
			if (values.get(key) === text) return;
			values.set(key, text);
			changed(key);
		},
		removeItem(key) {
			if (values.delete(key)) changed(key);
		},
		keys: () => [...values.keys()],
		purgeSession(server) {
			purgePrefix = server + '|';
			purge(values, snapshot.revision);
			pending.delete(purgePrefix + THEME_STORE_KEY);
			return flush();
		},
		flush,
	};
}

export function openHostStorage(stillConnected: () => boolean): HostStorage {
	return createHostStorage(nativeStorage(), stillConnected);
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
