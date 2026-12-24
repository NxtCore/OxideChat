<template>
	<div class="flex flex-col h-full">
		<ShadButton
			class="mx-2 mt-2 mb-1 flex items-center gap-2 rounded-lg bg-primary px-4 py-3 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90"
			@click="createNewChat"
		>
			<Plus class="h-4 w-4" />
			<span>{{ store.getTranslation('chat.list.new_chat') }}</span>
		</ShadButton>
		<ShadButton as-child variant="ghost" class="mx-2 mb-4 justify-start rounded-lg px-3" :class="onImages ? 'bg-muted text-foreground' : 'text-muted-foreground'">
			<NuxtLink to="/images" data-testid="sidebar-images"><Image class="h-4 w-4" />{{ store.getTranslation('images.title') }}</NuxtLink>
		</ShadButton>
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
			</template>
		</div>

		<ChatContextMenu v-if="contextMenuChat" :chat="contextMenuChat" :position="contextMenuPosition" @close="contextMenuChat = null" />
	</div>
</template>

<script setup lang="ts">
import {Image, Plus} from 'lucide-vue-next';
import ChatListItem from './ChatListItem.vue';
import ChatContextMenu from './ChatContextMenu.vue';
import SubagentListItem from './SubagentListItem.vue';
import type {Chat} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';
import {useMainStore} from '~/stores';
import {computed, ref} from 'vue';
import {useRouter} from 'vue-router';

const router = useRouter();

const chatStore = useChatStore();
const store = useMainStore();

const onImages = computed(() => useRoute().path.startsWith('/images'));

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
</script>
