import {describe, expect, it} from 'bun:test';
import {clearInflight} from './inflight';
import {consumeReply, draftParts, editDraft, emptyDraft, openDraft, sendNewChat, startDraftUpload, streamRecovery, takeNewDraft} from './composerDraft';
import type {Chat} from '../types/chat';

const drafts = () => ({newDraft: emptyDraft(), replyDraft: emptyDraft('existing')});

describe('draft ownership', () => {
	it('an upload survives typing but cannot attach to the next send', () => {
		const owner = drafts();
		const ownsUpload = startDraftUpload(owner.newDraft);
		editDraft(owner.newDraft, 'user', 'text');
		expect(ownsUpload(owner.newDraft)).toBe(true);
		takeNewDraft(owner, 'user');
		expect(ownsUpload(owner.newDraft)).toBe(false);
	});

	it('a failed starter leaves an existing unsent draft intact', () => {
		const owner = drafts();
		editDraft(owner.newDraft, 'user', 'unsent');
		const starter = takeNewDraft(owner, 'user', 'starter');
		expect(starter.unchanged()).toBe(true);
		expect(starter.restore()).toBe(false);
		expect(owner.newDraft.text).toBe('unsent');
	});

	it('a refused reply cannot be staged in a different chat or a newer draft', () => {
		const owner = drafts();
		const old = streamRecovery(owner, 'user', 'existing', 'old');
		openDraft(owner, 'user', 'other', false);
		old.refused();
		expect(owner.replyDraft.text).toBe('');
		const first = streamRecovery(owner, 'user', 'other', 'first');
		consumeReply(owner, 'user');
		first.refused();
		expect(owner.replyDraft.text).toBe('');
	});

	it('an expired chat cannot merge a file into a busy new composer', () => {
		const owner = drafts();
		const recovery = streamRecovery(owner, 'user', 'existing', 'old', [{type: 'file', attachment_id: 'a', filename: 'private'}]);
		editDraft(owner.newDraft, 'user', 'new');
		recovery.expired(true);
		expect(draftParts(owner.newDraft)).toEqual([{type: 'text', text: 'new'}]);
		expect(owner.newDraft.temporary).toBe(false);
	});

	it('revokes an outstanding recovery when the account changes', () => {
		const owner = drafts();
		owner.newDraft.text = 'previous account';
		const pending = takeNewDraft(owner, 'user');
		clearInflight();
		expect(pending.restore()).toBe(false);
		expect(owner.newDraft.text).toBe('');
	});

	it('restores a refused send only to its own untouched destination after navigation', async () => {
		for (const edit of [false, true]) {
			const store = {
				...drafts(),
				activeChat: null,
				createChat: async () => ({id: 'created'} as Chat),
				discardIfEmpty: async () => true,
			};
			const draft = store.newDraft;
			draft.text = 'temporary';
			draft.temporary = true;
			draft.sampling = {system_prompt: 'private'};
			draft.files.push({id: 'file', filename: 'notes', token_count: 7});
			await sendNewChat(store, {
				userId: 'user',
				workspace: () => null,
				mounted: () => true,
				prepare: () => async () => true,
				showError: () => { throw new Error('unexpected creation failure'); },
				goHome: async () => {
					if (edit) editDraft(store.newDraft, 'user', 'replacement');
					return true;
				},
				transition: start => start(),
			});
			expect(store.newDraft.text).toBe(edit ? 'replacement' : 'temporary');
			expect(store.newDraft.files).toEqual(edit ? [] : draft.files);
			expect(store.newDraft.sampling).toEqual(edit ? {} : draft.sampling);
			expect(store.newDraft.temporary).toBe(!edit);
		}
	});
});
