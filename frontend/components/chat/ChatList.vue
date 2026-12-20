<template>
	<div class="flex flex-col h-full">
		<div class="mx-2 mt-2 mb-3 flex flex-col gap-2">
			<ShadButton
				class="flex items-center gap-2 rounded-lg bg-primary px-4 py-3 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90"
				@click="createNewChat"
			>
				<Plus class="h-4 w-4" />
				<span>{{ store.getTranslation('chat.list.new_chat') }}</span>
			</ShadButton>
			<ShadButton
				variant="outline"
				data-testid="sidebar-search-trigger"
				class="flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
				@click="emit('open-search')"
			>
				<span class="flex items-center gap-2 truncate">
					<Search class="h-3.5 w-3.5 shrink-0" />
					<span class="truncate">{{ store.getTranslation('chat.list.search_chats') }}</span>
				</span>
				<kbd class="hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] sm:inline-block">{{ shortcutLabel }}</kbd>
			</ShadButton>
		</div>
		<div class="flex-1 space-y-1 overflow-y-auto px-2">
			<template v-if="chatStore.chatsLoading">
				<div v-for="i in 5" :key="i" class="mx-1 h-8 animate-pulse rounded-md bg-muted" />
			</template>
			<template v-else>
				<template v-if="chatStore.pinnedChats.length > 0">
					<div class="mb-2 px-2 text-xs font-medium text-muted-foreground">{{ store.getTranslation('chat.list.pinned') }}</div>
					<template v-for="chat in chatStore.pinnedChats" :key="chat.id">
						<ChatListItem :chat="chat" :active="chat.id === chatStore.activeChat?.id" @click="selectChat(chat)" @contextmenu="showContextMenu($event, chat)" />
						<template v-if="chat.id === lineageId">
							<SubagentListItem v-for="agent in chatStore.subagents" :key="agent.id" :agent="agent" :active="agent.id === chatStore.activeChat?.id" />
						</template>
					</template>
				</template>

				<template v-for="(group, index) in groupedChats" :key="group.label">
					<div class="mb-2 px-2 text-xs font-medium text-muted-foreground" :class="{'mt-4': index > 0 || chatStore.pinnedChats.length > 0}">
						{{ store.getTranslation('chat.list.' + group.label.replace(/\s+/g, '_').toLowerCase()) }}
					</div>
					<template v-for="chat in group.chats" :key="chat.id">
						<ChatListItem :chat="chat" :active="chat.id === chatStore.activeChat?.id" @click="selectChat(chat)" @contextmenu="showContextMenu($event, chat)" />
						<template v-if="chat.id === lineageId">
							<SubagentListItem v-for="agent in chatStore.subagents" :key="agent.id" :agent="agent" :active="agent.id === chatStore.activeChat?.id" />
						</template>
					</template>
				</template>

				<div v-if="chatStore.hasMoreChats" class="py-2 text-center">
					<ShadButton
						variant="ghost"
						size="sm"
						data-testid="chat-list-load-more"
						class="w-full text-xs text-muted-foreground hover:text-foreground"
						:disabled="chatStore.chatsLoadingMore"
						@click="loadMore"
					>
						<Loader2 v-if="chatStore.chatsLoadingMore" class="mr-2 h-3.5 w-3.5 animate-spin" />
						<span>{{ chatStore.chatsLoadingMore ? store.getTranslation('chat.list.loading_more') : store.getTranslation('chat.list.load_more') }}</span>
					</ShadButton>
				</div>
			</template>
		</div>

		<ChatContextMenu v-if="contextMenuChat" :chat="contextMenuChat" :position="contextMenuPosition" @close="contextMenuChat = null" />
	</div>
</template>

<script setup lang="ts">
import {Loader2, Plus, Search} from 'lucide-vue-next';
import ChatListItem from './ChatListItem.vue';
import ChatContextMenu from './ChatContextMenu.vue';
import SubagentListItem from './SubagentListItem.vue';
import type {Chat} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import {useMainStore} from '~/stores';
import {computed, ref} from 'vue';
import {useRouter} from 'vue-router';

const emit = defineEmits<{
	'open-search': [];
}>();

const router = useRouter();

const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();
const store = useMainStore();

const shortcutLabel = computed(() => (typeof navigator !== 'undefined' && /Mac|iPhone|iPad/i.test(navigator.platform) ? '⌘K' : 'Ctrl+K'));

const contextMenuChat = ref<Chat | null>(null);

/** The main chat whose subagents are listed under it: the open chat, or the main chat of an open subagent. */
const lineageId = computed(() => chatStore.parentChat?.id ?? chatStore.activeChat?.id ?? null);
const contextMenuPosition = ref({x: 0, y: 0});

interface ChatGroup {
	label: string;
	chats: Chat[];
}

const groupedChats = computed((): ChatGroup[] => {
	const now = new Date();
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	const yesterday = new Date(today.getTime() - 86400000);
	const weekAgo = new Date(today.getTime() - 7 * 86400000);
	const monthAgo = new Date(today.getTime() - 30 * 86400000);

	const groups: Record<string, Chat[]> = {
		Today: [],
		Yesterday: [],
		'Past 7 days': [],
		'Past 30 days': [],
		Older: [],
	};

	for (const chat of chatStore.recentChats) {
		const date = new Date(chat.updated_at);
		if (date >= today) {
			groups['Today']!.push(chat);
		} else if (date >= yesterday) {
			groups['Yesterday']!.push(chat);
		} else if (date >= weekAgo) {
			groups['Past 7 days']!.push(chat);
		} else if (date >= monthAgo) {
			groups['Past 30 days']!.push(chat);
		} else {
			groups['Older']!.push(chat);
		}
	}

	return Object.entries(groups)
		.filter(([_, chats]) => chats.length > 0)
		.map(([label, chats]) => ({label, chats}));
});

function selectChat(chat: Chat) {
	router.push(`/chats/${chat.id}`);
}

async function createNewChat() {
	router.push('/');
	chatStore.setActiveChat(null);
}

function showContextMenu(event: MouseEvent, chat: Chat) {
	event.preventDefault();
	contextMenuChat.value = chat;
	contextMenuPosition.value = {x: event.clientX, y: event.clientY};
}

function loadMore() {
	chatStore.loadMoreChats(workspaceStore.activeWorkspaceId || undefined);
}
</script>
