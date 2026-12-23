<template>
	<div class="flex h-full">
		<div class="relative flex min-w-0 flex-1 flex-col">
			<ChatDesignSwitcher v-if="picking" />
			<h1 class="sr-only">{{ chatTitle }}</h1>
			<ShadBreadcrumb v-if="chatStore.parentChat" class="mx-auto w-full max-w-4xl px-4 pt-3" data-testid="subagent-breadcrumb" :aria-label="store.getTranslation('subagents.breadcrumb')">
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
			<MessageList :messages="chatStore.messages" :loading="chatStore.messagesLoading" />
			<ChatComposer @send="handleSendMessage" />
		</div>
		<aside
			id="chat-inspector"
			class="flex w-full shrink-0 flex-col bg-background max-lg:fixed max-lg:inset-0 max-lg:z-40 empty:hidden lg:w-[400px] lg:border-l lg:border-border/40"
			:aria-label="activityText('activity')"
		/>
	</div>
</template>

<script setup lang="ts">
import {ArrowLeft, ChevronRight} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import MessageList from '~/components/chat/MessageList.vue';
import ChatComposer from '~/components/chat/ChatComposer.vue';
import ChatDesignSwitcher from '~/components/chat/activity/ChatDesignSwitcher.vue';
import {useRoute} from '#app';

const store = useMainStore();
const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();
const {sendAndStream} = useChatStream();
const router = useRouter();
const route = useRoute();

const {picking, loadDesign} = useChatDesign();
const activityText = useActivityText();

onMounted(() => loadDesign(route.query.design));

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
