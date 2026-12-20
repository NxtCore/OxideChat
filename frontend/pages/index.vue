<template>
	<ChatView />
</template>

<script setup lang="ts">
import {useChatStore} from '~/stores/chatStore';

definePageMeta({
	titleKey: 'chat.list.new_chat',
	titleFallback: 'New Chat',
});

const chatStore = useChatStore();

if (chatStore.activeChat) chatStore.setActiveChat(null);
</script>
