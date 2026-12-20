<template>
	<ShadButton
		variant="ghost"
		:data-active="active"
		:data-streaming="isStreaming || undefined"
		:data-unread="hasUnread || undefined"
		class="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors"
		:class="active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'"
	>
		<Loader2 v-if="isStreaming" class="h-4 w-4 shrink-0 animate-spin text-primary" data-testid="chat-streaming-indicator" />
		<Pin v-else-if="chat.is_pinned" class="h-3 w-3 shrink-0 text-primary" />
		<MessageSquare v-else class="h-4 w-4 shrink-0" />

		<span class="flex-1 truncate text-left">
			{{ chat.title || store.getTranslation('chat.list.new_chat') }}
		</span>

		<span
			v-if="hasUnread"
			class="h-2 w-2 shrink-0 rounded-full bg-primary"
			data-testid="chat-unread-indicator"
			:aria-label="translateOr('chat.list.unread_reply', 'New reply')"
		/>

		<span v-if="chat.message_count > 0" class="shrink-0 text-xs opacity-60">
			{{ chat.message_count }}
		</span>

		<ShadTooltip v-if="chat.branched_from_chat_id">
			<ShadTooltipTrigger as-child>
				<NuxtLink :to="`/chats/${chat.branched_from_chat_id}`" class="text-muted-foreground hover:text-primary" @click.stop>
					<GitBranch class="h-3.5 w-3.5" />
				</NuxtLink>
			</ShadTooltipTrigger>
			<ShadTooltipContent side="right">
				<p class="text-xs">{{ store.getTranslation('chat.go_to_source_chat') }}</p>
			</ShadTooltipContent>
		</ShadTooltip>
	</ShadButton>
</template>

<script setup lang="ts">
import {MessageSquare, Pin, GitBranch, Loader2} from 'lucide-vue-next';
import type {Chat} from '~/types/chat';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {translateOr} from '~/utils/translate';

const store = useMainStore();
const chatStore = useChatStore();

const props = defineProps<{
	chat: Chat;
	active: boolean;
}>();

const isStreaming = computed(() => chatStore.isChatStreaming(props.chat.id));
const hasUnread = computed(() => !props.active && !isStreaming.value && chatStore.hasUnreadCompletion(props.chat.id));
</script>
