import type {Chat} from '~/types/chat';

export interface ChatListCursor {
	pinned: boolean;
	updated_at: string;
	id: string;
}

export function cursorFromPage(items: Chat[]): ChatListCursor | null {
	const last = items[items.length - 1];
	return last ? {pinned: last.is_pinned, updated_at: last.updated_at, id: last.id} : null;
}

export function chatBelongsToShownList(chat: Chat, activeWorkspaceId: string | null, defaultWorkspaceId: string | null | undefined): boolean {
	if (chat.subagent || chat.is_archived) return false;
	if (!activeWorkspaceId) return true;
	if (chat.workspace_id === activeWorkspaceId) return true;
	return chat.workspace_id === null && defaultWorkspaceId === activeWorkspaceId;
}

export function compareChats(a: Chat, b: Chat): number {
	if (a.is_pinned !== b.is_pinned) return a.is_pinned ? -1 : 1;
	const byUpdatedAt = new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
	if (byUpdatedAt !== 0) return byUpdatedAt;
	if (a.id === b.id) return 0;
	return a.id < b.id ? 1 : -1;
}

export function insertChatSorted(chats: Chat[], chat: Chat): void {
	const index = chats.findIndex(existing => compareChats(chat, existing) < 0);
	if (index === -1) chats.push(chat);
	else chats.splice(index, 0, chat);
}
