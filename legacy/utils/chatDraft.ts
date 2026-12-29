export const DRAFT_PREFIX = 'oxide-chat-draft:';
export const ACTIVE_WORKSPACE_KEY = 'oxide-active-workspace';

interface DraftStorage {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
	removeItem(key: string): void;
	keys?(): string[];
	readonly length?: number;
	key?(index: number): string | null;
}

function getStorage(): DraftStorage | null {
	try {
		return (globalThis as {localStorage?: DraftStorage}).localStorage ?? null;
	} catch {}
	return null;
}

function storageKeys(storage: DraftStorage): string[] {
	if (typeof storage.keys === 'function') return storage.keys();
	if (typeof storage.length === 'number' && typeof storage.key === 'function') {
		const keys: string[] = [];
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key !== null) keys.push(key);
		}
		return keys;
	}
	return Object.keys(storage).filter(k => {
		try {
			return typeof (storage as any)[k] === 'string';
		} catch {
			return false;
		}
	});
}

export function chatDraftKey(userId: string, chatId: string | null | undefined): string {
	return `${DRAFT_PREFIX}${userId}:${chatId || 'new'}`;
}

export function loadChatDraft(userId: string, chatId: string | null | undefined): string {
	const storage = getStorage();
	if (!storage) return '';
	try {
		return storage.getItem(chatDraftKey(userId, chatId)) ?? '';
	} catch {
		return '';
	}
}

export function saveChatDraft(userId: string, chatId: string | null | undefined, text: string): void {
	const storage = getStorage();
	if (!storage) return;
	try {
		const key = chatDraftKey(userId, chatId);
		if (text.length > 0) storage.setItem(key, text);
		else storage.removeItem(key);
	} catch {}
}

export function clearChatDraft(userId: string, chatId: string | null | undefined): void {
	const storage = getStorage();
	if (!storage) return;
	try {
		storage.removeItem(chatDraftKey(userId, chatId));
	} catch {}
}

export function clearAllChatDrafts(): void {
	const storage = getStorage();
	if (!storage) return;
	try {
		for (const key of storageKeys(storage)) {
			if (key.startsWith(DRAFT_PREFIX)) storage.removeItem(key);
		}
	} catch {}
}
