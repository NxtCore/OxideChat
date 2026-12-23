const DRAFT_PREFIX = 'oxide-chat-draft:';

export function chatDraftKey(userId: string, chatId: string | null | undefined): string {
	return `${DRAFT_PREFIX}${userId}:${chatId || 'new'}`;
}

export function loadChatDraft(userId: string, chatId: string | null | undefined): string {
	if (typeof window === 'undefined') return '';
	try {
		return localStorage.getItem(chatDraftKey(userId, chatId)) ?? '';
	} catch {
		return '';
	}
}

export function saveChatDraft(userId: string, chatId: string | null | undefined, text: string): void {
	if (typeof window === 'undefined') return;
	try {
		const key = chatDraftKey(userId, chatId);
		if (text.length > 0) localStorage.setItem(key, text);
		else localStorage.removeItem(key);
	} catch {}
}

export function clearChatDraft(userId: string, chatId: string | null | undefined): void {
	if (typeof window === 'undefined') return;
	try {
		localStorage.removeItem(chatDraftKey(userId, chatId));
	} catch {}
}

export function clearAllChatDrafts(): void {
	if (typeof window === 'undefined') return;
	try {
		for (const key of Object.keys(localStorage)) {
			if (key.startsWith(DRAFT_PREFIX)) localStorage.removeItem(key);
		}
	} catch {}
}
