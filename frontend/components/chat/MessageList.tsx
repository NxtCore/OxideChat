import {useMainStore} from '../../stores';
import {requestAnimationFrame, cancelAnimationFrame, native} from '../../lib/browser';
import {View, Text, Scroll} from 'nsh';
import {expose, each} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {messageListRole} from '../../lib/page-parts';
import {cx} from '../../lib/utils';
import {ShadButton} from '../../ui';
import {ArrowDown} from '../../lib/icons';
import MessageItem from './MessageItem';
import ArenaRound from './ArenaRound';
import type {ChatMessage} from '../../../legacy/types/chat';
import {useChatStore} from '../../stores/chatStore';
import {useLiveAnnouncer} from '../../composables/useLiveAnnouncer';
import {ref, watch, nextTick, onMounted, onUnmounted} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatMessageList(
	props: {
		messages: ChatMessage[];
		loading: boolean;
	} & ComponentProps
) {
	const chatStore = useChatStore();
	const store = useMainStore();
	const {announcePolite} = useLiveAnnouncer();
	const containerRef = ref<ReturnType<typeof dom>>();
	const showScrollButton = ref(false);
	const isAutoScrolling = ref(true);

	watch([() => chatStore.isStreaming, () => chatStore.activeChat?.id], ([streaming, chatId], [wasStreaming, previousChatId]) => {
		if (chatId !== previousChatId) return;
		if (streaming && !wasStreaming) {
			announcePolite(store.getTranslation('chat.message_list.generating'));
		} else if (!streaming && wasStreaming && !props.messages.at(-1)?.stream_error) {
			announcePolite(store.getTranslation('chat.message_list.complete'));
		}
	});

	let scrollRafId: number | null = null;
	// Messages get their height over several frames; the list opens at its end.
	let settling = true;
	setTimeout(() => (settling = false), 1500);
	let pendingSmooth = false;

	function scrollToBottom(smooth = true) {
		const container = containerRef.value;
		if (!container) return;

		pendingSmooth = pendingSmooth || smooth;
		if (scrollRafId !== null) return;

		scrollRafId = requestAnimationFrame(() => {
			const useSmooth = pendingSmooth;
			scrollRafId = null;
			pendingSmooth = false;
			const el = containerRef.value;
			if (!el) return;
			el.scrollTo({
				top: el.scrollHeight,
				behavior: useSmooth ? 'smooth' : 'instant',
			});
		});
	}

	function checkScrollPosition() {
		const container = containerRef.value;
		if (!container) return;
		const threshold = 100;
		const isNearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < threshold;
		showScrollButton.value = !isNearBottom;
		isAutoScrolling.value = isNearBottom;
	}

	function handleScrollButtonClick() {
		scrollToBottom(true);
		isAutoScrolling.value = true;
	}

	// O(1) shallow watch on streaming tail lengths instead of concatenating full history.
	watch(
		() => {
			const last = props.messages[props.messages.length - 1];
			const parts = last?.content_parts;
			const lastPart = Array.isArray(parts) && parts.length > 0 ? parts[parts.length - 1] : null;
			const lastPartLen = lastPart && 'text' in lastPart && typeof lastPart.text === 'string' ? lastPart.text.length : 0;
			let arenaLen = 0;
			const candidates = chatStore.arenaRound?.candidates;
			if (candidates) {
				for (const candidate of candidates) {
					arenaLen +=
						(candidate.message.content?.length ?? 0) + (candidate.message.reasoning_content?.length ?? 0) + (candidate.message.content_parts?.length ?? 0);
				}
			}
			return `${props.messages.length}:${last?.id ?? ''}:${last?.content?.length ?? 0}:${last?.reasoning_content?.length ?? 0}:${parts?.length ?? 0}:${lastPartLen}:${arenaLen}`;
		},
		() => {
			if (isAutoScrolling.value && chatStore.isStreaming) {
				nextTick(() => scrollToBottom(false));
			}
		}
	);

	onMounted(() => {
		const container = containerRef.value;
		if (container) {
			container.addEventListener('scroll', checkScrollPosition, {passive: true});
			scrollToBottom(false);
		}
	});

	onUnmounted(() => {
		if (scrollRafId !== null) {
			cancelAnimationFrame(scrollRafId);
			scrollRafId = null;
			pendingSmooth = false;
		}
		const container = containerRef.value;
		if (container) {
			container.removeEventListener('scroll', checkScrollPosition);
		}
	});

	// Expose scrollToBottom for external use
	expose(props, {
		scrollToBottom,
	});

	return (
		<>
			<Scroll
				keyboardShouldPersistTaps='handled'
				class={cx('shrink min-w-auto flex-1', props.class)}
				contentClass='block p-4'
				ref={(el: any) => {
					containerRef.value = dom(el);
				}}
				onScroll={native ? event => containerRef.value?.scrolled(event) : undefined}
				role={messageListRole}
				accessibilityLiveRegion='polite'
				accessibilityLabel={store.getTranslation('chat.message_list.messages')}
			>
				<If
					when={props.loading}
					else={
						<View
							class='block mx-auto max-w-3xl space-y-8 pb-6 pt-2'
							onLayout={() => {
								if (settling && isAutoScrolling.value) scrollToBottom(false);
							}}
						>
							<Each of={each(props.messages)} key={message => message.client_id ?? message.id}>
								{message => <MessageItem message={message()} />}
							</Each>
							<If when={chatStore.arenaRound}>
								{round => <ArenaRound round={round()} />}
							</If>
						</View>
					}
				>
					<View class='block mx-auto max-w-3xl space-y-4' role='status' accessibilityState={{busy: true}}>
						<Text class={cx('sr-only')}>{store.getTranslation('chat.message_list.loading')}</Text>
						<Each of={each(3)} key={i => i}>
							{i => (
								<View class='flex gap-3' accessibilityElementsHidden>
									<View class='shrink block h-8 w-8 animate-pulse rounded-full bg-muted' />
									<View class='min-w-auto block flex-1 space-y-2'>
										<View class='block h-4 w-1/3 animate-pulse rounded bg-muted' />
										<View class='block h-16 animate-pulse rounded-xl bg-muted' />
									</View>
								</View>
							)}
						</Each>
					</View>
				</If>
			</Scroll>
			<If when={showScrollButton.value}>
				<ShadButton
					class='absolute bottom-36 left-1/2 -translate-x-1/2 rounded-full bg-primary/25 text-primary backdrop-blur-sm hover:bg-background transition-colors'
					type='button'
					accessibilityLabel={store.getTranslation('chat.message_list.bottom')}
					onClick={handleScrollButtonClick}
				>
					<ArrowDown class='h-4 w-4' accessibilityElementsHidden />
				</ShadButton>
			</If>
		</>
	);
}
