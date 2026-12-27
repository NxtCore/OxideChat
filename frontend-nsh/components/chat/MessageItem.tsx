import {attributes} from '../../lib/page-parts';
import {navigator, requestAnimationFrame, cancelAnimationFrame} from '../../lib/browser';
import {View, Text, Scroll} from 'nsh';
import {each, unref, onKeys} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {Markup, HtmlImg, HtmlDiv, HtmlButton, HtmlTextarea} from '../../ui/html';
import {
	ShadButton,
	ShadTooltip,
	ShadTooltipTrigger,
	ShadTooltipContent,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogFooter,
} from '../../ui';
import {Bot, ChevronLeft, ChevronRight, Pencil, Copy, Check, GitBranch, FileText, ShieldX, Shuffle, AlertCircle, RotateCcw, X} from '../../lib/icons';
import ModelIcon from '../ModelIcon';
import {isPersistedMessageId} from '../../../frontend/utils/chatStream';
import MessageActions from './MessageActions';
import RetryModelPicker from './RetryModelPicker';
import CodePreview from './CodePreview';
import ImagePreview from '../ImagePreview';
import ChatActivity from './activity/ChatActivity';
import ActivitySources from './activity/ActivitySources';
import {groupTurn, type RawStep} from '../../utils/chatActivity';
import InteractiveUiRenderer from './interactive/InteractiveUiRenderer';
import {canRenderInteractiveUi, hasInteractiveUi, splitInteractiveSegments, type UiNode} from '../../../frontend/utils/interactiveUi';
import type {ChatMessage, ChatMessageContentPart, ModelList} from '../../../frontend/types/chat';
import type {ComposerModel} from '../../../frontend/types/presets';
import {useChatStore} from '../../stores/chatStore';
import {useBudgetStore} from '../../stores/budgetStore';
import {useModelStore} from '../../stores/modelStore';
import {usePresetStore} from '../../stores/presetStore';
import {isPresetKey, presetAsModel, providerModelId, splitPresetKey} from '../../../frontend/utils/presets';
import {useIconsStore} from '../../stores/icons';
import {useMainStore} from '../../stores';
import {useMarkdown, createStreamingBlockCache, type RenderedMarkdownBlock, type StreamingBlockCache} from '../../composables/useMarkdown';
import {sanitizeSvg} from '../../utils/sanitizeSvg';
import {useChatStyle} from '../../composables/useChatStyle';
import {computed, ref, onUnmounted, watch, nextTick} from '../../lib/vue';
import {useChatStream} from '../../composables/useChatStream';
import {useStreamAnimation} from '../../composables/useStreamAnimation';
import {useCodeBlockActions} from '../../composables/useCodeBlockActions';
import {fileUrl} from '../../composables/api/files';
import {useInteractiveUiMessage} from '../../composables/useInteractiveUiMessage';
import type {ComponentProps} from '../../lib/vue';

type AgentResultPart = Extract<ChatMessageContentPart, {type: 'agent_result'}>;

type RenderedInteractiveSegment = {key: string; type: 'markdown'; html?: string; blocks?: RenderedMarkdownBlock[]} | {key: string; type: 'ui'; nodes: UiNode[]};

type OrderedPart = (typeof orderedParts.value)[number];

