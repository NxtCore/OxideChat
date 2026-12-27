import {useNuxtApp} from '../../lib/nuxt';
import {useMainStore} from '../../stores';
import type {ChatSearchResult, ImportChatsResponse, PaginatedResponse} from '../../../frontend/types/chat';
import {errorMessage} from '../../utils/format';

export interface ChatSearchQuery {
	q: string;
	page: number;
	size: number;
	workspace_id?: string;
	include_archived?: boolean;
}

export const searchChats = (query: ChatSearchQuery) => useNuxtApp().$customFetch<PaginatedResponse<ChatSearchResult>>('/api/v1/chats/search', {query});

export const importChats = (json: string, workspaceId?: string) =>
	useNuxtApp().$customFetch<ImportChatsResponse>('/api/v1/chats/import', {
		method: 'POST',
		query: {workspace_id: workspaceId},
		headers: {'Content-Type': 'application/json'},
		body: json,
	});

/** The translated reason an import file was refused, else the server's message. */
export function chatImportErrorMessage(error: any): string {
	const store = useMainStore();
	const reason = error?.data?.errors?.[0]?.details?.reason;
	return reason ? store.getTranslation(`chat.import.error.${reason}`) : errorMessage(error, store.getTranslation('chat.import.error.failed'));
}
