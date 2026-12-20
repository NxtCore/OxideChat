import {describe, expect, test} from 'bun:test';
import {formatChatAsJson, formatChatAsMarkdown, sanitizeFilename, splitHighlightSegments} from './chatExport';
import type {ChatWithMessages} from '~/types/chat';

function makeChatData(): ChatWithMessages {
	return {
		chat: {
			id: 'chat-123',
			workspace_id: null,
			title: 'Rust Async Guide',
			is_pinned: false,
			is_archived: false,
			sampling: {},
			subagent_model_id: null,
			message_count: 2,
			last_message_at: '2026-01-01T10:01:00Z',
			created_at: '2026-01-01T10:00:00Z',
			updated_at: '2026-01-01T10:01:00Z',
		},
		messages: [
			{
				id: 'm1',
				role: 'user',
				content: 'How does Tokio work?',
				reasoning_content: null,
				model_id: null,
				model_key: null,
				cost_details: {input: null, output: null, reasoning: null, total: null},
				usage_details: {input_tokens: null, output_tokens: null, reasoning_tokens: null, latency_ms: null, reasoning_latency_ms: null},
				reasoning_details: {effort: null, budget_tokens: null},
				request_settings: {},
				tool_calls: [],
				created_at: '2026-01-01T10:00:00Z',
				parent_id: null,
				fork_index: 1,
				sibling_count: 1,
			},
			{
				id: 'm2',
				role: 'assistant',
				content: 'Tokio is an asynchronous runtime for Rust.',
				reasoning_content: 'Think about work-stealing executors.',
				model_id: null,
				model_key: null,
				cost_details: {input: null, output: null, reasoning: null, total: null},
				usage_details: {input_tokens: null, output_tokens: null, reasoning_tokens: null, latency_ms: null, reasoning_latency_ms: null},
				reasoning_details: {effort: null, budget_tokens: null},
				request_settings: {},
				tool_calls: [],
				created_at: '2026-01-01T10:01:00Z',
				parent_id: 'm1',
				fork_index: 1,
				sibling_count: 1,
			},
		],
		pending_arena_round: null,
		subagents: [],
		parent: null,
	};
}

describe('chatExport', () => {
	test('formats Markdown with H1 title, timestamp, reasoning, and turns', () => {
		const md = formatChatAsMarkdown(makeChatData(), undefined, '2026-01-02T00:00:00Z');
		expect(md).toContain('# Rust Async Guide');
		expect(md).toContain('_Exported at 2026-01-02T00:00:00Z_');
		expect(md).toContain('## User\n\nHow does Tokio work?');
		expect(md).toContain('## Assistant\n\n<details>\n<summary>Reasoning</summary>\n\nThink about work-stealing executors.\n\n</details>\n\nTokio is an asynchronous runtime for Rust.');
	});

	test('formats JSON with target chat metadata and messages', () => {
		const raw = formatChatAsJson(makeChatData(), m => `[fmt] ${m.content}`, '2026-01-02T00:00:00Z');
		const parsed = JSON.parse(raw);
		expect(parsed.chat.id).toBe('chat-123');
		expect(parsed.messages).toHaveLength(2);
		expect(parsed.messages[0].content).toBe('How does Tokio work?');
		expect(parsed.messages[1].content).toBe('[fmt] Tokio is an asynchronous runtime for Rust.');
		expect(parsed.exported_at).toBe('2026-01-02T00:00:00Z');
	});

	test('sanitizes filenames cleanly', () => {
		expect(sanitizeFilename('Rust / Async: Guide!', 'abc')).toBe('rust-async-guide');
		expect(sanitizeFilename('   ', 'abc')).toBe('chat-abc');
	});

	test('splits highlight segments safely without HTML injection', () => {
		const segments = splitHighlightSegments('Debug <script> kubernetes pods', 'kubernetes');
		expect(segments).toEqual([
			{text: 'Debug <script> ', highlighted: false},
			{text: 'kubernetes', highlighted: true},
			{text: ' pods', highlighted: false},
		]);
	});
});
