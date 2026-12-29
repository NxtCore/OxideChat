import {arenaMessage, arenaLabel} from '../../legacy/utils/arena';
import {sessionAbortController, sessionEpoch} from '../../legacy/utils/inflight';
import {useRuntimeConfig} from '../lib/nuxt';
import {useChatStore} from '../stores/chatStore';
import {useModelStore} from '../stores/modelStore';
import {usePreferencesStore} from '../stores/preferencesStore';
import {useMainStore} from '../stores';
import {useBudgetStore} from '../stores/budgetStore';
import {useKnowledgeStore} from '../stores/knowledgeStore';
import {useMcpConnectionStore} from '../stores/mcpConnectionStore';
import {baseModelId} from '../../legacy/utils/presets';
import {isLocalMcpUrl, localMcpRequest} from '../../legacy/utils/localMcp';
import {captureChatTurn, type TurnSettings, buildRetryParams, extractStreamErrorMessage, isPersistedMessageId, toFailedMessageId} from '../../legacy/utils/chatStream';
import type {ActiveChatStream, Chat, ChatMessage} from '../../legacy/types/chat';

async function callLocalMcpTool(preferencesStore: ReturnType<typeof usePreferencesStore>, serverId: string, toolName: string, args: any, signal: AbortSignal): Promise<any> {
	const server = preferencesStore.userMcpServers.find(s => s.id === serverId);
	if (!server) throw new Error(`MCP server ${serverId} not found in local server list`);
	if (!isLocalMcpUrl(server.connection_config?.url)) throw new Error(`MCP server ${serverId} is not a local server`);

	const result = await localMcpRequest(server.connection_config ?? {}, 'tools/call', {name: toolName, arguments: args}, signal);
	const text = (result?.content ?? [])
		.filter((c: any) => c.type === 'text')
		.map((c: any) => c.text)
		.join('\n');
	if (result?.isError) throw new Error(text || 'MCP tool error');
	return {result: text};
}

function newMessage(modelStore: TurnSettings, chatId: string, id: string, role: 'user' | 'assistant', content: string, parts?: any[]): ChatMessage {
	const modelKey = modelStore.selectedModel?.model_id ?? '';
	return {
		id,
		chat_id: chatId,
		client_id: id,
		role,
		content,
		reasoning_content: null,
		model_id: modelKey,
		model_key: modelKey,
		cost_details: {input: null, output: null, reasoning: null, total: null},
		usage_details: {input_tokens: null, output_tokens: null, reasoning_tokens: null, latency_ms: null, reasoning_latency_ms: null},
		reasoning_details: {effort: modelStore.reasoningEffort, budget_tokens: modelStore.reasoningBudget},
		request_settings: {
			model_key: modelKey,
			provider_slug: modelStore.selectedProviderSlug,
			provider_routing_mode: modelStore.providerRoutingMode,
			enabled_tools: [...modelStore.enabledTools],
		},
		tool_calls: [],
		...(role === 'assistant' ? {content_parts: [], ui_state: {}} : parts && parts.length > 0 ? {content_parts: parts} : {}),
		created_at: new Date().toISOString(),
		parent_id: null,
		fork_index: 1,
		sibling_count: 1,
	};
}

