import {describe, expect, test} from 'bun:test';
import {formatChatAsJson, formatChatAsMarkdown, sanitizeFilename, type ExportTranslate} from './chatExport';
import type {ChatWithMessages} from '~/types/chat';

const translations: Record<string, string> = {
	'chat.export.untitled': 'Untitled chat',
	'chat.export.exported_at': 'Exported on {date}',
	'chat.export.role.user': 'User',
	'chat.export.role.assistant': 'Assistant',
	'chat.export.role.system': 'System',
	'chat.export.reasoning': 'Reasoning',
};

const t: ExportTranslate = (key, args = {}) => (translations[key] ?? key).replace(/{(\w+)}/g, (match, name) => args[name] ?? match);

function makeChatData(): ChatWithMessages {
	return {
		chat: {
			id: 'chat-123',
			workspace_id: null,
			title: 'Rust Async Guide',
			is_pinned: false,
			is_archived: false,
			branched_from_chat_id: null,
			branched_from_message_id: null,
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
		const md = formatChatAsMarkdown(makeChatData(), t, undefined, '2026-01-02T00:00:00Z');
		expect(md).toContain('# Rust Async Guide');
		expect(md).toContain('_Exported on 2026-01-02T00:00:00Z_');
		expect(md).toContain('## User\n\nHow does Tokio work?');
		expect(md).toContain('## Assistant\n\n<details>\n<summary>Reasoning</summary>\n\nThink about work-stealing executors.\n\n</details>\n\nTokio is an asynchronous runtime for Rust.');
	});

	test('formats Markdown with the translated untitled title', () => {
		const data = makeChatData();
		data.chat.title = null;
		const md = formatChatAsMarkdown(data, t, undefined, '2026-01-02T00:00:00Z');
		expect(md).toContain('# Untitled chat');
	});

	test('names the attachments of a message without text', () => {
		const data = makeChatData();
		data.messages[0]!.content = '';
		data.messages[0]!.content_parts = [
			{type: 'image', image_id: 'img-1'},
			{type: 'file', attachment_id: 'file-1', filename: 'report.pdf'},
		];
		const md = formatChatAsMarkdown(data, t, undefined, '2026-01-02T00:00:00Z');
		expect(md).toContain('## User\n\n📎  \n📎 report.pdf\n\n## Assistant');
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
		expect(sanitizeFilename('Über Müller', 'abc')).toBe('uber-muller');
		expect(sanitizeFilename('   ', 'abc')).toBe('chat-abc');
	});
});
