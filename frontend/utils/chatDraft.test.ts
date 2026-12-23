import {describe, expect, it} from 'bun:test';
import {chatDraftKey, clearAllChatDrafts, clearChatDraft, loadChatDraft, saveChatDraft} from './chatDraft';

describe('chatDraft', () => {
	it('builds per-chat and new-chat storage keys', () => {
		expect(chatDraftKey(null)).toBe('oxide-chat-draft:new');
		expect(chatDraftKey(undefined)).toBe('oxide-chat-draft:new');
		expect(chatDraftKey('')).toBe('oxide-chat-draft:new');
		expect(chatDraftKey('chat-123')).toBe('oxide-chat-draft:chat-123');
	});

	it('degrades gracefully without window/localStorage', () => {
		expect(loadChatDraft('chat-123')).toBe('');
		expect(() => saveChatDraft('chat-123', 'hello')).not.toThrow();
		expect(() => clearChatDraft('chat-123')).not.toThrow();
	});

	it('saves, loads, updates, and clears drafts with localStorage', () => {
		const backing = new Map<string, string>();
		const mockStorage = {
			getItem: (k: string) => backing.get(k) ?? null,
			setItem: (k: string, v: string) => void backing.set(k, v),
			removeItem: (k: string) => void backing.delete(k),
		};
		(globalThis as any).window = {};
		(globalThis as any).localStorage = mockStorage;
		try {
			saveChatDraft(null, 'draft for new chat');
			saveChatDraft('c1', 'draft for c1');
			expect(loadChatDraft(null)).toBe('draft for new chat');
			expect(loadChatDraft('c1')).toBe('draft for c1');

			saveChatDraft('c1', '');
			expect(backing.has('oxide-chat-draft:c1')).toBe(false);
			expect(loadChatDraft('c1')).toBe('');

			clearChatDraft(null);
			expect(loadChatDraft(null)).toBe('');
		} finally {
			delete (globalThis as any).window;
			delete (globalThis as any).localStorage;
		}
	});

	it('clears every draft and nothing else', () => {
		const storage: Record<string, any> = Object.create({
			removeItem(k: string) {
				delete storage[k];
			},
		});
		Object.assign(storage, {'oxide-chat-draft:new': 'a', 'oxide-chat-draft:c1': 'b', 'other-setting': 'keep'});
		(globalThis as any).window = {};
		(globalThis as any).localStorage = storage;
		try {
			clearAllChatDrafts();
			expect(Object.keys(storage)).toEqual(['other-setting']);
		} finally {
			delete (globalThis as any).window;
			delete (globalThis as any).localStorage;
		}
	});
});
