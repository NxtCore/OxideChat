import {useNuxtApp, useRouter} from '../lib/nuxt';
import {arenaRoundState} from '../../legacy/utils/arena';
import {clearChatDraft} from '../../legacy/utils/chatDraft';
import {sessionEpoch} from '../../legacy/utils/inflight';
import {defineStore} from '../lib/pinia';
import {useMainStore} from './';
import {useWorkspaceStore} from './workspaceStore';
import {useModelStore} from './modelStore';
import {usePresetStore} from './presetStore';
import {usePreferencesStore} from './preferencesStore';
import {useKnowledgeStore} from './knowledgeStore';
import {useMcpConnectionStore} from './mcpConnectionStore';
import {isPresetKey} from '../../legacy/utils/presets';
import type {ArenaRoundResponse} from '../../legacy/types/presets';
import type {DeletedChatsResponse} from '../../legacy/types/generated/DeletedChatsResponse';
import type {
	ActiveChatStream,
	ArenaRoundState,
	Chat,
	ChatSampling,
	ChatMessage,
	ChatWithMessages,
	CreateChatRequest,
	UpdateChatRequest,
	ChatListParams,
	PaginatedResponse,
	ParentChat,
	SubagentLive,
	SubagentStatus,
	SubagentSummary,
} from '../../legacy/types/chat';
import {mergeActiveStreamMessages} from '../../legacy/utils/chatStream';
import {appendUnique, chatBelongsToShownList, cursorFromPage, cursorQuery, insertChatSorted, type ChatListCursor} from '../../legacy/utils/chatList';

type ChatRouter = ReturnType<typeof useRouter>;

interface ChatFetchIdentity {
	id: string;
	sequence: number;
	epoch: number;
	router: ChatRouter;
}

interface InflightChatFetch {
	identity: ChatFetchIdentity;
	task: Promise<ChatWithMessages | null>;
}

const inflightChatFetches = new Map<string, InflightChatFetch>();
let chatFetchSequence = 0;
let chatSelection = 0;
let activeChatFetch: ChatFetchIdentity | null = null;

function chatRouteMatches(id: string, router: ChatRouter): boolean {
	const path = router.currentRoute.value.path;
	return path === `/chats/${id}` || path === `/chats/${id}/`;
}

function chatFetchIsCurrent(identity: ChatFetchIdentity): boolean {
	const active = activeChatFetch;
	if (!active || active.sequence !== identity.sequence || active.id !== identity.id) return false;
	return identity.epoch === sessionEpoch() && chatRouteMatches(identity.id, identity.router);
}

function composerNeedsReset(identity: ChatFetchIdentity, activeChatId: string | null | undefined): boolean {
	const active = activeChatFetch;
	return identity.epoch === sessionEpoch() && (!active || active.sequence === identity.sequence) && (activeChatId == null || activeChatId === identity.id);
}

export function clearChatStoreCaches() {
	inflightChatFetches.clear();
	activeChatFetch = null;
}

interface ChatState {
	chats: Chat[];
	activeChat: Chat | null;
	chatsLoading: boolean;
	chatsRefreshing: boolean;
	chatCursor: ChatListCursor | null;
	chatListSequence: number;
	hasMoreChats: boolean;
	chatsLoadingMore: boolean;

	archivedChatItems: Chat[];
	archivedChatsLoading: boolean;
	archivedCursor: ChatListCursor | null;
	archivedListSequence: number;
	archivedHasMore: boolean;
	archivedChatsLoadingMore: boolean;
	archivedLoadFailed: boolean;

	messages: ChatMessage[];
	messagesLoading: boolean;
	failedChatId: string | null;

	/** In-flight streams keyed by chat ID so multiple chats can stream concurrently in this tab. */
	activeStreams: Record<string, ActiveChatStream>;

	/** The last turn of a chat when it failed, kept until it is retried, dismissed or replaced, so opening the chat shows it. */
	failedStreams: Record<string, ActiveChatStream>;

	/** How the background stream of a chat ended while another chat or New Chat was open. */
	completedUnreadChatIds: Record<string, 'replied' | 'failed'>;

	/** Subagents of the open chat's active fork; for a subagent chat, those of its main chat. */
	subagents: SubagentSummary[];
	/** The main chat of the open subagent chat. */
	parentChat: ParentChat | null;
	/** Live state of the subagents a stream in this tab started, by agent ID. */
	subagentLive: Record<string, SubagentLive>;

