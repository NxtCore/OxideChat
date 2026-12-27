<template>
	<div class="flex flex-col h-full">
		<div class="mx-2 mt-1 mb-3 flex flex-col gap-0.5 group-data-[collapsible=icon]:mx-0">
			<ShadSidebarMenuButton
				:tooltip="store.getTranslation('chat.list.new_chat')"
				:class="[actionClass, 'mb-0.5 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary']"
				@click="createNewChat"
			>
				<Plus class="size-4" aria-hidden="true" />
				<span class="truncate group-data-[collapsible=icon]:sr-only">{{ store.getTranslation('chat.list.new_chat') }}</span>
			</ShadSidebarMenuButton>
			<ShadSidebarMenuButton
				:tooltip="store.getTranslation('chat.list.search_chats')"
				data-testid="sidebar-search-trigger"
				:class="[actionClass, 'text-muted-foreground']"
				@click="emit('open-search')"
			>
				<Search class="size-4" aria-hidden="true" />
				<span class="truncate group-data-[collapsible=icon]:sr-only">{{ store.getTranslation('chat.list.search_chats') }}</span>
				<kbd class="ml-auto hidden rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] md:inline-block group-data-[collapsible=icon]:hidden">{{ modKey }}+K</kbd>
			</ShadSidebarMenuButton>
			<ShadSidebarMenuButton
				v-if="store.base?.images.available"
				as-child
				:tooltip="store.getTranslation('images.title')"
				:class="[actionClass, onImages ? 'bg-muted text-foreground' : 'text-muted-foreground']"
			>
				<NuxtLink to="/images" data-testid="sidebar-images">
					<Image class="size-4" aria-hidden="true" />
					<span class="truncate group-data-[collapsible=icon]:sr-only">{{ store.getTranslation('images.title') }}</span>
				</NuxtLink>
			</ShadSidebarMenuButton>
		</div>
		<div class="flex-1 space-y-1 overflow-y-auto px-2 group-data-[collapsible=icon]:hidden">
			<template v-if="chatStore.chatsLoading">
				<div v-for="i in 5" :key="i" class="mx-1 h-8 animate-pulse rounded-md bg-muted" />
			</template>
			<template v-else>
				<template v-if="chatStore.pinnedChats.length > 0">
					<div class="mb-2 px-2 text-xs font-medium text-muted-foreground">{{ store.getTranslation('chat.list.pinned') }}</div>
					<template v-for="chat in chatStore.pinnedChats" :key="chat.id">
						<ChatListItem :chat="chat" :active="chat.id === chatStore.activeChat?.id" @select="selectChat" />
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
						<ChatListItem :chat="chat" :active="chat.id === chatStore.activeChat?.id" @select="selectChat" />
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
	</div>
</template>

<script setup lang="ts">
import {Image, Loader2, Plus, Search} from 'lucide-vue-next';
import ChatListItem from './ChatListItem.vue';
import SubagentListItem from './SubagentListItem.vue';
import type {Chat} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';
import {useMainStore} from '~/stores';
import {computed} from 'vue';
import {useRouter} from 'vue-router';

const emit = defineEmits<{
	'open-search': [];
}>();

const router = useRouter();

const chatStore = useChatStore();
const store = useMainStore();

const actionClass = 'h-10 rounded-lg px-3 font-medium md:h-7.5 md:text-[13px]';
const modKey = useModKey();
const onImages = computed(() => useRoute().path.startsWith('/images'));

const lineageId = computed(() => chatStore.parentChat?.id ?? chatStore.activeChat?.id ?? null);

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
	chatStore.clearChatUnread(chat.id);
	router.push(`/chats/${chat.id}`);
}

async function createNewChat() {
	router.push('/');
	chatStore.setActiveChat(null);
}

function loadMore() {
	chatStore.loadMoreChats();
}
</script>
