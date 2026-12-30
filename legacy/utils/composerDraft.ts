import type {Chat, ChatMessageContentPart, ChatSampling} from '../types/chat';
import {clearChatDraft, loadChatDraft, saveChatDraft} from './chatDraft';
import {sessionEpoch} from './inflight';

export interface DraftFile {
	id: string;
	filename: string;
	token_count: number;
}

export interface ComposerDraft {
	id: number;
	revision: number;
	chatId: string | null;
	text: string;
	images: {id: string; name?: string}[];
	files: DraftFile[];
	sampling: ChatSampling;
	temporary: boolean;
}

interface DraftOwner {
	newDraft: ComposerDraft;
	replyDraft: ComposerDraft;
}

let nextId = 0;

export function emptyDraft(chatId: string | null = null): ComposerDraft {
	return {id: ++nextId, revision: 0, chatId, text: '', images: [], files: [], sampling: {}, temporary: false};
}

export function openDraft(owner: DraftOwner, userId: string, chatId: string | null, temporary: boolean) {
	if (chatId && owner.replyDraft.chatId !== chatId) owner.replyDraft = emptyDraft(chatId);
	const draft = chatId ? owner.replyDraft : owner.newDraft;
	if (chatId) draft.temporary = temporary;
	if (!draft.temporary && !draft.revision && !draft.text) draft.text = loadChatDraft(userId, chatId);
}

export function editDraft(draft: ComposerDraft, userId: string, text: string) {
	draft.text = text;
	draft.revision++;
	if (!draft.temporary) saveChatDraft(userId, draft.chatId, text);
}

export function toggleDraftPrivacy(draft: ComposerDraft, userId: string) {
	draft.temporary = !draft.temporary;
	draft.revision++;
	if (draft.temporary) clearChatDraft(userId, draft.chatId);
	else saveChatDraft(userId, draft.chatId, draft.text);
}

export function setDraftSampling(draft: ComposerDraft, sampling: ChatSampling) {
	draft.sampling = sampling;
	draft.revision++;
}

export function startDraftUpload(draft: ComposerDraft) {
	draft.revision++;
	const epoch = sessionEpoch();
	return (current: ComposerDraft) => current.id === draft.id && epoch === sessionEpoch();
}

export function removeDraftAttachment(draft: ComposerDraft, kind: 'images' | 'files', index: number) {
	draft[kind].splice(index, 1);
	draft.revision++;
}

export function consumeReply(owner: DraftOwner, userId: string) {
	const {chatId, temporary} = owner.replyDraft;
	if (!chatId) return;
	clearChatDraft(userId, chatId);
	owner.replyDraft = {...emptyDraft(chatId), temporary};
}

export function draftParts(draft: ComposerDraft): ChatMessageContentPart[] {
	const parts: ChatMessageContentPart[] = [];
	const text = draft.text.trim();
	if (text) parts.push({type: 'text', text});
	for (const image of draft.images) parts.push({type: 'image', image_id: image.id});
	for (const file of draft.files) parts.push({type: 'file', attachment_id: file.id, filename: file.filename});
	return parts;
}

export function prefillDraft(draft: ComposerDraft, userId: string, text: string | null, parts: ChatMessageContentPart[] | null) {
	for (const part of parts ?? []) {
		if (part.type === 'image' && !draft.images.some(image => image.id === part.image_id)) draft.images.push({id: part.image_id});
		if (part.type === 'file' && !draft.files.some(file => file.id === part.attachment_id)) {
			draft.files.push({id: part.attachment_id, filename: part.filename, token_count: 0});
		}
	}
	const previous = draft.text.trim();
	editDraft(draft, userId, text && text !== previous ? (previous ? `${text}\n\n${draft.text}` : text) : draft.text);
}

export function draftVersion(draft: ComposerDraft) {
	return {id: draft.id, revision: draft.revision, epoch: sessionEpoch()};
}

