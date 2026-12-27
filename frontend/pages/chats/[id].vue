<template>
	<div class="flex h-full">
		<div class="relative flex min-w-0 flex-1 flex-col">
			<h1 class="sr-only">{{ chatTitle }}</h1>
			<ChatHeader />
			<ShadBreadcrumb v-if="chatStore.parentChat" class="mx-auto w-full max-w-[50rem] px-4 pt-3" data-testid="subagent-breadcrumb" :aria-label="store.getTranslation('subagents.breadcrumb')">
				<ShadBreadcrumbList>
					<span>{{ store.getTranslation('subagents.started_from') }}</span>
					<ShadBreadcrumbLink :to="`/chats/${chatStore.parentChat.id}`" class="flex items-center gap-1 underline underline-offset-2" data-testid="subagent-back">
						<ArrowLeft class="h-3.5 w-3.5" aria-hidden="true" />
						{{ chatStore.parentChat.title || store.getTranslation('chat.list.new_chat') }}
					</ShadBreadcrumbLink>
					<ChevronRight class="h-3.5 w-3.5" aria-hidden="true" />
					<ShadBreadcrumbLink class="truncate">{{ chatStore.activeChat?.title || chatStore.activeChat?.subagent?.agent }}</ShadBreadcrumbLink>
				</ShadBreadcrumbList>
			</ShadBreadcrumb>
			<div
				v-if="chatStore.activeChat?.is_temporary"
				class="mx-auto flex w-[calc(100%-2rem)] max-w-3xl shrink-0 flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground max-md:mt-2"
				data-testid="temporary-chat-banner"
			>
				<div class="flex min-w-0 grow basis-64 items-center gap-2">
					<EyeOff class="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
					<span>{{ store.getTranslation('chat.temporary.banner', {time: temporaryTimeLeft}) }}</span>
				</div>
				<div class="ml-auto flex flex-wrap items-center justify-end gap-2">
					<ShadButton size="sm" variant="secondary" class="h-7 text-xs" data-testid="save-temporary-chat" :disabled="savingTemporary" @click="handleSaveTemporary">
						<BookmarkCheck class="mr-1 h-3.5 w-3.5" aria-hidden="true" />
						{{ store.getTranslation('chat.temporary.save') }}
					</ShadButton>
					<ShadButton size="sm" variant="ghost" class="h-7 text-xs text-destructive hover:bg-destructive/10" data-testid="delete-temporary-chat" @click="showDeleteDialog = true">
						<Trash2 class="mr-1 h-3.5 w-3.5" aria-hidden="true" />
						{{ store.getTranslation('chat.context_menu.delete') }}
					</ShadButton>
				</div>
			</div>
			<ChatDeleteDialog v-if="chatStore.activeChat" v-model:open="showDeleteDialog" :chat="chatStore.activeChat" />
			<MessageList :messages="chatStore.messages" :loading="chatStore.messagesLoading" />
			<ChatComposer class="px-4 pb-2" @send="handleSendMessage" />
		</div>
		<aside
			id="chat-inspector"
			data-testid="chat-inspector"
			class="flex w-full shrink-0 flex-col bg-background max-lg:fixed max-lg:inset-0 max-lg:z-40 empty:hidden lg:w-[400px] lg:border-l lg:border-border/40"
			:aria-label="store.getTranslation('chat.activity.title')"
		/>
	</div>
</template>

<script setup lang="ts">
import {ArrowLeft, BookmarkCheck, ChevronRight, EyeOff, Trash2} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import ChatDeleteDialog from '~/components/chat/ChatDeleteDialog.vue';
import MessageList from '~/components/chat/MessageList.vue';
import ChatComposer from '~/components/chat/ChatComposer.vue';
import ChatHeader from '~/components/chat/ChatHeader.vue';
import {useRoute} from '#app';
import {useNow} from '@vueuse/core';

const store = useMainStore();
const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();
const {sendAndStream} = useChatStream();
const router = useRouter();
const route = useRoute();
const savingTemporary = ref(false);
const showDeleteDialog = ref(false);

async function handleSaveTemporary() {
	const chat = chatStore.activeChat;
	if (!chat || savingTemporary.value) return;
	savingTemporary.value = true;
	try {
		const saved = await chatStore.saveTemporaryChat(chat.id);
		store.toast(store.getTranslation(saved ? 'chat.temporary.saved' : 'chat.temporary.save_failed'), {type: saved ? 'success' : 'error'});
	} finally {
		savingTemporary.value = false;
	}
}

const now = useNow({interval: 30_000});
const temporaryTimeLeft = computed(() => (chatStore.activeChat?.expires_at ? formatTimeUntil(chatStore.activeChat.expires_at, now.value.getTime(), store.base?.language) : ''));

const chatTitle = computed(() => chatStore.activeChat?.title || store.getTranslation('chat.list.new_chat') || 'Chat');

useHead({
	title: () => chatTitle.value,
});

async function handleSendMessage(content: string, parts?: any[]) {
	let chatId = chatStore.activeChat?.id;
	const isNew = !chatId;
	if (!chatId) {
		const chat = await chatStore.createChat({
			workspace_id: workspaceStore.activeWorkspaceId || undefined,
		});
		if (!chat) return;
		chatId = chat.id;
	}
	const refused = await sendAndStream(chatId, content, parts);
	if (isNew && refused && (await chatStore.discardIfEmpty(chatId))) {
		await router.push('/');
		chatStore.stageDraft(content, parts);
	}
}

if (!chatStore.activeChat || chatStore.activeChat.id !== route.params.id) {
	await chatStore.fetchChat(route.params.id as string);
}
</script>
