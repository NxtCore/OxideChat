import type {ChatProtocol} from './ChatProtocol';

export const CHAT_PROTOCOLS: ChatProtocol[] = ['chat', 'responses', 'messages'];

export const DECISION_PROTOCOLS: ChatProtocol[] = ['decisions', 'systemone'];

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
};

/** The decision protocol each provider kind serves without listing it; null for the others. */
export const KIND_DECISION_PROTOCOL: Record<string, ChatProtocol | null> = {
	OPENAI: 'decisions',
	OPENAI_COMPAT: null,
	OPENROUTER: null,
	ANTHROPIC: null,
	GOOGLE: null,
	CUSTOM: null,
	CORTECS: 'decisions',
	MISTRAL: 'decisions',
};

/** The path Omniference appends to a provider's base URL for each protocol. */
export const UPSTREAM_PATHS: Record<ChatProtocol, string> = {
	chat: '/v1/chat/completions',
	responses: '/v1/responses',
	messages: '/v1/messages',
	decisions: '/v1/decisions',
	systemone: '/v1/systemone',
};
