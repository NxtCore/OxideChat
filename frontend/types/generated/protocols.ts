import type {ChatProtocol} from './ChatProtocol';

export const CHAT_PROTOCOLS: ChatProtocol[] = ['chat', 'responses', 'messages'];

/** The chat protocol each provider kind speaks itself; null for kinds with an API of their own. */
export const KIND_CHAT_PROTOCOL: Record<string, ChatProtocol | null> = {
	OPENAI: 'responses',
	OPENAI_COMPAT: 'chat',
	OPENROUTER: 'responses',
	ANTHROPIC: 'messages',
	GOOGLE: null,
	CUSTOM: null,
	CORTECS: 'responses',
	MISTRAL: 'responses',
	SYSTEM_ONE: null,
};

/** The path Omniference appends to a provider's base URL for each chat protocol. */
export const UPSTREAM_PATHS: Record<ChatProtocol, string> = {
	chat: '/v1/chat/completions',
	responses: '/v1/responses',
	messages: '/v1/messages',
};