	/** The arena round shown under the last user message; blind until one answer is picked. */
	arenaRound: ArenaRoundState | null;

	pendingBranchContent: string | null;
	pendingBranchParts: any[] | null;
	pendingBranchChatId: string | null;

	draftSampling: ChatSampling;
	/** Whether the next new chat is temporary. */
	draftTemporary: boolean;

	initialized: boolean;
}

export const useChatStore = defineStore('chat', {
	state: (): ChatState => ({
		chats: [],
		activeChat: null,
		chatsLoading: false,
		chatsRefreshing: false,
		chatCursor: null,
		chatListSequence: 0,
		hasMoreChats: false,
		chatsLoadingMore: false,

		archivedChatItems: [],
		archivedChatsLoading: false,
		archivedCursor: null,
		archivedListSequence: 0,
		archivedHasMore: false,
		archivedChatsLoadingMore: false,
		archivedLoadFailed: false,

		draftSampling: {},
		draftTemporary: false,

		messages: [],
		messagesLoading: false,
		failedChatId: null,

		activeStreams: {},
		failedStreams: {},
		completedUnreadChatIds: {},

		subagents: [],
		parentChat: null,
		subagentLive: {},

		arenaRound: null,

		pendingBranchContent: null,
		pendingBranchParts: null,
		pendingBranchChatId: null,

		initialized: false,
	}),

	getters: {
		chatLoadFailed(): boolean {
			return this.failedChatId !== null;
		},

		subagentsById(): Map<string, SubagentSummary> {
			return new Map(this.subagents.map(agent => [agent.id, agent]));
		},

		subagentRunCounts(): Map<string, number> {
			const counts = new Map<string, number>();
			for (const message of this.messages) {
				if (!Array.isArray(message.content_parts)) continue;
				for (const part of message.content_parts) {
					if (part.type === 'agent_result') counts.set(part.agent_id, (counts.get(part.agent_id) ?? 0) + 1);
				}
			}
			return counts;
		},

		lastAssistantId(): string | undefined {
			return this.messages.findLast(message => message.role === 'assistant')?.id;
		},

		/** Whether a specific chat has an active stream running in this tab. */
		isChatStreaming() {
			return (chatId: string): boolean => Boolean(this.activeStreams[chatId]);
		},

		/** How a specific chat finished streaming in the background, until it is opened. */
		unreadCompletion() {
			return (chatId: string): 'replied' | 'failed' | null => this.completedUnreadChatIds[chatId] ?? null;
		},

		/** Whether the open chat takes no new message: its own turn streams here, or it is a subagent that still works. */
		isStreaming(): boolean {
			const id = this.activeChat?.id;
			if (!id) return false;
			return Boolean(this.activeStreams[id]) || this.subagentStatus(id) === 'running';
		},

		/** Whether the open chat's own turn streams in this tab, so Stop applies to it. */
		canStop(): boolean {
			const id = this.activeChat?.id;
			if (!id) return false;
			const activeStream = this.activeStreams[id];
			return Boolean((activeStream && !activeStream.waitingForAgents) || this.subagentStatus(id) === 'running');
		},

		subagentStatus() {
			return (agentId: string): SubagentStatus | null => {
				const live = this.subagentLive[agentId]?.status;
				if (live) return live;
				const listed = this.subagentsById.get(agentId)?.status;
				if (listed) return listed;
				return this.activeChat?.id === agentId ? (this.activeChat.subagent?.status ?? null) : null;
			};
		},

		/** The model a subagent runs on. */
		subagentModelId() {
			return (agentId: string): string | null => this.subagentLive[agentId]?.modelId ?? this.subagentsById.get(agentId)?.model_id ?? null;
		},

		currentSampling(): ChatSampling {
			return this.activeChat?.sampling ?? this.draftSampling;
		},

		samplingActiveCount(): number {
			const {custom, system_prompt, ...values} = this.currentSampling;
			return Object.values(values).filter(value => value != null).length + Object.keys(custom ?? {}).length;
		},

		pinnedChats(): Chat[] {
			return this.chats.filter(c => c.is_pinned && !c.is_archived);
		},

		recentChats(): Chat[] {
			return this.chats.filter(c => !c.is_pinned && !c.is_archived).sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
		},
	},

	actions: {
		registerStream(entry: ActiveChatStream): ActiveChatStream {
			this.activeStreams[entry.chatId] = entry;
			delete this.failedStreams[entry.chatId];
			delete this.completedUnreadChatIds[entry.chatId];
			return this.activeStreams[entry.chatId]!;
		},

		clearStream(entry: ActiveChatStream) {
			if (this.activeStreams[entry.chatId] === entry) delete this.activeStreams[entry.chatId];
		},

		/** Keeps a failed turn for its chat; an arena round is loaded from the server instead. */
		keepFailedStream(entry: ActiveChatStream) {
			if (!entry.arenaRound) this.failedStreams[entry.chatId] = entry;
			this.markChatCompletedUnread(entry.chatId, 'failed');
		},

		forgetFailedStream(chatId: string) {
			delete this.failedStreams[chatId];
		},

		markChatCompletedUnread(chatId: string, outcome: 'replied' | 'failed') {
			if (this.activeChat?.id !== chatId) this.completedUnreadChatIds[chatId] = outcome;
		},

		clearChatUnread(chatId: string) {
			delete this.completedUnreadChatIds[chatId];
		},

		async refreshChats() {
			if (this.chatsLoading || this.chatsLoadingMore) return;
			await this.fetchChats({workspace_id: useWorkspaceStore().activeWorkspaceId || undefined, refresh: true});
		},

		async fetchChats(params?: ChatListParams & {append?: boolean; refresh?: boolean}) {
			const {append = false, refresh = false, ...filters} = params ?? {};
			const sequence = ++this.chatListSequence;
			const epoch = sessionEpoch();
			const current = () => epoch === sessionEpoch() && sequence === this.chatListSequence;
			if (append) {
				this.chatsLoadingMore = true;
			} else {
				this.chatsLoading = true;
				this.chatsRefreshing = refresh;
				this.chatsLoadingMore = false;
				if (!refresh) {
					this.chatCursor = null;
					this.hasMoreChats = false;
				}
			}
			try {
				const {$customFetch} = useNuxtApp();
				const pageData = await $customFetch<PaginatedResponse<Chat>>('/api/v1/chats', {query: {...filters, ...cursorQuery(append ? this.chatCursor : null)}});
				if (!current()) return;
				if (append) {
					appendUnique(this.chats, pageData.items, chat => chat.id);
				} else {
					this.chats = pageData.items;
				}
				this.chatCursor = cursorFromPage(pageData.items);
				this.hasMoreChats = pageData.has_more;
			} catch (e) {
				if (!current()) return;
				console.error('Failed to fetch chats:', e);
				if (append || refresh) {
					const store = useMainStore();
					store.toast(store.getTranslation(append ? 'chat.list.load_more_failed' : 'chat.errors.network_failed'), {type: 'error'});
				}
			} finally {
				if (current()) {
					if (append) {
						this.chatsLoadingMore = false;
					} else {
						this.chatsLoading = false;
						this.chatsRefreshing = false;
					}
				}
			}
		},

		async loadMoreChats() {
			if (!this.hasMoreChats || this.chatsLoadingMore || this.chatsLoading) return;
			await this.fetchChats({
				workspace_id: useWorkspaceStore().activeWorkspaceId || undefined,
				append: true,
			});
		},

		async fetchArchivedChats(params?: {append?: boolean}) {
			const append = Boolean(params?.append);
			const sequence = ++this.archivedListSequence;
			const epoch = sessionEpoch();
			const current = () => epoch === sessionEpoch() && sequence === this.archivedListSequence;
			this.archivedLoadFailed = false;
			if (append) {
				this.archivedChatsLoadingMore = true;
			} else {
				this.archivedChatsLoading = true;
				this.archivedChatsLoadingMore = false;
				this.archivedCursor = null;
				this.archivedHasMore = false;
			}
			try {
				const {$customFetch} = useNuxtApp();
				const pageData = await $customFetch<PaginatedResponse<Chat>>('/api/v1/chats', {
					query: {archived_only: true, size: 20, ...cursorQuery(this.archivedCursor)},
				});
				if (!current()) return;
				if (append) {
					appendUnique(this.archivedChatItems, pageData.items, chat => chat.id);
				} else {
					this.archivedChatItems = pageData.items;
				}
				this.archivedCursor = cursorFromPage(pageData.items);
				this.archivedHasMore = pageData.has_more;
			} catch (e) {
				if (current()) {
					console.error('Failed to fetch archived chats:', e);
					this.archivedLoadFailed = true;
				}
			} finally {
				if (current()) {
					if (append) {
						this.archivedChatsLoadingMore = false;
					} else {
						this.archivedChatsLoading = false;
					}
				}
			}
		},

		async loadMoreArchivedChats() {
			if (!this.archivedHasMore || this.archivedChatsLoadingMore || this.archivedChatsLoading) return;
			await this.fetchArchivedChats({append: true});
		},

		/** Fetches a chat and its active messages without mutating `activeChat`, `messages`, or `messagesLoading`. */
		async fetchChatForExport(id: string): Promise<ChatWithMessages | null> {
			try {
				const {$customFetch} = useNuxtApp();
				return await $customFetch<ChatWithMessages>(`/api/v1/chats/${id}`);
			} catch (e) {
				console.error('Failed to fetch chat for export:', e);
				return null;
			}
		},

		async createChat(data?: CreateChatRequest, stillHere: () => boolean = () => true): Promise<Chat | null> {
			const sampling = this.draftSampling;
			const temporary = this.draftTemporary;
			this.draftSampling = {};
			this.draftTemporary = false;
			const nextDraft = this.draftSampling;
			const myEpoch = sessionEpoch();
			try {
				const router = useRouter();
				const {$customFetch} = useNuxtApp();
				const chat = await $customFetch('/api/v1/chats', {
					method: 'POST',
					body: {...data, is_temporary: temporary},
				});
				if (myEpoch !== sessionEpoch()) return null;
				let newChat = chat as Chat;
				if (Object.keys(sampling).length > 0) {
					newChat = await $customFetch<Chat>(`/api/v1/chats/${newChat.id}/sampling`, {method: 'PUT', body: sampling});
					if (myEpoch !== sessionEpoch()) return null;
				}
				if (!stillHere() || router.currentRoute.value.path !== '/' || this.activeChat) {
					if (!newChat.is_temporary) this.syncChatInList(newChat);
					return newChat;
				}
				activeChatFetch = null;
				this.messagesLoading = false;
				this.failedChatId = null;
				if (!newChat.is_temporary) this.chats.unshift(newChat);
				this.activeChat = newChat;
				this.messages = [];
				this.arenaRound = null;
				await router.push(`/chats/${newChat.id}`);
				if (myEpoch !== sessionEpoch()) return null;
				return newChat;
			} catch (e) {
				if (myEpoch !== sessionEpoch()) return null;
				if (this.draftSampling === nextDraft && !this.draftTemporary) {
					this.draftSampling = sampling;
					this.draftTemporary = temporary;
				}
				console.error('Failed to create chat:', e);
				return null;
			}
		},

		clearActiveChatState() {
			chatSelection++;
			activeChatFetch = null;
			this.messages = [];
			this.messagesLoading = false;
			this.arenaRound = null;
			this.subagents = [];
			this.parentChat = null;
			useKnowledgeStore().selected = [];
			useMcpConnectionStore().excluded = [];
			const modelStore = useModelStore();
			modelStore.setContextTokens(0);
			this.activeChat = null;
			modelStore.clearComposer();
		},

		invalidateChatLoad(id?: string) {
			if (id && activeChatFetch?.id !== id) return;
			activeChatFetch = null;
			this.messagesLoading = false;
		},

		async fetchChat(id: string, opts: {silent?: boolean} = {}): Promise<ChatWithMessages | null> {
			const router = useRouter();
			const existing = inflightChatFetches.get(id);
			if (!opts.silent && existing && chatFetchIsCurrent(existing.identity)) return existing.task;
			const routeMatches = chatRouteMatches(id, router);
			if (!opts.silent && routeMatches && this.activeChat?.id !== id) this.clearActiveChatState();
			const identity: ChatFetchIdentity = {id, sequence: ++chatFetchSequence, epoch: sessionEpoch(), router};
			const visible = routeMatches && (!opts.silent || this.activeChat?.id === id || activeChatFetch?.id === id);
			if (visible || (!opts.silent && !activeChatFetch)) activeChatFetch = identity;
			if (!opts.silent && routeMatches) this.failedChatId = null;
			const task = this._fetchChatImpl(id, opts, identity);
			if (!opts.silent) {
				inflightChatFetches.set(id, {identity, task});
				task.finally(() => {
					if (inflightChatFetches.get(id)?.task === task) inflightChatFetches.delete(id);
				});
			}
			return task;
		},

		async _fetchChatImpl(id: string, opts: {silent?: boolean} = {}, identity?: ChatFetchIdentity): Promise<ChatWithMessages | null> {
			const request = identity ?? {id, sequence: ++chatFetchSequence, epoch: sessionEpoch(), router: useRouter()};
			if (!identity) activeChatFetch = request;
			if (!opts.silent && chatFetchIsCurrent(request)) {
				this.messagesLoading = true;
				this.failedChatId = null;
			}
			try {
				const {$customFetch} = useNuxtApp();
				const streamBefore = this.activeStreams[id];
				let data = await $customFetch(`/api/v1/chats/${id}`);
				if (!chatFetchIsCurrent(request)) return null;
				if (streamBefore && this.activeStreams[id] !== streamBefore) {
					data = await $customFetch(`/api/v1/chats/${id}`);
					if (!chatFetchIsCurrent(request)) return null;
				}
				const chatWithMessages = data as ChatWithMessages;

				const existingById = new Map(this.messages.map(m => [m.id, m]));
				const reconciled: ChatMessage[] = [];

				for (const rawMsg of chatWithMessages.messages as any[]) {
					rawMsg.chat_id = chatWithMessages.chat.id;
					const toolCallsRecord: Record<string, any> = {};
					if (rawMsg.tool_calls && Array.isArray(rawMsg.tool_calls)) {
						for (const tc of rawMsg.tool_calls) {
							toolCallsRecord[tc.tool_call_id] = {
								name: tc.tool_name || '',
								args: typeof tc.input_args === 'string' ? tc.input_args : JSON.stringify(tc.input_args),
								output: tc.output,
								error: tc.error,
								isExecuting: false,
							};
						}
					}

					const existing = existingById.get(rawMsg.id) as any;
					if (existing) {
						const existingClientId = existing.client_id ?? rawMsg.id;
						Object.assign(existing, rawMsg);
						existing.client_id = existingClientId;
						if (Object.keys(toolCallsRecord).length) existing.toolCalls = toolCallsRecord;
						reconciled.push(existing);
					} else {
						const newMsg: any = {...rawMsg, client_id: rawMsg.id};
						if (Object.keys(toolCallsRecord).length) newMsg.toolCalls = toolCallsRecord;
						reconciled.push(newMsg);
					}
				}

				const activeStream = this.activeStreams[id] ?? this.failedStreams[id];
				if (!chatFetchIsCurrent(request)) return null;
				delete this.completedUnreadChatIds[id];
				this.messages = mergeActiveStreamMessages(reconciled, activeStream);
				this.activeChat = chatWithMessages.chat;
				this.failedChatId = null;
				this.arenaRound = activeStream?.arenaRound ?? (chatWithMessages.pending_arena_round ? arenaRoundState(chatWithMessages.pending_arena_round) : null);
				this.subagents = chatWithMessages.subagents ?? [];
				this.parentChat = chatWithMessages.parent ?? null;
				useKnowledgeStore().selected = chatWithMessages.knowledge_base_ids ?? [];
				useMcpConnectionStore().excluded = chatWithMessages.excluded_mcp_connection_ids ?? [];
				const modelStore = useModelStore();
				await modelStore.hydrateComposerFromMessages(this.messages);
				if (!chatFetchIsCurrent(request)) {
					if (composerNeedsReset(request, this.activeChat?.id)) void modelStore.resetComposerToDefaults();
					return null;
				}
				if (activeStream?.contextTokens != null) {
					modelStore.setContextTokens(activeStream.contextTokens);
				} else {
					const usage = this.messages.findLast(m => m.role === 'assistant')?.usage_details;
					modelStore.setContextTokens((usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0));
				}
				return chatWithMessages;
			} catch (e) {
				if (!chatFetchIsCurrent(request)) return null;
				console.error('Failed to fetch chat:', e);
				if ((e as {statusCode?: number}).statusCode === 404) {
					if (!opts.silent) await this.leaveMissingChat(id);
					return null;
				}
				if (!opts.silent) {
					this.failedChatId = id;
					this.clearActiveChatState();
					void useModelStore().resetComposerToDefaults();
				}
				return null;
			} finally {
				if (activeChatFetch === request && request.epoch === sessionEpoch()) this.messagesLoading = false;
			}
		},

		/** Leaves the page of a chat that is gone on the server, such as an expired temporary one, so nothing is written into it. */
		async leaveMissingChat(id: string) {
			const myEpoch = sessionEpoch();
			const store = useMainStore();
			const router = useRouter();
			const userId = store.auth.user?.id ?? '';
			if (!chatRouteMatches(id, router) && this.activeChat?.id !== id) return;
			clearChatDraft(userId, id);
			this.chats = this.chats.filter(c => c.id !== id);
			store.toast(store.getTranslation('chat.errors.chat_not_found'), {type: 'error'});
			await this.setActiveChat(null);
			if (myEpoch !== sessionEpoch()) return;
			if (this.activeChat) return;
			if (chatRouteMatches(id, router)) await router.replace('/');
			return router.currentRoute.value.path === '/';
		},

		/** Picks the winning answer of the pending arena round, then reloads the chat, which continues with the winner. */
		async pickArenaAnswer(chatId: string, messageId: string): Promise<ArenaRoundResponse | null> {
			const round = this.arenaRound;
			const router = useRouter();
			const epoch = sessionEpoch();
			const currentChat = () => epoch === sessionEpoch() && this.activeChat?.id === chatId && chatRouteMatches(chatId, router);
			if (!round || !currentChat()) return null;
			const {$customFetch} = useNuxtApp();
			try {
				const revealed = await $customFetch<ArenaRoundResponse>(`/api/v1/chats/${chatId}/arena-rounds/${round.id}/pick`, {
					method: 'POST',
					body: {message_id: messageId},
				});
				if (!currentChat() || this.arenaRound?.id !== round.id) return null;
				this.arenaRound = arenaRoundState(revealed);
				await this.fetchChat(chatId, {silent: true});
				return currentChat() ? revealed : null;
			} catch (error) {
				if (!currentChat() || this.arenaRound?.id !== round.id) return null;
				throw error;
			}
		},

		async fetchArenaRound(chatId: string, roundId: string): Promise<ArenaRoundResponse> {
			const {$customFetch} = useNuxtApp();
			return await $customFetch<ArenaRoundResponse>(`/api/v1/chats/${chatId}/arena-rounds/${roundId}`);
		},

		async saveSampling(sampling: ChatSampling): Promise<void> {
			if (!this.activeChat) {
				this.draftSampling = sampling;
				return;
			}
			const id = this.activeChat.id;
			const {$customFetch} = useNuxtApp();
			const updated = await $customFetch<Chat>(`/api/v1/chats/${id}/sampling`, {method: 'PUT', body: sampling});
			const index = this.chats.findIndex(c => c.id === id);
			if (index !== -1) this.chats[index] = updated;
			if (this.activeChat?.id === id) this.activeChat = updated;
		},

		/** Stops the open chat's running turn and its subagents; the server keeps what they wrote. */
		async stop(): Promise<void> {
			const id = this.activeChat?.id;
			if (!id) return;
			const {$customFetch} = useNuxtApp();
			await $customFetch(`/api/v1/chats/${id}/stop`, {method: 'POST'});
		},

		async cancelSubagent(chatId: string, agentId: string): Promise<void> {
			const {$customFetch} = useNuxtApp();
			await $customFetch(`/api/v1/chats/${chatId}/subagents/${agentId}/cancel`, {method: 'POST'});
		},

		/** Fixes the model the open chat's subagents run on, or lets the chat model choose again with `null`. */
		async setSubagentModel(modelId: string | null): Promise<void> {
			const id = this.activeChat?.id;
			if (!id) return;
			const {$customFetch} = useNuxtApp();
			const updated = await $customFetch<Chat>(`/api/v1/chats/${id}/subagent-model`, {method: 'PUT', body: {model_id: modelId}});
			if (this.activeChat?.id === id) this.activeChat = updated;
		},

		async updateChat(id: string, data: UpdateChatRequest): Promise<boolean> {
			try {
				const {$customFetch} = useNuxtApp();
				const updated = (await $customFetch(`/api/v1/chats/${id}`, {
					method: 'PATCH',
					body: data,
				})) as Chat;
				const index = this.chats.findIndex(c => c.id === id);
				if (index !== -1) this.chats[index] = updated;
				this.syncChatInList(updated);
				if (this.activeChat?.id === id) this.activeChat = updated;

				const archivedIdx = this.archivedChatItems.findIndex(c => c.id === id);
				if (updated.is_archived) {
					if (archivedIdx !== -1) this.archivedChatItems[archivedIdx] = updated;
					else this.archivedChatItems.unshift(updated);
				} else if (archivedIdx !== -1) {
					this.archivedChatItems.splice(archivedIdx, 1);
				}
				return true;
			} catch (e) {
				console.error('Failed to update chat:', e);
				return false;
			}
		},

		async saveTemporaryChat(id: string): Promise<boolean> {
			const ok = await this.updateChat(id, {is_temporary: false});
			if (ok) {
				useWorkspaceStore().fetchWorkspaces();
			}
			return ok;
		},

		syncChatInList(chat: Chat) {
			const workspaceStore = useWorkspaceStore();
			const index = this.chats.findIndex(c => c.id === chat.id);
			if (chatBelongsToShownList(chat, workspaceStore.activeWorkspaceId, workspaceStore.defaultWorkspace?.id)) {
				if (index === -1) insertChatSorted(this.chats, chat);
			} else if (index !== -1) {
				this.chats.splice(index, 1);
			}
		},

		stageDraft(content: string, parts?: any[], chatId?: string | null) {
			this.pendingBranchChatId = chatId === undefined ? this.activeChat?.id ?? null : chatId;
			this.pendingBranchContent = content || null;
			this.pendingBranchParts = parts && parts.length > 0 ? parts : null;
		},

		async discardIfEmpty(id: string): Promise<boolean> {
			if (this.activeChat?.id !== id || this.messages.length > 0) return false;
			const myEpoch = sessionEpoch();
			const loadSequence = activeChatFetch?.sequence ?? null;
			const userId = useMainStore().auth.user?.id ?? '';
			const sampling = this.activeChat.sampling;
			try {
				const {$customFetch} = useNuxtApp();
				await $customFetch(`/api/v1/chats/${id}`, {method: 'DELETE'});
			} catch (e) {
				if (myEpoch === sessionEpoch()) console.error('Failed to delete chat:', e);
				return false;
			}
			if (myEpoch !== sessionEpoch() || (activeChatFetch?.sequence ?? null) !== loadSequence || this.activeChat?.id !== id || this.messages.length > 0) return false;
			this.invalidateChatLoad(id);
			this.chats = this.chats.filter(c => c.id !== id);
			this.draftSampling = sampling;
			this.activeChat = null;
			clearChatDraft(userId, id);
			return true;
		},

		async deleteChat(id: string): Promise<boolean> {
			try {
				const {$customFetch} = useNuxtApp();
				const router = useRouter();
				const userId = useMainStore().auth.user?.id ?? '';
				const deleted = await $customFetch<DeletedChatsResponse>(`/api/v1/chats/${id}`, {method: 'DELETE'});
				for (const chatId of deleted.chat_ids) clearChatDraft(userId, chatId);
				this.chats = this.chats.filter(c => c.id !== id);
				this.archivedChatItems = this.archivedChatItems.filter(c => c.id !== id);
				delete this.activeStreams[id];
				delete this.failedStreams[id];
				delete this.completedUnreadChatIds[id];
				if (this.activeChat?.id === id || this.parentChat?.id === id) {
					await this.setActiveChat(null);
					await router.push('/');
				}
				return true;
			} catch (e) {
				console.error('Failed to delete chat:', e);
				return false;
			}
		},

		enterNewChat() {
			if (this.activeChat || activeChatFetch) void this.setActiveChat(null);
		},

		async setActiveChat(chat: Chat | null) {
			const myEpoch = sessionEpoch();
			if (chat) {
				this.fetchChat(chat.id);
				return;
			}
			this.failedChatId = null;
			this.clearActiveChatState();
			if (this.initialized) {
				await useModelStore().resetComposerToDefaults();
				if (myEpoch !== sessionEpoch()) return;
			}
		},

		async editMessage(chatId: string, messageId: string, content: string): Promise<ChatMessage | null> {
			const session = sessionEpoch();
			try {
				const {$customFetch} = useNuxtApp();
				const message = await $customFetch(`/api/v1/chats/${chatId}/messages/${messageId}/edit`, {
					method: 'POST',
					body: {content},
				});
				if (session !== sessionEpoch() || this.activeChat?.id !== chatId) return null;
				this.forgetFailedStream(chatId);
				const refreshed = await this.fetchChat(chatId, {silent: true});
				return refreshed && session === sessionEpoch() ? (message as ChatMessage) : null;
			} catch (e) {
				if (session === sessionEpoch()) console.error('Failed to edit message:', e);
				return null;
			}
		},

		async switchFork(chatId: string, messageId: string, forkIndex: number): Promise<boolean> {
			const epoch = sessionEpoch();
			const selection = chatSelection;
			const router = useRouter();
			const current = () => epoch === sessionEpoch() && selection === chatSelection && this.activeChat?.id === chatId && chatRouteMatches(chatId, router);
			try {
				const {$customFetch} = useNuxtApp();
				await $customFetch(`/api/v1/chats/${chatId}/messages/${messageId}/switch-fork`, {
					method: 'POST',
					body: {fork_index: forkIndex},
				});
				if (!current()) return false;
				this.forgetFailedStream(chatId);
				const refreshed = await this.fetchChat(chatId, {silent: true});
				return !!refreshed && current();
			} catch (e) {
				if (current()) console.error('Failed to switch fork:', e);
				return false;
			}
		},

		async deleteFork(chatId: string, messageId: string): Promise<boolean> {
			try {
				const {$customFetch} = useNuxtApp();
				await $customFetch(`/api/v1/chats/${chatId}/messages/${messageId}/fork`, {
					method: 'DELETE',
				});
				this.messages = this.messages.filter(m => m.id !== messageId);
				return true;
			} catch (e) {
				console.error('Failed to delete fork:', e);
				return false;
			}
		},

		async branchFromMessage(chatId: string, messageId: string): Promise<Chat | null> {
			const epoch = sessionEpoch();
			const workspace = useWorkspaceStore();
			const workspaceId = workspace.activeWorkspaceId;
			const selection = chatSelection;
			try {
				const router = useRouter();
				const {$customFetch} = useNuxtApp();
				const response = await $customFetch(`/api/v1/chats/${chatId}/messages/${messageId}/branch`, {
					method: 'POST',
					body: {},
				});
				const branchResult = response as {chat: Chat; prefill_content?: string; prefill_parts?: any[]};
				const newChat = branchResult.chat;
				if (epoch !== sessionEpoch()) return null;
				if (!newChat.is_temporary) this.syncChatInList(newChat);
				if (workspace.activeWorkspaceId !== workspaceId || selection !== chatSelection || this.activeChat?.id !== chatId || !chatRouteMatches(chatId, router)) return newChat;

				if (branchResult.prefill_content || branchResult.prefill_parts) {
					this.pendingBranchChatId = newChat.id;
					this.pendingBranchContent = branchResult.prefill_content || null;
					this.pendingBranchParts = branchResult.prefill_parts || null;
				}

				router.push(`/chats/${newChat.id}`);
				return newChat;
			} catch (e) {
				if (epoch === sessionEpoch()) console.error('Failed to branch from message:', e);
				return null;
			}
		},

		clearPendingBranch() {
			this.pendingBranchContent = null;
			this.pendingBranchParts = null;
			this.pendingBranchChatId = null;
		},

		async init(opts: {initialChatId?: string | null} = {}) {
			const epoch = sessionEpoch();
			const workspaceStore = useWorkspaceStore();
			const modelStore = useModelStore();
			const mainStore = useMainStore();
			this.initialized = false;
			workspaceStore.restoreActive();
			const restoredWorkspaceId = workspaceStore.activeWorkspaceId;
			const defaultKey = mainStore.preferences?.effective_default_model_key;
			const tasks: Promise<unknown>[] = [
				workspaceStore.fetchWorkspaces(),
				this.fetchChats({workspace_id: restoredWorkspaceId || undefined}),
				modelStore.fetchModels({skipDefaultReset: true}),
			];
			if (defaultKey && isPresetKey(defaultKey)) {
				tasks.push(usePresetStore().ensurePresets());
			}
			const initialChatId = opts.initialChatId || null;
			if (initialChatId) {
				tasks.push(this.fetchChat(initialChatId));
			}
			await Promise.all(tasks);
			if (epoch !== sessionEpoch()) return;
			workspaceStore.clearActiveIfMissing();
			if (restoredWorkspaceId && !workspaceStore.activeWorkspaceId) await this.fetchChats();
			if (epoch !== sessionEpoch()) return;
			workspaceStore.applyWorkspaceAccent();
			if (!this.activeChat || !modelStore.selectedModel) await modelStore.resetComposerToDefaults();
			if (epoch === sessionEpoch()) this.initialized = true;
		},

		async refreshSharedData() {
			const modelStore = useModelStore();
			if (!modelStore.stale) return;
			const epoch = sessionEpoch();
			await Promise.all([usePreferencesStore().fetchPreferences(), modelStore.fetchModels()]);
			if (epoch === sessionEpoch() && !this.activeChat) await modelStore.resetComposerToDefaults();
		},
	},
});
