import type {Protocol} from './Protocol';

export const MODEL_TYPES = ['chat', 'embedding', 'reranking', 'transcription', 'speech', 'image', 'video', 'decision', 'systemone', 'ocr', 'moderation'] as const;

export const CHAT_PROTOCOLS: Protocol[] = ['chat', 'responses', 'messages'];

export const DECISION_PROTOCOLS: Protocol[] = ['decisions', 'systemone'];

/** The routes besides chat and decisions, each with one OpenAI-shaped wire format. */
export const MEDIA_PROTOCOLS: Protocol[] = ['embeddings', 'rerank', 'images', 'image_edits', 'transcriptions', 'translations', 'speech', 'ocr', 'completions', 'fim', 'moderations', 'chat_moderations', 'rerank_v2', 'stored_responses', 'conversations', 'videos'];

/** The chat protocol each provider kind speaks itself; null for kinds with an API of their own. */
export const KIND_CHAT_PROTOCOL: Record<string, Protocol | null> = {
	OPENAI: 'responses',
	OPENAI_COMPAT: 'chat',
	OPENROUTER: 'responses',
	ANTHROPIC: 'messages',
	GOOGLE: null,
	CUSTOM: null,
	CORTECS: 'responses',
	MISTRAL: 'responses',
	BEDROCK: null,
};

/** The protocols each provider kind serves 1:1 without listing them. */
export const KIND_OWN_PROTOCOLS: Record<string, Protocol[]> = {
	OPENAI: ['responses', 'decisions', 'embeddings', 'images', 'image_edits', 'transcriptions', 'translations', 'speech', 'moderations', 'stored_responses', 'conversations'],
	OPENAI_COMPAT: ['chat'],
	OPENROUTER: ['responses', 'systemone', 'embeddings', 'rerank', 'transcriptions', 'speech', 'completions'],
	ANTHROPIC: ['messages'],
	GOOGLE: [],
	CUSTOM: [],
	CORTECS: ['responses', 'decisions', 'systemone', 'embeddings', 'rerank', 'images', 'image_edits', 'transcriptions', 'speech', 'ocr'],
	MISTRAL: ['responses', 'embeddings', 'transcriptions', 'speech', 'ocr', 'fim', 'moderations', 'chat_moderations'],
	BEDROCK: [],
};

/** The routes each provider kind serves through an API of its own instead of the OpenAI shape. */
export const KIND_OWN_API: Record<string, Protocol[]> = {
	OPENAI: [],
	OPENAI_COMPAT: [],
	OPENROUTER: ['images', 'image_edits', 'videos'],
	ANTHROPIC: [],
	GOOGLE: ['embeddings', 'images', 'image_edits', 'videos'],
	CUSTOM: [],
	CORTECS: [],
	MISTRAL: [],
	BEDROCK: ['embeddings', 'images', 'rerank'],
};

/** The path Omniference appends to a provider's base URL for each protocol. */
export const UPSTREAM_PATHS: Record<Protocol, string> = {
	chat: '/v1/chat/completions',
	responses: '/v1/responses',
	messages: '/v1/messages',
	decisions: '/v1/decisions',
	systemone: '/v1/systemone',
	embeddings: '/v1/embeddings',
	rerank: '/v1/rerank',
	images: '/v1/images/generations',
	image_edits: '/v1/images/edits',
	transcriptions: '/v1/audio/transcriptions',
	translations: '/v1/audio/translations',
	speech: '/v1/audio/speech',
	ocr: '/v1/ocr',
	completions: '/v1/completions',
	fim: '/v1/fim/completions',
	moderations: '/v1/moderations',
	chat_moderations: '/v1/chat/moderations',
	rerank_v2: '/v2/rerank',
	stored_responses: '/v1/responses/{id}',
	conversations: '/v1/conversations',
	videos: '/v1/videos',
};
