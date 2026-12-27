import {useNuxtApp} from '../../lib/nuxt';
import type {ChatShareResponse, CreateChatShareRequest, SharedChatResponse, UpdateChatShareRequest} from '../../../frontend/types/chat';

export async function getChatShare(chatId: string): Promise<ChatShareResponse | null> {
	const {$customFetch} = useNuxtApp();
	return await $customFetch<ChatShareResponse | null>(`/api/v1/chats/${chatId}/share`);
}

export async function createChatShare(chatId: string, body: CreateChatShareRequest): Promise<ChatShareResponse> {
	const {$customFetch} = useNuxtApp();
	return await $customFetch<ChatShareResponse>(`/api/v1/chats/${chatId}/share`, {
		method: 'POST',
		body,
	});
}

export async function updateChatShare(chatId: string, body: UpdateChatShareRequest): Promise<ChatShareResponse> {
	const {$customFetch} = useNuxtApp();
	return await $customFetch<ChatShareResponse>(`/api/v1/chats/${chatId}/share`, {
		method: 'PATCH',
		body,
	});
}

export async function revokeChatShare(chatId: string): Promise<void> {
	const {$customFetch} = useNuxtApp();
	await $customFetch(`/api/v1/chats/${chatId}/share`, {
		method: 'DELETE',
	});
}

export async function getSharedChat(token: string): Promise<SharedChatResponse> {
	const {$customFetch} = useNuxtApp();
	return await $customFetch<SharedChatResponse>(`/api/v1/shares/${encodeURIComponent(token)}`);
}
