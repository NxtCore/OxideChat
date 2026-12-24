import {describe, expect, test} from 'bun:test';
import {appendUnique, chatBelongsToShownList, compareChats, cursorFromPage, cursorQuery, insertChatSorted} from './chatList';
import type {Chat} from '~/types/chat';

function makeChat(overrides: Partial<Chat> = {}): Chat {
	return {
		id: 'chat-1',
		workspace_id: null,
		title: null,
		is_pinned: false,
		is_archived: false,
		is_temporary: false,
		expires_at: null,
		branched_from_chat_id: null,
		branched_from_message_id: null,
		sampling: {},
		subagent_model_id: null,
		message_count: 0,
		last_message_at: null,
		created_at: '2026-01-01T10:00:00Z',
		updated_at: '2026-01-01T10:00:00Z',
		...overrides,
	} as Chat;
}

describe('cursorFromPage', () => {
	test('returns null for an empty page', () => {
		expect(cursorFromPage([])).toBeNull();
	});

	test('takes the cursor from the last item of the page', () => {
		const items = [makeChat({id: 'a', updated_at: '2026-01-02T10:00:00Z'}), makeChat({id: 'b', is_pinned: true, updated_at: '2026-01-01T10:00:00Z'})];
		expect(cursorFromPage(items)).toEqual({pinned: true, updated_at: '2026-01-01T10:00:00Z', id: 'b'});
	});
});

describe('loading the next page', () => {
	test('asks for the chats after the cursor', () => {
		expect(cursorQuery(null)).toEqual({});
		expect(cursorQuery({pinned: false, updated_at: '2026-01-01T10:00:00Z', id: 'b'})).toEqual({before_pinned: false, before_updated_at: '2026-01-01T10:00:00Z', before_id: 'b'});
	});

	test('appends only chats that are not in the list yet', () => {
		const chats = [makeChat({id: 'a'}), makeChat({id: 'b'})];
		appendUnique(chats, [makeChat({id: 'b'}), makeChat({id: 'c'})], chat => chat.id);
		expect(chats.map(c => c.id)).toEqual(['a', 'b', 'c']);
	});
});

describe('chatBelongsToShownList', () => {
	test('excludes subagent, archived, and temporary chats', () => {
		expect(chatBelongsToShownList(makeChat({subagent: {parent_chat_id: 'main', status: 'running', agent: null}}), null, 'ws-default')).toBe(false);
		expect(chatBelongsToShownList(makeChat({is_archived: true}), null, 'ws-default')).toBe(false);
		expect(chatBelongsToShownList(makeChat({is_temporary: true}), null, 'ws-default')).toBe(false);
	});

	test('shows all chats when no workspace is active', () => {
		expect(chatBelongsToShownList(makeChat({workspace_id: 'ws-1'}), null, 'ws-default')).toBe(true);
	});

	test('matches the active workspace', () => {
		expect(chatBelongsToShownList(makeChat({workspace_id: 'ws-1'}), 'ws-1', 'ws-default')).toBe(true);
		expect(chatBelongsToShownList(makeChat({workspace_id: 'ws-2'}), 'ws-1', 'ws-default')).toBe(false);
	});

	test('a chat without workspace belongs to the default workspace', () => {
		expect(chatBelongsToShownList(makeChat({workspace_id: null}), 'ws-default', 'ws-default')).toBe(true);
		expect(chatBelongsToShownList(makeChat({workspace_id: null}), 'ws-1', 'ws-default')).toBe(false);
	});
});

describe('compareChats', () => {
	test('sorts pinned first, then updated_at descending, then id descending', () => {
		const pinned = makeChat({id: 'b', is_pinned: true, updated_at: '2026-01-01T10:00:00Z'});
		const recent = makeChat({id: 'a', updated_at: '2026-01-02T10:00:00Z'});
		const older = makeChat({id: 'z', updated_at: '2026-01-01T10:00:00Z'});
		expect(compareChats(pinned, recent)).toBeLessThan(0);
		expect(compareChats(recent, older)).toBeLessThan(0);
		expect(compareChats(makeChat({id: 'b'}), makeChat({id: 'a'}))).toBeLessThan(0);
		expect(compareChats(older, older)).toBe(0);
	});
});

describe('insertChatSorted', () => {
	test('inserts at the sorted position', () => {
		const chats = [makeChat({id: 'a', is_pinned: true, updated_at: '2026-01-03T10:00:00Z'}), makeChat({id: 'b', updated_at: '2026-01-02T10:00:00Z'})];
		insertChatSorted(chats, makeChat({id: 'c', updated_at: '2026-01-04T10:00:00Z'}));
		expect(chats.map(c => c.id)).toEqual(['a', 'c', 'b']);
		insertChatSorted(chats, makeChat({id: 'd', is_pinned: true, updated_at: '2026-01-01T10:00:00Z'}));
		expect(chats.map(c => c.id)).toEqual(['a', 'd', 'c', 'b']);
		insertChatSorted(chats, makeChat({id: 'e', updated_at: '2025-12-01T10:00:00Z'}));
		expect(chats.map(c => c.id)).toEqual(['a', 'd', 'c', 'b', 'e']);
	});
});
