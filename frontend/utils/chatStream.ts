import type {ActiveChatStream, ChatMessage} from '~/types/chat';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Returns true when a message ID is a persisted server UUID rather than a client placeholder. */
export function isPersistedMessageId(id: string | null | undefined): boolean {
	return typeof id === 'string' && UUID_REGEX.test(id);
}

/** Converts a temporary streaming message ID to a failed client ID while leaving client_id untouched. */
export function toFailedMessageId(id: string): string {
	if (id.startsWith('failed-')) return id;
	if (id.startsWith('streaming-')) return `failed-${id.slice('streaming-'.length)}`;
	return `failed-${id}`;
}

export interface RetryTurnParams {
	userMessage: ChatMessage;
	sliceIndex: number;
	skipUserMessage: boolean;
	regenerateFromMessageId: string | undefined;
}

/**
 * Computes the slice point and stream request flags for retrying or regenerating an assistant turn.
 *
 * - Persisted assistant message: omits nothing, passes `regenerate_from_message_id` and `skip_user_message: true`.
 * - Unsaved failed assistant message whose preceding user message IS persisted: omits `regenerate_from_message_id`,
 *   passes `skip_user_message: true`, and removes only the failed assistant placeholder.
 * - Unsaved failed assistant message whose preceding user message is NOT persisted: omits `regenerate_from_message_id`,
 *   passes `skip_user_message: false`, and removes both unsaved placeholders so the prompt is resent cleanly.
 */
export function buildRetryParams(messages: ChatMessage[], targetMessageId: string): RetryTurnParams | null {
	const currentIndex = messages.findIndex(m => m.id === targetMessageId);
	if (currentIndex <= 0) return null;

	const targetMessage = messages[currentIndex];
	if (!targetMessage) return null;

	let userIndex = -1;
	for (let i = currentIndex - 1; i >= 0; i--) {
		if (messages[i]?.role === 'user') {
			userIndex = i;
			break;
		}
	}

	if (userIndex === -1) return null;
	const userMessage = messages[userIndex];
	if (!userMessage || (!userMessage.content && !userMessage.content_parts?.length)) return null;

	const userPersisted = isPersistedMessageId(userMessage.id);
	const targetPersisted = isPersistedMessageId(targetMessage.id);

	return {
		userMessage,
		sliceIndex: userPersisted ? currentIndex : userIndex,
		skipUserMessage: userPersisted,
		regenerateFromMessageId: targetPersisted ? targetMessage.id : undefined,
	};
}

/**
 * Merges an in-flight stream's live user and assistant messages onto persisted server messages
 * when navigating back to a streaming chat.
 */
export function mergeActiveStreamMessages(persistedMessages: ChatMessage[], activeStream: ActiveChatStream | undefined): ChatMessage[] {
	if (!activeStream) return persistedMessages;

	const merged = [...persistedMessages];

	if (activeStream.userMessage && !merged.some(m => m.id === activeStream.userMessage!.id)) {
		merged.push(activeStream.userMessage);
	}

	if (!activeStream.arenaRound && !merged.some(m => m.id === activeStream.assistantMessage.id)) {
		merged.push(activeStream.assistantMessage);
	}

	return merged;
}

/** Extracts a human-readable error message from a non-2xx HTTP stream response body. */
export function extractStreamErrorMessage(status: number, bodyText: string, statusText?: string): string {
	const trimmed = bodyText.trim();
	if (trimmed) {
		try {
			const parsed = JSON.parse(trimmed);
			const candidate = parsed?.message ?? parsed?.error?.message ?? (typeof parsed?.error === 'string' ? parsed.error : null);
			if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
		} catch {
			if (trimmed.length <= 300) return trimmed;
		}
	}
	return statusText ? `HTTP ${status} ${statusText}` : `Stream request failed (HTTP ${status})`;
}
