const DRAFT_PREFIX = 'oxide-chat-draft:';

export function chatDraftKey(chatId: string | null | undefined): string {
	return `${DRAFT_PREFIX}${chatId || 'new'}`;
}

export function loadChatDraft(chatId: string | null | undefined): string {
	if (typeof window === 'undefined') return '';
	try {
		return localStorage.getItem(chatDraftKey(chatId)) ?? '';
	} catch {
		return '';
	}
}

export function saveChatDraft(chatId: string | null | undefined, text: string): void {
	if (typeof window === 'undefined') return;
	try {
		const key = chatDraftKey(chatId);
		if (text.length > 0) localStorage.setItem(key, text);
		else localStorage.removeItem(key);
	} catch {}
}

export function clearChatDraft(chatId: string | null | undefined): void {
	if (typeof window === 'undefined') return;
	try {
		localStorage.removeItem(chatDraftKey(chatId));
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
