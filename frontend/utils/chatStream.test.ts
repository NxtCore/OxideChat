import {describe, expect, test} from 'bun:test';
import type {ActiveChatStream, ChatMessage} from '../types/chat';
import {buildRetryParams, extractStreamErrorMessage, isPersistedMessageId, mergeActiveStreamMessages, toFailedMessageId} from './chatStream';

function makeMessage(overrides: Partial<ChatMessage> & {id: string; role: 'user' | 'assistant'}): ChatMessage {
	return {
		client_id: overrides.id,
		content: '',
		reasoning_content: null,
		model_id: 'model-1',
		model_key: 'model-1',
		cost_details: {input: null, output: null, reasoning: null, total: null},
		usage_details: {input_tokens: null, output_tokens: null, reasoning_tokens: null, latency_ms: null, reasoning_latency_ms: null},
		reasoning_details: {effort: null, budget_tokens: null},
		request_settings: {},
		tool_calls: [],
		created_at: '2026-01-01T00:00:00.000Z',
		parent_id: null,
		fork_index: 1,
		sibling_count: 1,
		...overrides,
	};
}

describe('isPersistedMessageId', () => {
	test('accepts standard UUIDs', () => {
		expect(isPersistedMessageId('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
		expect(isPersistedMessageId('ABCDEF12-3456-7890-ABCD-EF1234567890')).toBe(true);
	});

	test('rejects client placeholder IDs and empty values', () => {
		expect(isPersistedMessageId('streaming-1700000000000-abcde')).toBe(false);
		expect(isPersistedMessageId('failed-1700000000000-abcde')).toBe(false);
		expect(isPersistedMessageId('user-1700000000000-abcde')).toBe(false);
		expect(isPersistedMessageId('')).toBe(false);
		expect(isPersistedMessageId(null)).toBe(false);
		expect(isPersistedMessageId(undefined)).toBe(false);
	});
});

describe('toFailedMessageId', () => {
	test('replaces streaming- prefix with failed- and is idempotent', () => {
		expect(toFailedMessageId('streaming-12345-abc')).toBe('failed-12345-abc');
		expect(toFailedMessageId('failed-12345-abc')).toBe('failed-12345-abc');
		expect(toFailedMessageId('custom-id')).toBe('failed-custom-id');
	});
});

describe('buildRetryParams', () => {
	const persistedUserId = '11111111-1111-1111-1111-111111111111';
	const persistedAssistantId = '22222222-2222-2222-2222-222222222222';

	test('keeps regenerate_from_message_id and skipUserMessage=true for persisted assistant message', () => {
		const messages = [
			makeMessage({id: persistedUserId, role: 'user', content: 'Hello'}),
			makeMessage({id: persistedAssistantId, role: 'assistant', content: 'Hi there'}),
		];
		const params = buildRetryParams(messages, persistedAssistantId);
		expect(params).not.toBeNull();
		expect(params?.sliceIndex).toBe(1);
		expect(params?.skipUserMessage).toBe(true);
		expect(params?.regenerateFromMessageId).toBe(persistedAssistantId);
		expect(params?.userMessage.id).toBe(persistedUserId);
	});

	test('omits regenerate_from_message_id and keeps skipUserMessage=true when user message is persisted but assistant failed', () => {
		const messages = [
			makeMessage({id: persistedUserId, role: 'user', content: 'Explain Rust'}),
			makeMessage({
				id: 'failed-123',
				client_id: 'streaming-123',
				role: 'assistant',
				content: 'Partial answer',
				stream_error: {code: 'upstream_error', message: 'Rate limited', retryable: true},
			}),
		];
		const params = buildRetryParams(messages, 'failed-123');
		expect(params).not.toBeNull();
		expect(params?.sliceIndex).toBe(1);
		expect(params?.skipUserMessage).toBe(true);
		expect(params?.regenerateFromMessageId).toBeUndefined();
	});

	test('removes both unsaved placeholders and sets skipUserMessage=false when user message was not persisted', () => {
		const messages = [
			makeMessage({id: 'user-123', role: 'user', content: 'Unsaved prompt'}),
			makeMessage({
				id: 'failed-123',
				client_id: 'streaming-123',
				role: 'assistant',
				content: '',
				stream_error: {code: 'network_error', message: 'Failed to fetch', retryable: true},
			}),
		];
		const params = buildRetryParams(messages, 'failed-123');
		expect(params).not.toBeNull();
		expect(params?.sliceIndex).toBe(0);
		expect(params?.skipUserMessage).toBe(false);
		expect(params?.regenerateFromMessageId).toBeUndefined();
		expect(params?.userMessage.content).toBe('Unsaved prompt');
	});

	test('returns null when no preceding user message exists', () => {
		const messages = [makeMessage({id: 'failed-1', role: 'assistant', content: 'orphan'})];
		expect(buildRetryParams(messages, 'failed-1')).toBeNull();
	});
});

describe('mergeActiveStreamMessages', () => {
	const savedUserId = '11111111-1111-1111-1111-111111111111';

	test('appends unsaved user and streaming assistant messages when returning mid-stream', () => {
		const persisted = [makeMessage({id: '00000000-0000-0000-0000-000000000001', role: 'user', content: 'Earlier'})];
		const stream: ActiveChatStream = {
			chatId: 'chat-a',
			userMessage: makeMessage({id: 'user-1', role: 'user', content: 'New prompt'}),
			assistantMessage: makeMessage({id: 'streaming-1', role: 'assistant', content: 'Live token'}),
			arenaRound: null,
			waitingForAgents: false,
			contextTokens: 42,
		};

		const merged = mergeActiveStreamMessages(persisted, stream);
		expect(merged.map(m => m.id)).toEqual(['00000000-0000-0000-0000-000000000001', 'user-1', 'streaming-1']);
	});

	test('does not duplicate user message once persisted on server', () => {
		const persisted = [makeMessage({id: savedUserId, role: 'user', content: 'Saved prompt'})];
		const stream: ActiveChatStream = {
			chatId: 'chat-a',
			userMessage: makeMessage({id: savedUserId, client_id: 'user-1', role: 'user', content: 'Saved prompt'}),
			assistantMessage: makeMessage({id: 'streaming-1', role: 'assistant', content: 'Partial...'}),
			arenaRound: null,
			waitingForAgents: false,
			contextTokens: 100,
		};

		const merged = mergeActiveStreamMessages(persisted, stream);
		expect(merged.map(m => m.id)).toEqual([savedUserId, 'streaming-1']);
	});

	test('omits assistant placeholder when arena round is active', () => {
		const persisted = [makeMessage({id: savedUserId, role: 'user', content: 'Arena prompt'})];
		const stream: ActiveChatStream = {
			chatId: 'chat-a',
			userMessage: makeMessage({id: savedUserId, role: 'user', content: 'Arena prompt'}),
			assistantMessage: makeMessage({id: 'streaming-1', role: 'assistant', content: ''}),
			arenaRound: {
				id: 'round-1',
				user_message_id: savedUserId,
				decided: false,
				stream_responses: true,
				show_reasoning: false,
				candidates: [],
			},
			waitingForAgents: false,
			contextTokens: null,
		};

		const merged = mergeActiveStreamMessages(persisted, stream);
		expect(merged.map(m => m.id)).toEqual([savedUserId]);
	});
});

describe('extractStreamErrorMessage', () => {
	test('extracts message from JSON error shapes', () => {
		expect(extractStreamErrorMessage(429, JSON.stringify({message: 'Too many requests'}))).toBe('Too many requests');
		expect(extractStreamErrorMessage(502, JSON.stringify({error: {message: 'Upstream timeout'}}))).toBe('Upstream timeout');
		expect(extractStreamErrorMessage(400, JSON.stringify({error: 'Bad request'}))).toBe('Bad request');
	});

	test('falls back to plain text or HTTP status', () => {
		expect(extractStreamErrorMessage(503, 'Service unavailable')).toBe('Service unavailable');
		expect(extractStreamErrorMessage(500, '', 'Internal Server Error')).toBe('HTTP 500 Internal Server Error');
		expect(extractStreamErrorMessage(504, '')).toBe('Stream request failed (HTTP 504)');
	});
});
