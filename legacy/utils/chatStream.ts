import type {ActiveChatStream, ChatMessage} from '~/types/chat';
import type {ComposerModel} from '~/types/presets';
import {sessionEpoch} from './inflight';

export function composerNeedsReset(request: {id: string; epoch: number}, active: object | null, chatId: string | null | undefined) {
	return request.epoch === sessionEpoch() && active === request && chatId === request.id;
}

export interface TurnSettings {
	selectedModel: ComposerModel | null;
	reasoningEffort: string | null;
	reasoningBudget: number | null;
	enabledTools: string[];
	selectedProviderSlug: string | null;
	providerRoutingMode: 'prefer' | 'lock';
}

interface TurnInput {
	content: string;
	parts?: any[];
	skipUserMessage: boolean;
	regenerateFromMessageId?: string;
	knowledgeBaseIds?: string[];
	excluded: string[];
}

export function newMessage(modelStore: TurnSettings, chatId: string, id: string, {role, content, parts}: Pick<TurnInput, 'content' | 'parts'> & {role: 'user' | 'assistant'}): ChatMessage {
	const modelKey = modelStore.selectedModel?.model_id ?? '';
	return {
		id,
		chat_id: chatId,
		client_id: id,
		role,
		content,
		reasoning_content: null,
		model_id: modelKey,
		model_key: modelKey,
		cost_details: {input: null, output: null, reasoning: null, total: null},
		usage_details: {input_tokens: null, output_tokens: null, reasoning_tokens: null, latency_ms: null, reasoning_latency_ms: null},
		reasoning_details: {effort: modelStore.reasoningEffort, budget_tokens: modelStore.reasoningBudget},
		request_settings: {
			model_key: modelKey,
			provider_slug: modelStore.selectedProviderSlug,
			provider_routing_mode: modelStore.providerRoutingMode,
			enabled_tools: [...modelStore.enabledTools],
		},
		tool_calls: [],
		...(role === 'assistant' ? {content_parts: [], ui_state: {}} : parts && parts.length > 0 ? {content_parts: parts} : {}),
		created_at: new Date().toISOString(),
		parent_id: null,
		fork_index: 1,
		sibling_count: 1,
	};
}

export function captureChatTurn(modelStore: TurnSettings, {content, parts, skipUserMessage, regenerateFromMessageId, knowledgeBaseIds, excluded}: TurnInput) {
	const myEpoch = sessionEpoch();
	const model = modelStore.selectedModel;
	const settings: TurnSettings = {
		selectedModel: model,
		reasoningEffort: modelStore.reasoningEffort,
		reasoningBudget: modelStore.reasoningBudget,
		selectedProviderSlug: modelStore.selectedProviderSlug,
		providerRoutingMode: modelStore.providerRoutingMode,
		enabledTools: [...modelStore.enabledTools],
	};
	const body = {
		content,
		model_key: model?.model_id,
		reasoning_effort: settings.reasoningEffort || undefined,
		reasoning_budget_tokens: settings.reasoningBudget || undefined,
		tools_enabled: settings.enabledTools.length ? settings.enabledTools : undefined,
		skip_user_message: skipUserMessage,
		regenerate_from_message_id: regenerateFromMessageId,
		provider_slug: settings.selectedProviderSlug || undefined,
		provider_routing_mode: settings.selectedProviderSlug ? settings.providerRoutingMode : undefined,
		knowledge_base_ids: knowledgeBaseIds,
		excluded_mcp_connection_ids: [...excluded],
		parts: parts?.length ? parts : undefined,
	};
	return {myEpoch, settings, body};
}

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
 * What to send again for an answer, or null when it cannot be retried. An unsaved answer can only be retried while it is
 * the last message: the server adds a new answer at the end of the chat.
 */
export function buildRetryParams(messages: ChatMessage[], targetMessageId: string): RetryTurnParams | null {
	const currentIndex = messages.findIndex(m => m.id === targetMessageId);
	const targetMessage = messages[currentIndex];
	if (!targetMessage) return null;
	const targetPersisted = isPersistedMessageId(targetMessage.id);
	if (!targetPersisted && currentIndex !== messages.length - 1) return null;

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

	return {
		userMessage,
		sliceIndex: userPersisted ? currentIndex : userIndex,
		skipUserMessage: userPersisted,
		regenerateFromMessageId: targetPersisted ? targetMessage.id : targetMessage.regenerate_from_message_id,
	};
}

/**
 * Merges a running or failed stream's user and assistant messages onto persisted server messages
 * when its chat is loaded again. A regeneration takes the place of the answer it replaces. A failed turn is left out when
 * the server answered its prompt after all, because it finished after the connection was lost.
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
	const promptSaved = !userMessage || persistedMessages.some(m => m.id === userMessage.id);
	if (assistantMessage.stream_error && replacedIndex === -1 && promptSaved && persistedMessages.at(-1)?.role === 'assistant') return persistedMessages;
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