function makePlaceholderId(prefix: string): string {
	return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function markFailed(message: ChatMessage, code: string | null, reason: string) {
	if (message.stream_error) return;
	message.stream_error = {code, message: reason};
	message.id = toFailedMessageId(message.id);
}

export function useChatStream() {
	const chatStore = useChatStore();
	const modelStore = useModelStore();
	const preferencesStore = usePreferencesStore();

	/** Removes the copy of a message that a reload added while its placeholder was still waiting for the saved ID. */
	function dropLoadedCopy(message: ChatMessage) {
		if (chatStore.messages.includes(message)) chatStore.messages = chatStore.messages.filter(m => m === message || m.id !== message.id);
	}

	function streamChat(chatId: string): Chat | null {
		return chatStore.chats.find(c => c.id === chatId) ?? (chatStore.activeChat?.id === chatId ? chatStore.activeChat : null);
	}

	/** Shows the answer and the messages after it again that a failed regeneration right before this message hid. */
	function restoreReplacedAnswer(message: ChatMessage, chatId: string) {
		const previous = chatStore.messages[chatStore.messages.indexOf(message) - 1];
		if (previous?.regenerate_from_message_id && !isPersistedMessageId(previous.id)) void chatStore.fetchChat(chatId, {silent: true});
	}

	function applyEvent(data: any, chatId: string, msg: ChatMessage | undefined, streamEntry?: ActiveChatStream): Promise<void> | void {
		const userMsg = streamEntry?.userMessage ?? undefined;

		switch (data.type) {
			case 'user_message_saved':
				if (userMsg) {
					const clientId = userMsg.client_id ?? userMsg.id;
					Object.assign(userMsg, data.message, {chat_id: chatId});
					userMsg.client_id = clientId;
					dropLoadedCopy(userMsg);
					restoreReplacedAnswer(userMsg, chatId);
				}
				break;
			case 'interactive_ui':
				if (msg) {
					msg.model_id = data.model_id;
					msg.request_settings.interactive_ui_provider_id = data.provider_id;
				}
				break;
			case 'text_delta':
			case 'reasoning_delta': {
				if (!msg) break;
				const kind = data.type === 'text_delta' ? 'text' : 'reasoning';
				if (kind === 'text') {
					msg.content += data.content;
				} else {
					msg.reasoning_content = (msg.reasoning_content ?? '') + data.content;
				}
				if (!msg.content_parts) msg.content_parts = [];
				const lastPart = msg.content_parts[msg.content_parts.length - 1];
				if (lastPart && lastPart.type === kind) {
					lastPart.text = (lastPart.text || '') + data.content;
				} else {
					msg.content_parts.push({type: kind, text: data.content});
				}
				break;
			}
			case 'tool_call_start':
				if (msg) {
					msg.tool_calls.push({tool_call_id: data.id, tool_name: data.name, input_args: ''} as any);
					if (!msg.content_parts) msg.content_parts = [];
					msg.content_parts.push({type: 'tool_call', id: data.id, name: data.name, arguments: ''});
				}
				break;
			case 'tool_call_delta': {
				const toolCall = msg?.tool_calls?.find(tc => tc.tool_call_id === data.id);
				if (toolCall && typeof toolCall.input_args === 'string') {
					toolCall.input_args += data.args_delta;
				} else if (msg) {
					msg.tool_calls.push({tool_call_id: data.id, tool_name: data.name, input_args: data.args_delta} as any);
					if (!msg.content_parts) msg.content_parts = [];
					if (!msg.content_parts.some(p => p.type === 'tool_call' && p.id === data.id)) {
						msg.content_parts.push({type: 'tool_call', id: data.id, name: data.name, arguments: data.args_delta ?? ''});
					}
				}
				break;
			}
			case 'tool_result': {
				const toolCall = msg?.tool_calls?.find(tc => tc.tool_call_id === data.id);
				if (toolCall) {
					toolCall.output = JSON.stringify(data.output ?? null);
					toolCall.error = data.error || null;
				}
				const imageId = data.output?.image_id;
				if (msg && !data.error && ['imagegen', 'imagegen_generate', 'imagegen_edit'].includes(data.tool_name) && typeof imageId === 'string') {
					if (!msg.content_parts) msg.content_parts = [];
					if (!msg.content_parts.some(part => part.type === 'image' && part.image_id === imageId)) {
						msg.content_parts.push({type: 'image', image_id: imageId});
					}
				}
				break;
			}
			case 'client_tool_call':
				return submitClientToolCall(data, chatId, msg);
			case 'tokens': {
				if (msg) {
					msg.usage_details.input_tokens = data.input;
					msg.usage_details.output_tokens = data.output;
					msg.usage_details.reasoning_tokens = data.reasoning;
				}
				const totalTokens = (data.input || 0) + (data.output || 0);
				if (streamEntry) streamEntry.contextTokens = totalTokens;
				if (chatStore.activeChat?.id === chatId) {
					modelStore.contextTokens = totalTokens;
				}
				break;
			}
			case 'cost':
				if (msg) Object.assign(msg.cost_details, data.cost_details);
				break;
			case 'done': {
				const liveMsg = streamEntry?.assistantMessage ?? msg;
				if (liveMsg) {
					const pendingUiState = liveMsg.ui_state && Object.keys(liveMsg.ui_state).length > 0 ? {...liveMsg.ui_state} : null;
					const clientId = liveMsg.client_id ?? liveMsg.id;
					Object.assign(liveMsg, data.message, {chat_id: chatId});
					liveMsg.client_id = clientId;
					if (pendingUiState) {
						liveMsg.ui_state = {...(liveMsg.ui_state ?? {}), ...pendingUiState};
					}
					dropLoadedCopy(liveMsg);
				}
				if (streamEntry) {
					chatStore.clearStream(streamEntry);
					if (liveMsg?.stream_error) chatStore.keepFailedStream(streamEntry);
					else chatStore.markChatCompletedUnread(chatId, 'replied');
				}
				if (chatStore.activeChat?.id === chatId) {
					if (chatStore.activeChat.is_temporary || !liveMsg || !chatStore.messages.some(m => m.id === liveMsg.id)) {
						chatStore.fetchChat(chatId, {silent: true});
					}
				}
				const chat = streamChat(chatId);
				if (chat) {
					chat.message_count += 2;
					chat.updated_at = new Date().toISOString();
					chatStore.syncChatInList(chat);
				}
				useBudgetStore()
					.fetchMyBudget()
					.catch(() => {});
				break;
			}
			case 'title': {
				const chat = streamChat(chatId);
				if (chat) {
					chat.title = data.title;
					chatStore.syncChatInList(chat);
				}
				break;
			}
			case 'arena_started': {
				const arenaRound = {
					id: data.round_id,
					user_message_id: userMsg?.id ?? null,
					decided: false,
					stream_responses: data.stream_responses,
					show_reasoning: data.show_reasoning,
					candidates: Array.from({length: data.candidates}, (_, index) => ({
						message: arenaMessage(`streaming-arena-${index}`, data.round_id),
						label: arenaLabel(index),
						model_name: null,
						failed: false,
					})),
				};
				if (streamEntry) {
					streamEntry.arenaRound = arenaRound;
				}
				if (chatStore.activeChat?.id === chatId) {
					const placeholderId = streamEntry?.assistantMessage.id ?? msg?.id;
					if (placeholderId) chatStore.messages = chatStore.messages.filter(m => m.id !== placeholderId);
					chatStore.arenaRound = streamEntry?.arenaRound ?? arenaRound;
				}
				break;
			}
			case 'arena_candidate': {
				const round = streamEntry?.arenaRound ?? (chatStore.activeChat?.id === chatId ? chatStore.arenaRound : null);
				const candidate = round?.candidates[data.candidate];
				if (!candidate) break;
				if (data.event.type === 'done') {
					Object.assign(candidate.message, data.event.message);
				} else if (data.event.type === 'error') {
					candidate.failed = true;
					if (!candidate.message.content) candidate.message.content = data.event.message;
				} else {
					return applyEvent(data.event, chatId, candidate.message, streamEntry);
				}
				break;
			}
			case 'arena_done': {
				const round = streamEntry?.arenaRound ?? (chatStore.activeChat?.id === chatId ? chatStore.arenaRound : null);
				if (round) round.user_message_id = userMsg?.id ?? round.user_message_id;
				if (streamEntry) chatStore.clearStream(streamEntry);
				chatStore.markChatCompletedUnread(chatId, 'replied');
				const chat = streamChat(chatId);
				if (chat) {
					chat.updated_at = new Date().toISOString();
					chatStore.syncChatInList(chat);
				}
				useBudgetStore()
					.fetchMyBudget()
					.catch(() => {});
				break;
			}
			case 'subagent_started':
				subagentStarted(data, chatId);
				break;
			case 'subagent':
				return subagentEvent(data.agent_id, data.event);
			case 'waiting_for_agents':
				if (streamEntry) streamEntry.waitingForAgents = true;
				break;
			case 'agent_result':
				if (streamEntry) streamEntry.waitingForAgents = false;
				if (msg) {
					if (!msg.content_parts) msg.content_parts = [];
					msg.content_parts.push({type: 'agent_result', agent_id: data.agent_id, agent: data.agent, status: data.status, result: data.result});
				}
				break;
			case 'subagent_done': {
				const live = chatStore.subagentLive[data.agent_id];
				if (live) {
					live.status = data.status;
					live.activity = null;
					live.finishedAt = Date.now();
				}
				const listed = chatStore.subagents.find(agent => agent.id === data.agent_id);
				if (listed) {
					listed.status = data.status;
					listed.finished_at = new Date().toISOString();
				}
				if (chatStore.activeChat?.id === data.agent_id) chatStore.fetchChat(data.agent_id, {silent: true});
				break;
			}
			case 'error': {
				const liveMsg = streamEntry?.assistantMessage ?? msg;
				if (data.code === 'guard_blocked') {
					if (liveMsg) liveMsg.guard_blocked = data.message;
					if (streamEntry) chatStore.clearStream(streamEntry);
					chatStore.markChatCompletedUnread(chatId, 'failed');
					break;
				}
				console.error('Stream error:', data.code, data.message);
				if (liveMsg) markFailed(liveMsg, data.code ?? null, data.message || useMainStore().getTranslation('chat.errors.request_failed'));
				break;
			}
		}
	}

	function subagentStarted(data: any, chatId: string) {
		chatStore.subagentLive[data.agent_id] = {
			status: 'running',
			agent: data.agent,
			modelId: data.model_id,
			task: data.task,
			activity: null,
			result: null,
			startedAt: Date.now(),
			finishedAt: null,
		};
		const listed = chatStore.subagents.find(agent => agent.id === data.agent_id);
		if (listed) {
			listed.status = 'running';
			listed.model_id = data.model_id;
			listed.finished_at = null;
		} else if (chatStore.activeChat?.id === chatId) {
			chatStore.subagents.push({
				id: data.agent_id,
				title: data.task.slice(0, 80),
				agent: data.agent,
				model_id: data.model_id,
				status: 'running',
				created_at: new Date().toISOString(),
				finished_at: null,
			});
		}
	}

	/** One event of a subagent's turn: its card shows what it does, and its chat, when open, streams it live. */
	function subagentEvent(agentId: string, event: any): Promise<void> | void {
		const live = chatStore.subagentLive[agentId];
		if (live) {
			if (event.type === 'tool_call_start') live.activity = event.name;
			else if (event.type === 'text_delta') live.activity = 'writing';
			else if (event.type === 'done') live.result = event.message.content;
		}
		if (event.type === 'title') {
			const listed = chatStore.subagents.find(agent => agent.id === agentId);
			if (listed) listed.title = event.title;
		}
		if (chatStore.activeChat?.id !== agentId) return;
		const placeholderId = `streaming-subagent-${agentId}`;
		switch (event.type) {
			case 'user_message_saved':
				if (!chatStore.messages.some(m => m.id === event.message.id)) chatStore.messages.push({...event.message, client_id: event.message.id, tool_calls: []});
				return;
			case 'done':
			case 'error':
			case 'title':
				return;
		}
		if (!chatStore.messages.some(m => m.id === placeholderId))
			chatStore.messages.push({
				...newMessage(modelStore, agentId, placeholderId, 'assistant', ''),
				created_at: new Date(live?.startedAt ?? Date.now()).toISOString(),
			});
		return applyEvent(
			event,
			agentId,
			chatStore.messages.find(m => m.id === placeholderId)
		);
	}

	async function submitClientToolCall(data: any, chatId: string, msg: ChatMessage | undefined): Promise<void> {
		const apiBase = useRuntimeConfig().public.apiBase || '';
		const myEpoch = sessionEpoch();
		const abort = sessionAbortController();
		try {
			let result: any;
			let hasError = false;
			try {
				result = await callLocalMcpTool(preferencesStore, data.mcp_server_id, data.mcp_tool_name, data.args, abort.signal);
			} catch (e: any) {
				result = {error: e?.message ?? 'Client MCP tool failed'};
				hasError = true;
			}
			if (myEpoch !== sessionEpoch()) return;
			try {
				await fetch(`${apiBase}/api/v1/chats/${chatId}/stream/tool-result`, {
					method: 'POST',
					headers: {'Content-Type': 'application/json'},
					credentials: 'include',
					body: JSON.stringify({call_id: data.id, result}),
					signal: abort.signal,
				});
			} catch (e) {
				if (myEpoch !== sessionEpoch()) return;
				console.error('Failed to submit client tool result:', e);
			}
			if (myEpoch !== sessionEpoch()) return;
			const toolCall = msg?.tool_calls?.find(tc => tc.tool_call_id === data.id);
			if (toolCall && !hasError) toolCall.output = JSON.stringify(result);
		} finally {
			abort.abort();
		}
	}

	function restoreUnsavedDraft({chatId, userMessage, assistantMessage}: ActiveChatStream, content: string, parts?: any[]): boolean {
		if (!userMessage || isPersistedMessageId(userMessage.id) || chatStore.activeChat?.id !== chatId) return false;
		chatStore.messages = chatStore.messages.filter(m => m.id !== assistantMessage.id && m.id !== userMessage.id);
		chatStore.stageDraft(content, parts);
		return true;
	}

	/** Leaves the open chat when it is gone, such as an expired temporary one, and takes an unsent message along to a new chat of the same kind. */
	async function leaveGoneChat({chatId, userMessage}: ActiveChatStream, content: string, parts?: any[]) {
		const temporary = Boolean(chatStore.activeChat?.is_temporary);
		const epoch = sessionEpoch();
		const left = await chatStore.leaveMissingChat(chatId);
		if (!left || !userMessage || epoch !== sessionEpoch() || chatStore.activeChat) return;
		chatStore.draftTemporary = temporary;
		chatStore.stageDraft(content, parts);
	}

	/** Ends a stream that sent no `done`: an unsaved message returns to the composer, an arena round is loaded as the server saved it, any other failed turn is kept to be shown and retried. */
	async function endUnfinished(streamEntry: ActiveChatStream, content: string, parts?: any[]): Promise<boolean> {
		chatStore.clearStream(streamEntry);
		const error = streamEntry.assistantMessage.stream_error;
		if (error?.code === 'budget_exceeded') {
			useBudgetStore()
				.fetchMyBudget()
				.catch(() => {});
		}
		if (error?.code === 'chat_not_found' && chatStore.activeChat?.id === streamEntry.chatId) {
			await leaveGoneChat(streamEntry, content, parts);
			return false;
		}
		const refused = restoreUnsavedDraft(streamEntry, content, parts);
		const openArena = Boolean(streamEntry.arenaRound) && chatStore.activeChat?.id === streamEntry.chatId;
		if ((refused || openArena) && error) useMainStore().toast(error.message, {type: 'error'});
		if (!refused && error) chatStore.keepFailedStream(streamEntry);
		if (openArena || (!refused && !error && chatStore.activeChat?.id === streamEntry.chatId)) await chatStore.fetchChat(streamEntry.chatId, {silent: true});
		return refused;
	}

	/** Streams a turn; resolves to true when the server refused it before saving the user message. */
	function sendAndStream(chatId: string, content: string, parts?: any[], skipUserMessage = false, regenerateFromMessageId?: string): Promise<boolean> {
		return streamTurn(chatId, captureTurn(content, parts, skipUserMessage, regenerateFromMessageId));
	}

	function prepareTurn(content: string, parts?: any[]) {
		const turn = captureTurn(content, parts);
		return (chatId: string) => streamTurn(chatId, turn);
	}

	function captureTurn(content: string, parts?: any[], skipUserMessage = false, regenerateFromMessageId?: string) {
		const model = modelStore.selectedModel;
		return captureChatTurn(modelStore, {
			content,
			parts,
			skipUserMessage,
			regenerateFromMessageId,
			knowledgeBaseIds: useMainStore().base?.rag?.enabled ? useKnowledgeStore().selectedFor(model ? baseModelId(model) : null) : undefined,
			excluded: useMcpConnectionStore().excluded,
		});
	}

	async function streamTurn(chatId: string, {myEpoch, settings, body}: ReturnType<typeof captureTurn>): Promise<boolean> {
		if (myEpoch !== sessionEpoch() || !settings.selectedModel) return false;
		const {content, parts, skip_user_message: skipUserMessage, regenerate_from_message_id: regenerateFromMessageId} = body;
		const abort = sessionAbortController();

		const userMessageId = skipUserMessage ? null : makePlaceholderId('user');
		const streamingMessageId = makePlaceholderId('streaming');
		const userMessage = userMessageId ? newMessage(settings, chatId, userMessageId, 'user', content, parts) : null;
		const assistantMessage: ChatMessage = {
			...newMessage(settings, chatId, streamingMessageId, 'assistant', ''),
			regenerate_from_message_id: regenerateFromMessageId,
		};

		const streamEntry = chatStore.registerStream({
			chatId,
			userMessage,
			assistantMessage,
			arenaRound: null,
			waitingForAgents: false,
			contextTokens: null,
		});

		if (chatStore.activeChat?.id === chatId) {
			chatStore.arenaRound = null;
			if (streamEntry.userMessage) chatStore.messages.push(streamEntry.userMessage);
			chatStore.messages.push(streamEntry.assistantMessage);
		}

		try {
			const baseUrl = useRuntimeConfig().public.apiBase || '';

			const response = await fetch(`${baseUrl}/api/v1/chats/${chatId}/stream`, {
				method: 'POST',
				headers: {'Content-Type': 'application/json'},
				credentials: 'include',
				body: JSON.stringify(body),
				signal: abort.signal,
			});

			if (!response.ok) {
				const bodyText = await response.text().catch(() => '');
				if (myEpoch !== sessionEpoch()) return false;
				const message = extractStreamErrorMessage(bodyText) ?? useMainStore().getTranslation('chat.errors.request_failed');
				console.error('Stream HTTP error:', response.status, message);
				markFailed(streamEntry.assistantMessage, `http_${response.status}`, message);
				return await endUnfinished(streamEntry, content, parts);
			}

			const reader = response.body?.getReader();
			if (!reader) throw new Error('No response body');

			const decoder = new TextDecoder();
			let buffer = '';

			while (true) {
				if (myEpoch !== sessionEpoch()) {
					await reader.cancel().catch(() => {});
					return false;
				}
				const {done, value} = await reader.read();
				if (done) break;

				buffer += decoder.decode(value, {stream: true});
				const lines = buffer.split('\n');
				buffer = lines.pop() || '';

				for (const line of lines) {
					if (!line.startsWith('data: ')) continue;
					const jsonStr = line.slice(6).trim();
					if (!jsonStr) continue;
					if (myEpoch !== sessionEpoch()) {
						await reader.cancel().catch(() => {});
						return false;
					}

					try {
						const maybePromise = applyEvent(JSON.parse(jsonStr), chatId, streamEntry.assistantMessage, streamEntry);
						if (maybePromise) await maybePromise;
					} catch (e) {
						console.error('Failed to parse SSE event:', e);
					}
				}
			}
			if (myEpoch !== sessionEpoch()) return false;
			if (chatStore.activeStreams[chatId] !== streamEntry) return false;
			return await endUnfinished(streamEntry, content, parts);
		} catch (e) {
			if (myEpoch !== sessionEpoch()) return false;
			console.error('Failed to stream:', e);
			if (chatStore.activeStreams[chatId] !== streamEntry) return false;
			markFailed(streamEntry.assistantMessage, 'network_error', useMainStore().getTranslation('chat.errors.network_failed'));
			return endUnfinished(streamEntry, content, parts);
		} finally {
			abort.abort();
		}
	}

	/** Answers the prompt of an answer again: a saved answer gets another version, a failed one is replaced. */
	async function retryTurn(messageId: string) {
		const chatId = chatStore.activeChat?.id;
		if (!chatId || chatStore.isStreaming) return;
		const params = buildRetryParams(chatStore.messages, messageId);
		if (!params) return;

		chatStore.messages = chatStore.messages.slice(0, params.sliceIndex);
		await sendAndStream(chatId, params.userMessage.content, params.userMessage.content_parts ?? undefined, params.skipUserMessage, params.regenerateFromMessageId);
		if (params.regenerateFromMessageId && chatStore.activeChat?.id === chatId) await chatStore.fetchChat(chatId, {silent: true});
	}

	return {sendAndStream, prepareTurn, retryTurn};
}
