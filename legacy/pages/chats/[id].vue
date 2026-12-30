<template>
	<div class="flex h-full">
		<div v-if="chatStore.chatLoadFailed" class="m-auto flex w-full max-w-3xl shrink-0 flex-wrap items-center justify-center gap-3 px-4 py-8" data-testid="chat-load-error" role="alert">
			<span class="text-sm text-destructive">{{ store.getTranslation('chat.errors.network_failed') }}</span>
			<ShadButton size="sm" variant="outline" data-testid="chat-load-retry" @click="retryLoad">{{ store.getTranslation('chat.stream_error.retry') }}</ShadButton>
		</div>
		<div v-if="chatReady" class="relative flex min-w-0 flex-1 flex-col">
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
			v-if="chatReady"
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
import ChatDeleteDialog from '~/components/chat/ChatDeleteDialog.vue';
import MessageList from '~/components/chat/MessageList.vue';
import ChatComposer from '~/components/chat/ChatComposer.vue';
import ChatHeader from '~/components/chat/ChatHeader.vue';
import {useRoute} from '#app';
import {useNow} from '@vueuse/core';

const store = useMainStore();
const chatStore = useChatStore();
const {sendAndStream} = useChatStream();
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

const loaded = ref(false);
const chatReady = computed(() => loaded.value && !chatStore.chatLoadFailed && !chatStore.messagesLoading && chatStore.activeChat?.id === String(route.params.id));
let loadSequence = 0;

async function loadChat(id: string) {
	const sequence = ++loadSequence;
	loaded.value = false;
	await chatStore.fetchChat(id);
	if (sequence === loadSequence && String(route.params.id) === id) loaded.value = true;
}

function retryLoad() {
	return loadChat(String(route.params.id));
}

watch(
	() => route.params.id,
	id => {
		if (id) void loadChat(String(id));
	}
);
if (chatStore.activeChat?.id === String(route.params.id) && !chatStore.chatLoadFailed && !chatStore.messagesLoading) {
	loaded.value = true;
} else if (chatStore.failedChatId !== String(route.params.id)) {
	await loadChat(String(route.params.id));
}

async function handleSendMessage(content: string, parts?: any[]) {
	if (!chatReady.value) return;
	await sendAndStream(String(route.params.id), content, parts);
}
</script>