export function ownsDraft(draft: ComposerDraft, version: ReturnType<typeof draftVersion>) {
	return version.epoch === sessionEpoch() && draft.id === version.id && draft.revision === version.revision;
}

function isEmptyDraft(draft: ComposerDraft) {
	return !draft.text && !draft.files.length && !draft.images.length && !Object.keys(draft.sampling).length;
}

export function takeNewDraft(owner: DraftOwner, userId: string, starter?: string) {
	const current = owner.newDraft;
	const keepUnsent = starter !== undefined && !!(current.text || current.images.length || current.files.length);
	const sent = starter === undefined ? current : {...current, text: starter, files: [], images: []};
	if (!keepUnsent) {
		owner.newDraft = emptyDraft();
		clearChatDraft(userId, null);
	}
	const version = draftVersion(owner.newDraft);
	const unchanged = () => {
		if (!ownsDraft(owner.newDraft, version)) return false;
		return keepUnsent || (isEmptyDraft(owner.newDraft) && !owner.newDraft.temporary && !loadChatDraft(userId, null));
	};
	return {
		sent,
		unchanged,
		restore() {
			if (keepUnsent || !unchanged()) return false;
			const restored = {...sent, id: ++nextId};
			editDraft(restored, userId, sent.text);
			owner.newDraft = restored;
			return true;
		},
	};
}

export type DraftSettings = Pick<ComposerDraft, 'sampling' | 'temporary'>;

interface NewChatStore extends DraftOwner {
	activeChat: Chat | null;
	createChat(draft: DraftSettings, workspaceId: string | null, stillHere: () => boolean): Promise<Chat | null>;
	discardIfEmpty(id: string): Promise<boolean>;
}

interface NewChatActions {
	userId: string;
	workspace: () => string | null;
	mounted: () => boolean;
	prepare: (content: string, parts: ChatMessageContentPart[]) => (chatId: string) => Promise<boolean>;
	showError: () => void;
	goHome: () => Promise<boolean>;
	transition: (start: () => Promise<void>) => Promise<void>;
}

export async function sendNewChat(store: NewChatStore, actions: NewChatActions, starter?: string) {
	const epoch = sessionEpoch();
	const workspace = actions.workspace();
	const sameScope = () => epoch === sessionEpoch() && workspace === actions.workspace();
	const submission = takeNewDraft(store, actions.userId, starter);
	const send = actions.prepare(submission.sent.text.trim(), draftParts(submission.sent));
	const stillHere = () => sameScope() && actions.mounted() && submission.unchanged();
	let stream: Promise<boolean> | undefined;
	let chatId = '';
	await actions.transition(async () => {
		if (epoch !== sessionEpoch()) return;
		const chat = await store.createChat(submission.sent, workspace, stillHere);
		if (epoch !== sessionEpoch()) return;
		if (!chat) {
			if (sameScope()) submission.restore();
			actions.showError();
			return;
		}
		chatId = chat.id;
		stream = send(chatId);
	});
	if (!stream || !(await stream) || !sameScope()) return;
	if (!(await store.discardIfEmpty(chatId)) || !sameScope()) return;
	if ((await actions.goHome()) && sameScope() && !store.activeChat) submission.restore();
}

export function streamRecovery(owner: DraftOwner, userId: string, chatId: string, content: string, parts?: ChatMessageContentPart[]) {
	const reply = draftVersion(owner.replyDraft);
	const next = draftVersion(owner.newDraft);
	return {
		refused() {
			const draft = owner.replyDraft;
			if (draft.chatId !== chatId || !ownsDraft(draft, reply) || !isEmptyDraft(draft)) return;
			prefillDraft(draft, userId, content, parts ?? null);
		},
		expired(temporary: boolean) {
			const draft = owner.newDraft;
			if (!ownsDraft(draft, next) || draft.temporary || !isEmptyDraft(draft) || loadChatDraft(userId, null)) return;
			draft.temporary = temporary;
			prefillDraft(draft, userId, content, parts ?? null);
		},
	};
}
