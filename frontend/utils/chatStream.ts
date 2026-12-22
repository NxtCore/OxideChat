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
 * - Unsaved failed assistant message whose preceding user message IS persisted: passes the `regenerate_from_message_id`
 *   of the failed attempt, if it was a regeneration, and `skip_user_message: true`, and removes only the failed placeholder.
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
		regenerateFromMessageId: targetPersisted ? targetMessage.id : targetMessage.regenerate_from_message_id,
	};
}

/**
 * Merges a running or failed stream's user and assistant messages onto persisted server messages
 * when its chat is loaded again. A regeneration takes the place of the answer it replaces.
 */
export function mergeActiveStreamMessages(persistedMessages: ChatMessage[], stream: ActiveChatStream | undefined): ChatMessage[] {
	if (!stream) return persistedMessages;

	const {userMessage, assistantMessage} = stream;
	if (isPersistedMessageId(assistantMessage.id)) {
		const saved = persistedMessages.find(m => m.id === assistantMessage.id);
		if (saved) saved.stream_error = assistantMessage.stream_error;
		return persistedMessages;
	}

	const replacedIndex = persistedMessages.findIndex(m => m.id === assistantMessage.regenerate_from_message_id);
	const merged = replacedIndex === -1 ? [...persistedMessages] : persistedMessages.slice(0, replacedIndex);
	if (userMessage && !merged.some(m => m.id === userMessage.id)) merged.push(userMessage);
	if (!stream.arenaRound) merged.push(assistantMessage);
	return merged;
}

/** The server's message in a non-2xx stream response, or null for bodies that are not its JSON errors, such as a proxy's HTML page. */
export function extractStreamErrorMessage(bodyText: string): string | null {
	try {
		const parsed = JSON.parse(bodyText);
		const message = parsed?.errors?.[0]?.message ?? parsed?.message;
		return typeof message === 'string' && message.trim() ? message.trim() : null;
	} catch {
		return null;
	}
}
