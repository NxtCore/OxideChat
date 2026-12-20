<template>
	<div class="flex h-full flex-col">
		<ChatEmptyState v-model:temporary="isTemporary" @send="handleSendMessage" />
	</div>
</template>

<script setup lang="ts">
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import ChatEmptyState from './ChatEmptyState.vue';

const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();
const {sendAndStream} = useChatStream();
const router = useRouter();
const nuxtApp = useNuxtApp();
const isTemporary = ref(false);

async function handleSendMessage(content: string, parts?: any[]) {
	let chatId = '';
	let stream: Promise<boolean> | undefined;

	const start = async () => {
		const shown = new Promise(resolve => nuxtApp.hooks.hookOnce('page:finish', resolve));
		const chat = await chatStore.createChat({
			workspace_id: workspaceStore.activeWorkspaceId || undefined,
			is_temporary: isTemporary.value,
		});
		if (!chat) return;
		chatId = chat.id;
		stream = sendAndStream(chatId, content, parts);
		await shown;
	};
	const animated = 'startViewTransition' in document && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
	await (animated ? (document as any).startViewTransition(start).updateCallbackDone : start());
	if (!stream) return;

	const refused = await stream;
	if (refused && (await chatStore.discardIfEmpty(chatId))) {
		await router.push('/');
		chatStore.stageDraft(content, parts);
	}
}
</script>
