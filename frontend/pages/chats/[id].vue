<template>
	<div class="flex h-full flex-col">
		<nav v-if="chatStore.parentChat" class="mx-auto w-full max-w-4xl px-4 pt-3" data-testid="subagent-breadcrumb" :aria-label="store.getTranslation('subagents.breadcrumb')">
			<ShadBreadcrumb>
				<ShadBreadcrumbList>
					<span>{{ store.getTranslation('subagents.started_from') }}</span>
					<ShadBreadcrumbLink :to="`/chats/${chatStore.parentChat.id}`" class="flex items-center gap-1 underline underline-offset-2" data-testid="subagent-back">
						<ArrowLeft class="h-3.5 w-3.5" />
						{{ chatStore.parentChat.title || store.getTranslation('chat.list.new_chat') }}
					</ShadBreadcrumbLink>
					<ChevronRight class="h-3.5 w-3.5" />
					<ShadBreadcrumbLink class="truncate">{{ chatStore.activeChat?.title || chatStore.activeChat?.subagent?.agent }}</ShadBreadcrumbLink>
				</ShadBreadcrumbList>
			</ShadBreadcrumb>
		</nav>
		<MessageList :messages="chatStore.messages" :loading="chatStore.messagesLoading" />
		<ChatComposer @send="handleSendMessage" />
	</div>
</template>

<script setup lang="ts">
import {ArrowLeft, ChevronRight} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import MessageList from '~/components/chat/MessageList.vue';
import ChatComposer from '~/components/chat/ChatComposer.vue';
import {useRoute} from '#app';

const store = useMainStore();
const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();
const {sendAndStream} = useChatStream();
const router = useRouter();
const route = useRoute();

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
