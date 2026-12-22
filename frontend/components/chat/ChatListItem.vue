<template>
	<div
		:data-active="active"
		:data-streaming="isStreaming || undefined"
		:data-unread="hasUnread || undefined"
		class="group/chat-item relative flex w-full items-center gap-1 rounded-lg pr-1 transition-colors"
		:class="active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'"
		@contextmenu.prevent="menuOpen = true"
	>
		<ShadButton
			variant="ghost"
			class="flex min-w-0 flex-1 items-center justify-start gap-3 rounded-lg px-3 py-2 text-sm hover:bg-transparent"
			@click="emit('select', chat)"
		>
			<Loader2 v-if="isStreaming" class="h-4 w-4 shrink-0 animate-spin text-primary" data-testid="chat-streaming-indicator" aria-hidden="true" />
			<Pin v-else-if="chat.is_pinned" class="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
			<MessageSquare v-else class="h-4 w-4 shrink-0" aria-hidden="true" />

			<span class="flex-1 truncate text-left">
				{{ chatTitle }}
			</span>

			<span
				v-if="hasUnread"
				class="h-2 w-2 shrink-0 rounded-full"
				:class="hasFailed ? 'bg-destructive' : 'bg-primary'"
				role="img"
				:data-failed="hasFailed || undefined"
				data-testid="chat-unread-indicator"
				:aria-label="store.getTranslation(hasFailed ? 'chat.list.failed_reply' : 'chat.list.unread_reply')"
			/>
		</ShadButton>

		<ShadTooltip v-if="chat.branched_from_chat_id">
			<ShadTooltipTrigger as-child>
				<NuxtLink
					:to="`/chats/${chat.branched_from_chat_id}`"
					:aria-label="store.getTranslation('chat.go_to_source_chat')"
					class="inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					<GitBranch class="h-3.5 w-3.5" aria-hidden="true" />
				</NuxtLink>
			</ShadTooltipTrigger>
			<ShadTooltipContent side="right">
				<p class="text-xs">{{ store.getTranslation('chat.go_to_source_chat') }}</p>
			</ShadTooltipContent>
		</ShadTooltip>

		<ChatContextMenu v-model:open="menuOpen" :chat="chat">
			<template #trigger>
				<ShadButton
					variant="ghost"
					size="icon-xs"
					class="shrink-0 opacity-0 transition-opacity group-hover/chat-item:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
					:aria-label="`Chat options for ${chatTitle}`"
				>
					<MoreHorizontal class="h-3.5 w-3.5" aria-hidden="true" />
				</ShadButton>
			</template>
		</ChatContextMenu>
	</div>
</template>

<script setup lang="ts">
import {MessageSquare, Pin, GitBranch, MoreHorizontal, Loader2} from 'lucide-vue-next';
import ChatContextMenu from './ChatContextMenu.vue';
import type {Chat} from '~/types/chat';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';

const store = useMainStore();
const chatStore = useChatStore();

const props = defineProps<{
	chat: Chat;
	active: boolean;
}>();

const emit = defineEmits<{
	select: [chat: Chat];
}>();

const menuOpen = ref(false);
const chatTitle = computed(() => props.chat.title || store.getTranslation('chat.list.new_chat'));
const isStreaming = computed(() => chatStore.isChatStreaming(props.chat.id));
const hasFailed = computed(() => Boolean(chatStore.failedStreams[props.chat.id]));
const hasUnread = computed(() => !props.active && !isStreaming.value && chatStore.hasUnreadCompletion(props.chat.id));
</script>