export default function ChatMessageItem(
	props: {
		message: ChatMessage;
		/** An arena answer: no model, icon or actions until the round is decided. */
		blind?: boolean;
	} & ComponentProps
) {
	const store = useMainStore();

	const preferredStyle = useChatStyle();
	const chatStyle = computed(() => (props.blind ? 'log' : preferredStyle.value));
	const chatStore = useChatStore();
	const modelStore = useModelStore();
	const presetStore = usePresetStore();
	const budgetStore = useBudgetStore();
	const {sendAndStream, retryTurn} = useChatStream();
	const iconStore = useIconsStore();
	const {renderStreamingBlocks, renderComplete, highlightRevision} = useMarkdown();
	const stream = useStreamAnimation(() => store.preferences?.streaming_animation);

	// Coalesce streaming markdown renders to at most once per animation frame.
	const streamFrameTick = ref(0);
	const framedContent = ref(props.message.content || '');
	const framedReasoning = ref(props.message.reasoning_content || '');
	let streamRafId: number | null = null;

	function syncStreamSnapshots() {
		framedContent.value = props.message.content || '';
		framedReasoning.value = props.message.reasoning_content || '';
		streamFrameTick.value += 1;
	}

	function scheduleStreamFrame() {
		if (typeof requestAnimationFrame === 'undefined') {
			syncStreamSnapshots();
			return;
		}
		if (streamRafId !== null) return;
		streamRafId = requestAnimationFrame(() => {
			streamRafId = null;
			syncStreamSnapshots();
		});
	}

	function flushStreamFrame() {
		if (streamRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
			cancelAnimationFrame(streamRafId);
			streamRafId = null;
		}
		syncStreamSnapshots();
	}

	onUnmounted(() => {
		if (streamRafId !== null && typeof cancelAnimationFrame !== 'undefined') {
			cancelAnimationFrame(streamRafId);
			streamRafId = null;
		}
	});

	const contentBlockCache = createStreamingBlockCache();
	const reasoningBlockCache = createStreamingBlockCache();
	const partBlockCaches = new Map<number, StreamingBlockCache>();
	const segmentBlockCaches = new Map<string, StreamingBlockCache>();

	function getSegmentBlockCache(key: string): StreamingBlockCache {
		let cache = segmentBlockCaches.get(key);
		if (!cache) {
			cache = createStreamingBlockCache();
			segmentBlockCaches.set(key, cache);
		}
		return cache;
	}

	function getPartBlockCache(index: number): StreamingBlockCache {
		let cache = partBlockCaches.get(index);
		if (!cache) {
			cache = createStreamingBlockCache();
			partBlockCaches.set(index, cache);
		}
		return cache;
	}

	const {previewData, handleCodeBlockClick: handleCodeButtons, closePreview} = useCodeBlockActions();
	const showImagePreview = ref(false);
	const imagePreviewUrl = ref<string | null>(null);
	const imagePreviewFilename = ref<string | undefined>(undefined);

	// Edit state
	const isEditing = ref(false);
	const editContent = ref('');
	const editTextarea = ref<HTMLTextAreaElement | null>(null);
	const userCopied = ref(false);

	const isUser = computed(() => props.message.role === 'user');
	const userBubbleClass = computed(() => `max-w-[85%] bg-muted py-2.5 ${chatStyle.value === 'inspector' ? 'rounded-3xl px-5' : 'rounded-2xl rounded-br-md px-4'}`);
	/** The first message of a subagent chat is the task its main chat gave it. */
	const isTask = computed(() => isUser.value && !!chatStore.activeChat?.subagent && chatStore.messages[0]?.id === props.message.id);

	const SUBAGENT_CALLS = ['spawn_agent', 'message_agent'];

	function subagentId(value: unknown): string | null {
		if (typeof value === 'string') {
			try {
				return subagentId(JSON.parse(value));
			} catch {
				return null;
			}
		}
		return value && typeof value === 'object' && typeof (value as any).agent_id === 'string' ? (value as any).agent_id : null;
	}
	const isStreaming = computed(() => props.message.id.startsWith('streaming-') && !props.message.stream_error && !props.message.guard_blocked);
	const isPersisted = computed(() => isPersistedMessageId(props.message.id));
	const canRetry = computed(() => !chatStore.activeChat?.subagent && (isPersisted.value || chatStore.messages.at(-1)?.id === props.message.id));

	const attachedImages = computed(() => {
		if (!props.message.content_parts || !Array.isArray(props.message.content_parts)) {
			return [];
		}
		return props.message.content_parts
			.filter(part => part.type === 'image')
			.map(part => ({
				image_id: part.image_id,
				url: fileUrl(part.image_id),
			}));
	});

	const attachedFiles = computed(() => {
		const parts = props.message.content_parts;
		return Array.isArray(parts) ? parts.filter((part): part is Extract<ChatMessageContentPart, {type: 'file'}> => part.type === 'file') : [];
	});

	const model = computed(() => {
		if (isUser.value || props.blind) return null;
		const key = props.message.model_key;
		if (!props.message.routed_model && key && isPresetKey(key)) {
			const {key: presetKey, level} = splitPresetKey(key);
			const preset = presetStore.byKey(presetKey);
			const presetModel = preset ? presetAsModel(preset, level, budgetStore.isModelBlocked) : null;
			if (presetModel) return presetModel;
		}
		return modelStore.models.find(m => m.id === (props.message.routed_model?.id ?? props.message.model_id));
	});

	watch(
		() => (!model.value && !isUser.value && !props.blind && !props.message.routed_model ? props.message.model_key : null),
		key => {
			if (key) void modelStore.ensureModel(key);
		},
		{immediate: true}
	);

	const modelDisplayName = computed(() => {
		if (!model.value) return props.message.routed_model?.name ?? null;
		const levelModel = (model.value as ComposerModel).level?.model?.display_name;
		if (levelModel) return `${model.value.display_name} · ${levelModel}`;
		if (model.value.display_name) return model.value.display_name;
		const modelId = props.message.model_id;
		if (modelId?.includes(':')) {
			return modelId.split(':')[1];
		}
		return modelId;
	});

	const isLastAssistantMessage = computed(() => {
		const messages = chatStore.messages;
		const lastAssistant = [...messages].reverse().find(m => m.role === 'assistant');
		return lastAssistant?.id === props.message.id;
	});

	const providerIcon = computed(() => {
		if (!model.value) return null;
		if (model.value.icon) {
			return {type: 'svg' as const, icon: sanitizeSvg(model.value.icon)};
		}
		return iconStore.getProviderIcon(model.value.provider.name, providerModelId(model.value));
	});

	const interactiveEnabled = computed(() => !props.blind && !chatStore.activeChat?.subagent && canRenderInteractiveUi(props.message, store.base?.interactive_ui));
	const hasInteractiveContent = computed(
		() => !isUser.value && interactiveEnabled.value && hasInteractiveUi(isStreaming.value ? framedContent.value : props.message.content || '')
	);

	function buildRenderedSegments(text: string, streaming: boolean, cachePrefix: string): RenderedInteractiveSegment[] {
		const segments = splitInteractiveSegments(text, streaming);
		return segments.map(seg => {
			if (seg.type === 'ui') {
				return {key: `${cachePrefix}-ui-${seg.index}`, type: 'ui' as const, nodes: seg.nodes};
			}
			if (streaming) {
				const cacheKey = `${cachePrefix}-md-${seg.index}`;
				const cache = getSegmentBlockCache(cacheKey);
				return {
					key: cacheKey,
					type: 'markdown' as const,
					blocks: renderStreamingBlocks(seg.content, cache, (html, blockIdx) => stream.decorate(`${cacheKey}:${blockIdx}`, html)),
				};
			}
			return {
				key: `${cachePrefix}-md-${seg.index}`,
				type: 'markdown' as const,
				html: renderComplete(seg.content),
			};
		});
	}

	const renderedInteractiveSegments = computed<RenderedInteractiveSegment[]>(() => {
		if (!hasInteractiveContent.value) return [];
		if (isStreaming.value) {
			void streamFrameTick.value;
			void highlightRevision.value;
			return buildRenderedSegments(framedContent.value, true, 'content');
		}
		void highlightRevision.value;
		return buildRenderedSegments(props.message.content || '', false, 'content');
	});

	const renderedContent = computed(() => {
		if (!props.message.content) return '';
		if (isStreaming.value) return '';
		return renderComplete(props.message.content);
	});

	const renderedContentBlocks = computed<RenderedMarkdownBlock[]>(() => {
		if (!isStreaming.value || !framedContent.value) return [];
		void highlightRevision.value;
		const revealed = stream.reveal('content', framedContent.value);
		return renderStreamingBlocks(revealed, contentBlockCache, (html, blockIdx) => stream.decorate(`content:${blockIdx}`, html));
	});

	const hasInterleavedParts = computed(() => {
		if (isUser.value) return false;
		const parts = props.message.content_parts;
		return Array.isArray(parts) && parts.some(p => p.type === 'tool_call' || p.type === 'agent_result');
	});

	const partHtmlCache = new Map<number, {text: string; highlightRev: number; html: string}>();

	function renderPartComplete(index: number, fullText: string): string {
		const highlightRev = highlightRevision.value;
		const cached = partHtmlCache.get(index);
		if (cached?.text === fullText && cached.highlightRev === highlightRev) return cached.html;
		const html = renderComplete(fullText);
		partHtmlCache.set(index, {text: fullText, highlightRev, html});
		return html;
	}

	function renderPartStreamingBlocks(index: number, fullText: string, animated: boolean): RenderedMarkdownBlock[] {
		void streamFrameTick.value;
		void highlightRevision.value;
		const text = animated ? stream.reveal(index, fullText) : fullText;
		const cache = getPartBlockCache(index);
		return animated
			? renderStreamingBlocks(text, cache, (markup, blockIdx) => stream.decorate(`part:${index}:${blockIdx}`, markup))
			: renderStreamingBlocks(text, cache);
	}

	watch(
		() => {
			if (!isStreaming.value) return null;
			const parts = props.message.content_parts;
			const lastPart = Array.isArray(parts) && parts.length > 0 ? parts[parts.length - 1] : null;
			const lastPartLen = lastPart && 'text' in lastPart && typeof lastPart.text === 'string' ? lastPart.text.length : 0;
			return `${props.message.content.length}:${props.message.reasoning_content?.length ?? 0}:${parts?.length ?? 0}:${lastPartLen}`;
		},
		val => {
			if (val !== null) scheduleStreamFrame();
		}
	);

	watch(isStreaming, streaming => {
		if (!streaming) flushStreamFrame();
	});

	const toolCalls = computed(() => {
		const parts = props.message.content_parts;
		const names = new Map(Array.isArray(parts) ? parts.flatMap(part => (part.type === 'tool_call' ? [[part.id, part.name] as const] : [])) : []);
		return (props.message.tool_calls ?? []).map(tool => ({...tool, tool_name: names.get(tool.tool_call_id) ?? tool.tool_name}));
	});

	const orderedParts = computed(() => {
		if (!Array.isArray(props.message.content_parts)) return [];
		const parts = props.message.content_parts.filter(part => part.type !== 'tool_result' && part.type !== 'file');
		const streaming = isStreaming.value;
		if (streaming) void streamFrameTick.value;
		return parts.map((part, index) => {
			if (part.type === 'agent_result') {
				return {type: 'agent_result' as const, saved: part, agentId: part.agent_id, agent: part.agent, status: part.status, result: part.result};
			}
			if (part.type === 'tool_call') {
				const tool = toolCalls.value.find(tc => tc.tool_call_id === part.id);
				if (SUBAGENT_CALLS.includes(part.name)) {
					const agentId = subagentId(tool?.output) ?? subagentId(tool?.input_args);
					const savedResult = tool?.error
						? undefined
						: parts.slice(index + 1).find((later): later is AgentResultPart => later.type === 'agent_result' && later.agent_id === agentId);
					return {type: 'subagent' as const, tool, agentId, savedResult: savedResult ?? null};
				}
				return {type: 'tool_call' as const, tool};
			}
			if (part.type === 'image') {
				return {
					type: 'image' as const,
					imageId: part.image_id,
					url: fileUrl(part.image_id),
				};
			}
			if (part.type === 'reasoning') {
				if (streaming) {
					return {type: 'reasoning' as const, text: part.text, html: '', blocks: renderPartStreamingBlocks(index, part.text, false)};
				}
				return {type: 'reasoning' as const, text: part.text, html: renderPartComplete(index, part.text), blocks: undefined};
			}
			if (interactiveEnabled.value && hasInteractiveUi(part.text)) {
				return {type: 'text' as const, text: part.text, html: '', blocks: undefined, segments: buildRenderedSegments(part.text, streaming, `part-${index}`)};
			}
			if (streaming) {
				return {type: 'text' as const, text: part.text, html: '', blocks: renderPartStreamingBlocks(index, part.text, true), segments: undefined};
			}
			return {type: 'text' as const, text: part.text, html: renderPartComplete(index, part.text), blocks: undefined, segments: undefined};
		});
	});

	function rawStep(part: OrderedPart, key: string): RawStep | [] {
		if (part.type === 'reasoning') return {kind: 'thought', key, text: part.text, html: part.html, blocks: part.blocks};
		if (part.type === 'text') return {kind: 'note', key, text: part.text, html: part.html, blocks: part.blocks};
		if (part.type === 'tool_call' && part.tool) return {kind: 'tool', key: part.tool.tool_call_id, tool: part.tool};
		if (part.type === 'subagent' && part.tool)
			return {kind: 'agent', key: part.tool.tool_call_id, tool: part.tool, agentId: part.agentId, savedResult: part.savedResult};
		if (part.type === 'agent_result') return {kind: 'agent_result', key, agentId: part.agentId, agent: part.agent, status: part.status, result: part.result};
		return [];
	}

	const displayParts = computed<(OrderedPart | {type: 'activity'; steps: RawStep[]})[]>(() => {
		if (!hasInterleavedParts.value) {
			const sole = soleActivity.value;
			return sole ? [{type: 'activity' as const, steps: sole}] : [];
		}
		const shownByCall = new Set(orderedParts.value.map(part => (part.type === 'subagent' ? part.savedResult : null)));
		const indexed = orderedParts.value.map((part, index) => ({part, key: `part-${index}`})).filter(({part}) => part.type !== 'text' || part.text.trim());
		return groupTurn(
			indexed,
			({part}) => {
				if (part.type === 'text') return part.segments ? 'content' : 'text';
				if (part.type === 'agent_result') return 'result';
				if (part.type === 'subagent') return part.agentId && !part.tool?.error ? 'agent' : 'step';
				return part.type === 'image' ? 'content' : 'step';
			},
			!isStreaming.value
		).flatMap<OrderedPart | {type: 'activity'; steps: RawStep[]}>(block => {
			if ('part' in block) return block.part.part;
			const steps = block.steps.flatMap(({part, key}) => (part.type === 'agent_result' && shownByCall.has(part.saved) ? [] : rawStep(part, key)));
			return steps.length ? {type: 'activity' as const, steps} : [];
		});
	});

	const soleActivity = computed<RawStep[] | null>(() => {
		if (isUser.value || hasInterleavedParts.value) return null;
		const steps: RawStep[] = toolCalls.value.map(tool => ({kind: 'tool', key: tool.tool_call_id, tool}));
		if (props.message.reasoning_content) {
			steps.unshift({
				kind: 'thought',
				key: 'part-0',
				text: isStreaming.value ? framedReasoning.value : props.message.reasoning_content,
				html: isStreaming.value ? undefined : renderedReasoning.value,
				blocks: isStreaming.value ? renderedReasoningBlocks.value : undefined,
			});
		}
		return steps.length || (isStreaming.value && !props.message.content) ? steps : null;
	});

	const allMessageUiNodes = computed<UiNode[]>(() => {
		if (isUser.value) return [];
		if (hasInterleavedParts.value) {
			const nodes: UiNode[] = [];
			for (const part of orderedParts.value) {
				if (part.type === 'text' && part.segments) {
					for (const seg of part.segments) {
						if (seg.type === 'ui') nodes.push(...seg.nodes);
					}
				}
			}
			return nodes;
		}
		return renderedInteractiveSegments.value.flatMap(seg => (seg.type === 'ui' ? seg.nodes : []));
	});

	const interactiveUi = useInteractiveUiMessage(
		() => props.message,
		() => allMessageUiNodes.value,
		() => isStreaming.value,
		() => interactiveEnabled.value
	);

	const renderedReasoning = computed(() => {
		if (!props.message.reasoning_content || isStreaming.value) return '';
		return renderComplete(props.message.reasoning_content);
	});

	const renderedReasoningBlocks = computed<RenderedMarkdownBlock[]>(() => {
		if (!isStreaming.value || !framedReasoning.value) return [];
		void highlightRevision.value;
		return renderStreamingBlocks(framedReasoning.value, reasoningBlockCache);
	});

	function handleContentClick(event: MouseEvent) {
		handleCodeButtons(event);

		const target = event.target as HTMLElement;
		const imgTag = target.closest('img') ?? target.querySelector<HTMLImageElement>(':scope[data-preview-image] > img');
		if (imgTag && imgTag.src) {
			const alt = imgTag.alt || 'image';
			const filename = `${alt.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9-_]/g, '')}.png`;
			openImagePreview(imgTag.src, filename);
		}
	}

	function openImagePreview(url: string, filename?: string) {
		imagePreviewUrl.value = url;
		imagePreviewFilename.value = filename;
		showImagePreview.value = true;
	}

	function closeImagePreview() {
		showImagePreview.value = false;
		imagePreviewUrl.value = null;
		imagePreviewFilename.value = undefined;
	}

	function handleForkNavigation(direction: 'prev' | 'next') {
		const forkIndex = Number.isFinite(props.message.fork_index) ? props.message.fork_index : 0;
		const newIndex = direction === 'prev' ? forkIndex - 1 : forkIndex + 1;
		if (!chatStore.activeChat) return;
		if (!Number.isInteger(newIndex) || newIndex < 1) return;
		chatStore.switchFork(chatStore.activeChat.id, props.message.id, newIndex);
	}

	async function copyUserContent() {
		if (!props.message.content) return;
		await navigator.clipboard.writeText(props.message.content);
		userCopied.value = true;
		setTimeout(() => {
			userCopied.value = false;
		}, 2000);
	}

	async function handleBranch() {
		if (!chatStore.activeChat) return;
		await chatStore.branchFromMessage(chatStore.activeChat.id, props.message.id);
	}

	function startEdit() {
		editContent.value = props.message.content;
		isEditing.value = true;
		nextTick(() => {
			editTextarea.value?.focus();
		});
	}

	function cancelEdit() {
		isEditing.value = false;
		editContent.value = '';
	}

	function retryWithModel(model: ModelList) {
		modelStore.setSelectedModel(model);
		return retryTurn(props.message.id);
	}

	async function dismissStreamError() {
		const chatId = chatStore.activeChat?.id;
		if (chatId) chatStore.forgetFailedStream(chatId);
		const hasPartialOutput = Boolean(
			props.message.content || props.message.reasoning_content || props.message.tool_calls?.length || props.message.content_parts?.length
		);
		const replacesAnswer = Boolean(props.message.regenerate_from_message_id);
		if (isPersisted.value || (hasPartialOutput && !replacesAnswer)) {
			props.message.stream_error = null;
			return;
		}
		const prompt = chatStore.messages[chatStore.messages.findIndex(m => m.id === props.message.id) - 1];
		const unsavedPrompt = prompt?.role === 'user' && !isPersistedMessageId(prompt.id) ? prompt : null;
		chatStore.messages = chatStore.messages.filter(m => m.id !== props.message.id && m.id !== unsavedPrompt?.id);
		if (unsavedPrompt) chatStore.stageDraft(unsavedPrompt.content, unsavedPrompt.content_parts ?? undefined);
		if (chatId && replacesAnswer) await chatStore.fetchChat(chatId, {silent: true});
	}

	async function saveEdit() {
		if (!chatStore.activeChat || editContent.value === props.message.content) {
			cancelEdit();
			return;
		}

		const chatId = chatStore.activeChat.id;
		const newContent = editContent.value;

		// Create the fork with edited content
		const newMessage = await chatStore.editMessage(chatId, props.message.id, newContent);
		cancelEdit();

		if (!newMessage) {
			return;
		}

		// Reload the chat to get the new fork path (messages up to the edited message)
		await chatStore.fetchChat(chatId, {silent: true});

		// Trigger a new generation with the edited message
		// Pass skipUserMessage=true since the edited message already exists in the database
		await sendAndStream(chatId, newContent, undefined, true);
	}

	return (
		<View class={cx('shrink min-w-auto group relative flex gap-4', props.class)} testID='message' {...attributes({'data-role': props.message.role})}>
			<If when={chatStyle.value === 'thread' && !isUser.value}>
				<View class='relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full overflow-hidden bg-muted'>
					<If
						when={providerIcon.value?.type === 'svg'}
						else={
							<If when={providerIcon.value?.type === 'png'} else={<Bot class='h-4 w-4 text-muted-foreground' />}>
								<HtmlImg class='shrink h-full w-full object-contain p-1.5' src={providerIcon.value.icon} alt='Provider icon' />
							</If>
						}
					>
						<Markup class='shrink h-full w-full p-1.5 [&>svg]:h-full [&>svg]:w-full' html={providerIcon.value.icon} />
					</If>
				</View>
			</If>
			<View
				class={cx('flex min-w-0 flex-1 flex-col gap-2', [
					isUser.value ? 'items-end' : 'items-start',
					chatStyle.value === 'thread' && !isUser.value ? 'pt-1' : '',
				])}
			>
				<If when={!isUser.value && displayParts.value.length}>
					<View class='shrink flex flex-col w-full max-w-3xl gap-3'>
						<Each of={each(displayParts.value)} key={(part, idx) => idx}>
							{(part, idx) => (
								<If
									when={part().type === 'activity'}
									else={
										<If
											when={part().type === 'text' && part().segments}
											else={
												<If
													when={part().type === 'text' && part().blocks}
													else={
														<If
															when={part().type === 'text'}
															else={
																<If when={part().type === 'image'}>
																	<HtmlButton
																		class={cx(
																			'shrink w-fit max-w-full overflow-hidden rounded-lg border border-border cursor-pointer hover:opacity-90 transition-opacity focus-ring-visible'
																		)}
																		type='button'
																		accessibilityLabel={store.getTranslation('chat.tool_execution.generated_image')}
																		onClick={() => {
																			openImagePreview(part().url, `${part().imageId}.png`);
																		}}
																	>
																		<Text>
																			<HtmlImg
																				class='max-h-96 max-w-full object-contain'
																				src={part().url}
																				alt={store.getTranslation('chat.tool_execution.generated_image')}
																			/>
																		</Text>
																	</HtmlButton>
																</If>
															}
														>
															<Markup
																class='shrink prose prose-sm md:prose-base chat-prose dark:prose-invert w-full max-w-3xl'
																html={part().html}
																onClick={handleContentClick}
															/>
														</If>
													}
												>
													<HtmlDiv
														class='shrink prose prose-sm md:prose-base chat-prose dark:prose-invert w-full max-w-3xl'
														onClick={handleContentClick}
													>
														<Each of={each(part().blocks)} key={block => block.key}>
															{block => <Markup html={block().html} />}
														</Each>
													</HtmlDiv>
												</If>
											}
										>
											<Each of={each(part().segments)} key={seg => seg.key}>
												{seg => (
													<If
														when={seg().type === 'markdown' && seg().blocks}
														else={
															<If
																when={seg().type === 'markdown'}
																else={
																	<InteractiveUiRenderer
																		nodes={seg().nodes}
																		path={seg().key}
																		state={unref(interactiveUi).state.value}
																		initialState={unref(interactiveUi).initialState.value}
																		disabled={props.blind || chatStore.isStreaming}
																		onUpdateState={unref(interactiveUi).applyPatch}
																		onAction={unref(interactiveUi).reviewAction}
																	/>
																}
															>
																<Markup
																	class='shrink prose prose-sm md:prose-base chat-prose dark:prose-invert w-full max-w-3xl'
																	html={seg().html}
																	onClick={handleContentClick}
																/>
															</If>
														}
													>
														<HtmlDiv
															class='shrink prose prose-sm md:prose-base chat-prose dark:prose-invert w-full max-w-3xl'
															onClick={handleContentClick}
														>
															<Each of={each(seg().blocks)} key={block => block.key}>
																{block => <Markup html={block().html} />}
															</Each>
														</HtmlDiv>
													</If>
												)}
											</Each>
										</If>
									}
								>
									<ChatActivity
										chatStyle={chatStyle.value}
										steps={part().steps}
										streaming={isStreaming.value}
										last={hasInterleavedParts.value ? idx() === displayParts.value.length - 1 : !props.message.content}
										only={displayParts.value.filter(other => other.type === 'activity').length === 1}
										message={props.message}
										run={idx()}
										onContentClick={handleContentClick}
									/>
								</If>
							)}
						</Each>
						<If when={!isStreaming.value}>
							<ActivitySources tools={toolCalls.value} />
						</If>
					</View>
				</If>
				<If when={isUser.value && attachedImages.value.length > 0}>
					<View class='shrink flex gap-2 flex-wrap max-w-3xl mb-2'>
						<Each of={each(attachedImages.value)} key={img => img.image_id}>
							{img => (
								<HtmlButton
									class={cx(
										'shrink rounded-lg overflow-hidden border border-border max-w-xs cursor-pointer hover:opacity-90 transition-opacity focus-ring-visible'
									)}
									type='button'
									accessibilityLabel={`Preview attached image ${img().image_id}`}
									onClick={() => {
										openImagePreview(img().url, `attached-${img().image_id}.png`);
									}}
								>
									<Text>
										<HtmlImg class='max-h-64 object-contain' src={img().url} alt={`Attached image ${img().image_id}`} />
									</Text>
								</HtmlButton>
							)}
						</Each>
					</View>
				</If>
				<If when={isUser.value && attachedFiles.value.length > 0}>
					<View class='shrink flex max-w-3xl flex-wrap justify-end gap-2'>
						<Each of={each(attachedFiles.value)} key={file => file.attachment_id}>
							{file => (
								<View
									class='shrink min-w-auto flex max-w-60 items-center gap-1.5 rounded-lg border border-border bg-muted/50 px-2 py-1 text-xs'
									testID='message-attachment'
								>
									<FileText class='h-3.5 w-3.5 shrink-0 text-muted-foreground' />
									<Text class='shrink truncate'>{file().filename}</Text>
								</View>
							)}
						</Each>
					</View>
				</If>
				<If when={isUser.value && (props.message.content || !isStreaming.value)}>
					<View class='shrink relative flex w-full min-w-0 flex-col items-end gap-2'>
						<If
							when={!isEditing.value && isTask.value}
							else={
								<If
									when={!isEditing.value}
									else={
										<View class='shrink block w-full max-w-3xl'>
											<HtmlTextarea
												class={cx(
													'w-full min-h-25 rounded-xl bg-muted/50 px-4 py-2 text-foreground border border-border focus-ring-visible resize-none'
												)}
												ref={(el: any) => {
													editTextarea.value = dom(el);
												}}
												modelValue={editContent.value}
												onUpdateModelValue={($value: any) => {
													editContent.value = $value;
												}}
												accessibilityLabel={store.getTranslation('chat.message_item.edit_message')}
												onKeydown={onKeys('escape', cancelEdit)}
											/>
											<View class='flex gap-2 mt-2 justify-end'>
												<ShadButton variant='ghost' size='sm' onClick={cancelEdit}>
													<Text class='shrink min-w-auto'>{store.getTranslation('chat.message_item.cancel')}</Text>
												</ShadButton>
												<ShadButton size='sm' onClick={saveEdit}>
													<Text class='shrink min-w-auto'>{store.getTranslation('chat.message_item.save_and_fork')}</Text>
												</ShadButton>
											</View>
										</View>
									}
								>
									<Markup
										class={cx('shrink prose prose-sm md:prose-base chat-prose dark:prose-invert text-foreground', userBubbleClass.value)}
										testID='user-bubble'
										html={renderedContent.value}
										onClick={handleContentClick}
									/>
								</If>
							}
						>
							<View class='shrink block w-full max-w-3xl rounded-xl border border-border bg-card' testID='subagent-task'>
								<Text class='border-b border-border px-4 py-2 text-xs text-muted-foreground'>
									{store.getTranslation('subagents.task')}
									<If when={chatStore.activeChat?.subagent?.agent}>
										{' · '}
										{chatStore.activeChat.subagent.agent}
									</If>
								</Text>
								<Markup
									class='prose prose-sm md:prose-base chat-prose dark:prose-invert max-w-none px-4 py-2 text-foreground'
									html={renderedContent.value}
									onClick={handleContentClick}
								/>
							</View>
						</If>
						<If when={!isEditing.value && !isStreaming.value && !chatStore.activeChat?.subagent}>
							<View class='shrink absolute right-0 top-full z-10 flex items-center gap-0.5 opacity-0 transition-opacity pointer-coarse:opacity-100 group-hover:opacity-100 focus-within:opacity-100'>
								<If when={props.message.sibling_count > 1}>
									<ShadButton
										class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
										type='button'
										variant='ghost'
										size='icon'
										accessibilityLabel='Previous version'
										disabled={props.message.fork_index <= 1}
										onClick={() => {
											handleForkNavigation('prev');
										}}
									>
										<ChevronLeft class='h-3.5 w-3.5' accessibilityElementsHidden />
									</ShadButton>
									<Text class='shrink min-w-10 text-center text-xs tabular-nums text-muted-foreground select-none'>
										{props.message.fork_index}
										{'/'}
										{props.message.sibling_count}
									</Text>
									<ShadButton
										class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
										type='button'
										variant='ghost'
										size='icon'
										accessibilityLabel='Next version'
										disabled={props.message.fork_index >= props.message.sibling_count}
										onClick={() => {
											handleForkNavigation('next');
										}}
									>
										<ChevronRight class='h-3.5 w-3.5' accessibilityElementsHidden />
									</ShadButton>
									<View class='shrink block w-px h-4 bg-border/50 mx-0.5' />
								</If>
								<If when={isPersisted.value}>
									<ShadTooltip>
										<ShadTooltipTrigger asChild>
											<ShadButton
												class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
												type='button'
												variant='ghost'
												size='icon'
												accessibilityLabel={store.getTranslation('chat.message_item.edit_message')}
												onClick={startEdit}
											>
												<Pencil class='h-3.5 w-3.5' accessibilityElementsHidden />
											</ShadButton>
										</ShadTooltipTrigger>
										<ShadTooltipContent side='top' sideOffset={8}>
											<Text class='text-xs' web={{element: 'p'}}>
												{store.getTranslation('chat.message_item.edit_message')}
											</Text>
										</ShadTooltipContent>
									</ShadTooltip>
								</If>
								<ShadTooltip>
									<ShadTooltipTrigger asChild>
										<ShadButton
											class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
											type='button'
											variant='ghost'
											size='icon'
											accessibilityLabel={
												userCopied.value
													? store.getTranslation('chat.message_item.copied')
													: store.getTranslation('chat.message_item.copy_message')
											}
											onClick={copyUserContent}
										>
											<If when={userCopied.value} else={<Copy class='h-3.5 w-3.5' accessibilityElementsHidden />}>
												<Check class='h-3.5 w-3.5 text-primary' accessibilityElementsHidden />
											</If>
										</ShadButton>
									</ShadTooltipTrigger>
									<ShadTooltipContent side='top' sideOffset={8}>
										<Text class='text-xs' web={{element: 'p'}}>
											{userCopied.value ? store.getTranslation('chat.message_item.copied') : store.getTranslation('chat.message_item.copy_message')}
										</Text>
									</ShadTooltipContent>
								</ShadTooltip>
								<If when={isPersisted.value}>
									<ShadTooltip>
										<ShadTooltipTrigger asChild>
											<ShadButton
												class='h-7 w-7 text-muted-foreground hover:text-foreground hover:bg-accent/50'
												type='button'
												variant='ghost'
												size='icon'
												accessibilityLabel={store.getTranslation('chat.message_item.branch_to_new_chat')}
												onClick={handleBranch}
											>
												<GitBranch class='h-3.5 w-3.5' accessibilityElementsHidden />
											</ShadButton>
										</ShadTooltipTrigger>
										<ShadTooltipContent side='top' sideOffset={8}>
											<Text class='text-xs' web={{element: 'p'}}>
												{store.getTranslation('chat.message_item.branch_to_new_chat')}
											</Text>
										</ShadTooltipContent>
									</ShadTooltip>
								</If>
							</View>
						</If>
					</View>
				</If>
				<If
					when={isUser.value && props.message.blocked}
					else={
						<If
							when={props.message.guard_blocked}
							else={
								<If
									when={
										!isUser.value &&
										!hasInterleavedParts.value &&
										hasInteractiveContent.value &&
										(isStreaming.value ? framedContent.value : props.message.content)
									}
									else={
										<If
											when={!isUser.value && !hasInterleavedParts.value && isStreaming.value && props.message.content}
											else={
												<If
													when={
														!isUser.value &&
														!hasInterleavedParts.value &&
														(props.message.content || (!isStreaming.value && !props.message.stream_error))
													}
												>
													<Markup
														class='shrink prose prose-sm md:prose-base chat-prose dark:prose-invert w-full max-w-3xl'
														html={renderedContent.value}
														onClick={handleContentClick}
													/>
												</If>
											}
										>
											<HtmlDiv
												class='shrink prose prose-sm md:prose-base chat-prose dark:prose-invert w-full max-w-3xl'
												onClick={handleContentClick}
											>
												<Each of={each(renderedContentBlocks.value)} key={block => block.key}>
													{block => <Markup html={block().html} />}
												</Each>
											</HtmlDiv>
										</If>
									}
								>
									<View class='shrink flex w-full max-w-3xl flex-col gap-2'>
										<Each of={each(renderedInteractiveSegments.value)} key={seg => seg.key}>
											{seg => (
												<If
													when={seg().type === 'markdown' && seg().blocks}
													else={
														<If
															when={seg().type === 'markdown'}
															else={
																<InteractiveUiRenderer
																	nodes={seg().nodes}
																	path={seg().key}
																	state={unref(interactiveUi).state.value}
																	initialState={unref(interactiveUi).initialState.value}
																	disabled={props.blind || chatStore.isStreaming}
																	onUpdateState={unref(interactiveUi).applyPatch}
																	onAction={unref(interactiveUi).reviewAction}
																/>
															}
														>
															<Markup
																class='shrink prose prose-sm md:prose-base chat-prose dark:prose-invert w-full max-w-3xl'
																html={seg().html}
																onClick={handleContentClick}
															/>
														</If>
													}
												>
													<HtmlDiv
														class='shrink prose prose-sm md:prose-base chat-prose dark:prose-invert w-full max-w-3xl'
														onClick={handleContentClick}
													>
														<Each of={each(seg().blocks)} key={block => block.key}>
															{block => <Markup html={block().html} />}
														</Each>
													</HtmlDiv>
												</If>
											)}
										</Each>
									</View>
								</If>
							}
						>
							<View
								class='shrink flex max-w-3xl items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive'
								role='alert'
								testID='message-guard-blocked'
							>
								<ShieldX class='mt-0.5 h-4 w-4 shrink-0' accessibilityElementsHidden />
								<View class='shrink min-w-auto block space-y-0.5'>
									<Text class='font-medium' web={{element: 'p'}}>
										{store.getTranslation('chat.guard_blocked_title')}
									</Text>
									<Text web={{element: 'p'}}>{props.message.guard_blocked}</Text>
								</View>
							</View>
						</If>
					}
				>
					<View
						class='shrink flex max-w-3xl items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive'
						role='alert'
						testID='message-guard-blocked'
					>
						<ShieldX class='mt-0.5 h-4 w-4 shrink-0' accessibilityElementsHidden />
						<Text class='shrink min-w-auto font-medium' web={{element: 'p'}}>
							{store.getTranslation('chat.guard_blocked_title')}
						</Text>
					</View>
				</If>
				<If when={!isUser.value && props.message.stream_error && !props.message.guard_blocked}>
					<View
						class='shrink flex w-full max-w-3xl flex-col gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground'
						role='alert'
						testID='message-stream-error'
					>
						<View class='shrink flex items-start gap-2.5'>
							<AlertCircle class='mt-0.5 h-4 w-4 shrink-0 text-destructive' />
							<View class='block min-w-0 flex-1 space-y-0.5'>
								<Text class='font-medium text-destructive' web={{element: 'p'}}>
									{store.getTranslation('chat.stream_error.title')}{' '}
									<If when={props.message.stream_error.code}>
										<>
											<View class='h-0 w-1.5' />
											<Text class='rounded bg-destructive/15 px-1.5 py-0.5 font-mono text-[11px] font-normal text-destructive/90'>
												{props.message.stream_error.code}
											</Text>
										</>
									</If>
								</Text>
								<Text class={cx('break-words text-sm text-foreground/90')} testID='stream-error-message' web={{element: 'p'}}>
									{props.message.stream_error.message}
								</Text>
							</View>
							<ShadButton
								class='h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground'
								variant='ghost'
								size='icon'
								testID='stream-error-dismiss'
								accessibilityLabel={store.getTranslation('chat.stream_error.dismiss')}
								onClick={dismissStreamError}
							>
								<X class='h-3.5 w-3.5' />
							</ShadButton>
						</View>
						<If when={canRetry.value}>
							<View class='shrink flex flex-wrap items-center gap-2 pl-6'>
								<ShadButton
									class='h-7 gap-1.5 bg-background/80 text-xs'
									variant='outline'
									size='sm'
									testID='stream-error-retry'
									disabled={chatStore.isStreaming}
									onClick={() => {
										retryTurn(props.message.id);
									}}
								>
									<RotateCcw class='h-3.5 w-3.5' />
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.stream_error.retry')}</Text>
								</ShadButton>
								<RetryModelPicker disabled={chatStore.isStreaming} onSelect={retryWithModel} />
							</View>
						</If>
					</View>
				</If>
				<If when={!isUser.value && !isStreaming.value && !props.blind && !props.message.guard_blocked}>
					<View class='shrink flex items-center gap-3 mt-1'>
						<If when={modelDisplayName.value && !props.message.routed_model}>
							<View class='shrink min-w-auto flex items-center gap-1.5 text-[13px] text-muted-foreground'>
								<If when={chatStyle.value !== 'thread'}>
									<ModelIcon
										icon={model.value?.icon}
										provider={model.value?.provider.name}
										modelId={model.value ? providerModelId(model.value) : undefined}
										size='h-3.5 w-3.5'
									/>
								</If>
								<Text class='shrink min-w-auto'>{modelDisplayName.value}</Text>
							</View>
						</If>
						<If when={props.message.routed_model}>
							<View
								class='shrink min-w-auto inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-xs text-primary'
								testID='message-guard-routed'
							>
								<Shuffle class='h-3 w-3' accessibilityElementsHidden />
								<Text class='shrink min-w-auto'>{store.getTranslation('chat.guard_routed', {model: props.message.routed_model.name})}</Text>
							</View>
						</If>
						<MessageActions
							class={cx(
								props.message.stream_error || isLastAssistantMessage.value
									? 'opacity-100'
									: 'opacity-0 transition-opacity pointer-coarse:opacity-100 group-hover:opacity-100 focus-within:opacity-100'
							)}
							message={props.message}
							modelName={modelDisplayName.value || undefined}
							canRegenerate={canRetry.value}
							currentIndex={props.message.fork_index}
							siblingCount={props.message.sibling_count}
							onNavigate={handleForkNavigation}
						/>
					</View>
				</If>
				<If when={interactiveEnabled.value && unref(interactiveUi).saveFailed.value}>
					<View class='shrink flex items-center gap-2 text-sm text-destructive' role='alert'>
						<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.save_failed')}</Text>
						<ShadButton size='sm' variant='outline' testID='interactive-retry' onClick={unref(interactiveUi).persistNow}>
							<Text class='shrink min-w-auto'>{store.getTranslation('chat.interactive_ui.retry')}</Text>
						</ShadButton>
					</View>
				</If>
				<If when={interactiveEnabled.value && unref(interactiveUi).pendingMessage.value}>
					<ShadDialog
						open
						onUpdateOpen={open => {
							if (!open) unref(interactiveUi).pendingMessage.value = '';
						}}
					>
						<ShadDialogContent>
							<ShadDialogHeader>
								<ShadDialogTitle>
									<Text>{store.getTranslation('chat.interactive_ui.review_message')}</Text>
								</ShadDialogTitle>
							</ShadDialogHeader>
							<Scroll
								keyboardShouldPersistTaps='handled'
								class={cx('font-mono max-h-[50vh] whitespace-pre-wrap break-words rounded-md bg-muted text-sm')}
								contentClass='block p-3'
								testID='interactive-preview'
							>
								<Text>{unref(interactiveUi).pendingMessage.value}</Text>
							</Scroll>
							<ShadDialogFooter>
								<ShadButton
									variant='outline'
									testID='interactive-cancel'
									onClick={() => {
										unref(interactiveUi).pendingMessage.value = '';
									}}
								>
									<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
								</ShadButton>
								<ShadButton disabled={chatStore.isStreaming} testID='interactive-confirm' onClick={unref(interactiveUi).confirmAction}>
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.composer.send')}</Text>
								</ShadButton>
							</ShadDialogFooter>
						</ShadDialogContent>
					</ShadDialog>
				</If>
				<If when={unref(previewData)}>
					<CodePreview code={unref(previewData).code} language={unref(previewData).language} isOpen={!!unref(previewData)} onClose={unref(closePreview)} />
				</If>
				<ImagePreview
					isOpen={showImagePreview.value}
					imageUrl={imagePreviewUrl.value}
					filename={imagePreviewFilename.value}
					altText={imagePreviewFilename.value || store.getTranslation('chat.tool_execution.generated_image')}
					onClose={closeImagePreview}
				/>
			</View>
		</View>
	);
}
