<template>
	<div ref="containerRef" role="log" aria-live="polite" aria-relevant="additions" :aria-label="store.getTranslation('chat.message_list.messages')" class="flex-1 overflow-y-auto p-4">
		<div v-if="loading" role="status" aria-busy="true" class="mx-auto max-w-3xl space-y-4">
			<span class="sr-only">{{ store.getTranslation('chat.message_list.loading') }}</span>
			<div v-for="i in 3" :key="i" class="flex gap-3" aria-hidden="true">
				<div class="h-8 w-8 animate-pulse rounded-full bg-muted" />
				<div class="flex-1 space-y-2">
					<div class="h-4 w-1/3 animate-pulse rounded bg-muted" />
					<div class="h-16 animate-pulse rounded-xl bg-muted" />
				</div>
			</div>
		</div>
		<div v-else class="mx-auto max-w-3xl space-y-8 pb-6 pt-2">
			<TransitionGroup name="message">
				<MessageItem v-for="message in messages" :key="message.client_id ?? message.id" :message="message" />
			</TransitionGroup>
			<ArenaRound v-if="chatStore.arenaRound" :round="chatStore.arenaRound" />
		</div>

		<Transition name="fade">
			<ShadButton
				v-if="showScrollButton"
				type="button"
				:aria-label="store.getTranslation('chat.message_list.bottom')"
				class="absolute bottom-36 left-1/2 -translate-x-1/2 rounded-full bg-primary/25 text-primary backdrop-blur-sm hover:bg-background transition-colors"
				@click="handleScrollButtonClick"
			>
				<ArrowDown class="h-4 w-4" aria-hidden="true" />
			</ShadButton>
		</Transition>
	</div>
</template>

<script setup lang="ts">
import {ArrowDown} from 'lucide-vue-next';
import MessageItem from './MessageItem.vue';
import ArenaRound from './ArenaRound.vue';
import type {ChatMessage} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';
import {useMainStore} from '~/stores';

const props = defineProps<{
	messages: ChatMessage[];
	loading: boolean;
}>();

const store = useMainStore();
const chatStore = useChatStore();
const {announcePolite} = useLiveAnnouncer();
const containerRef = ref<HTMLElement>();
const showScrollButton = ref(false);
const isAutoScrolling = ref(true);

watch(
	[() => chatStore.isStreaming, () => chatStore.activeChat?.id],
	([streaming, chatId], [wasStreaming, previousChatId]) => {
		if (chatId !== previousChatId) return;
		if (streaming && !wasStreaming) {
			announcePolite(store.getTranslation('chat.message_list.generating'));
		} else if (!streaming && wasStreaming && !props.messages.at(-1)?.stream_error) {
			announcePolite(store.getTranslation('chat.message_list.complete'));
		}
	}
);

let scrollRafId: number | null = null;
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
					(candidate.message.content?.length ?? 0) +
					(candidate.message.reasoning_content?.length ?? 0) +
					(candidate.message.content_parts?.length ?? 0);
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
defineExpose({
	scrollToBottom,
});
</script>

<style scoped>
.message-enter-active,
.message-leave-active {
	transition: all 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}

.message-enter-from {
	opacity: 0;
	transform: translateY(20px);
}

.message-leave-to {
	opacity: 0;
	transform: translateX(-20px);
}

.fade-enter-active,
.fade-leave-active {
	transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
	opacity: 0;
}
</style>
