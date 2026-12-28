import {describe, expect, it} from 'bun:test';
import {chatDraftKey, clearAllChatDrafts, clearChatDraft, loadChatDraft, saveChatDraft} from './chatDraft';

describe('chatDraft', () => {
	it('builds per-user, per-chat and new-chat storage keys', () => {
		expect(chatDraftKey('user-1', null)).toBe('oxide-chat-draft:user-1:new');
		expect(chatDraftKey('user-1', undefined)).toBe('oxide-chat-draft:user-1:new');
		expect(chatDraftKey('user-1', '')).toBe('oxide-chat-draft:user-1:new');
		expect(chatDraftKey('user-1', 'chat-123')).toBe('oxide-chat-draft:user-1:chat-123');
		expect(chatDraftKey('user-2', 'chat-123')).toBe('oxide-chat-draft:user-2:chat-123');
	});

	it('degrades gracefully without window/localStorage', () => {
		expect(loadChatDraft('user-1', 'chat-123')).toBe('');
		expect(() => saveChatDraft('user-1', 'chat-123', 'hello')).not.toThrow();
		expect(() => clearChatDraft('user-1', 'chat-123')).not.toThrow();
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
			saveChatDraft('user-1', null, 'draft for new chat');
			saveChatDraft('user-1', 'c1', 'draft for c1');
			expect(loadChatDraft('user-1', null)).toBe('draft for new chat');
			expect(loadChatDraft('user-1', 'c1')).toBe('draft for c1');

			saveChatDraft('user-1', 'c1', '');
			expect(backing.has('oxide-chat-draft:user-1:c1')).toBe(false);
			expect(loadChatDraft('user-1', 'c1')).toBe('');

			clearChatDraft('user-1', null);
			expect(loadChatDraft('user-1', null)).toBe('');
		} finally {
			delete (globalThis as any).window;
			delete (globalThis as any).localStorage;
		}
	});

	it('two users do not see each other\'s drafts', () => {
		const backing = new Map<string, string>();
		const mockStorage = {
			getItem: (k: string) => backing.get(k) ?? null,
			setItem: (k: string, v: string) => void backing.set(k, v),
			removeItem: (k: string) => void backing.delete(k),
		};
		(globalThis as any).window = {};
		(globalThis as any).localStorage = mockStorage;
		try {
			saveChatDraft('user-1', null, 'user 1 new-chat draft');
			saveChatDraft('user-1', 'c1', 'user 1 chat draft');
			saveChatDraft('user-2', null, 'user 2 new-chat draft');

			expect(loadChatDraft('user-2', null)).toBe('user 2 new-chat draft');
			expect(loadChatDraft('user-2', 'c1')).toBe('');
			expect(loadChatDraft('user-1', null)).toBe('user 1 new-chat draft');
			expect(loadChatDraft('user-1', 'c1')).toBe('user 1 chat draft');

			clearChatDraft('user-2', null);
			expect(loadChatDraft('user-2', null)).toBe('');
			expect(loadChatDraft('user-1', null)).toBe('user 1 new-chat draft');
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
		Object.assign(storage, {
			'oxide-chat-draft:user-1:new': 'a',
			'oxide-chat-draft:user-1:c1': 'b',
			'oxide-chat-draft:user-2:new': 'c',
			'other-setting': 'keep',
		});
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
