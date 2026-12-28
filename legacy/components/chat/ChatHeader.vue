<template>
	<Teleport v-if="store.auth.isAuthenticated" to="#mobile-header-actions" :disabled="!isMobile">
		<div v-if="newChat || !arena" class="flex shrink-0 items-center justify-end gap-1 md:px-3 md:py-2" data-testid="chat-header">
			<ShadButton
				v-if="newChat"
				variant="ghost"
				size="sm"
				data-testid="temporary-chat-toggle"
				class="rounded-full text-muted-foreground aria-pressed:bg-primary/10 aria-pressed:text-primary"
				:aria-pressed="chatStore.draftTemporary"
				:aria-label="store.getTranslation('chat.temporary.toggle')"
				:title="store.getTranslation('chat.temporary.toggle')"
				@click="chatStore.draftTemporary = !chatStore.draftTemporary"
			>
				<EyeOff aria-hidden="true" />
				<span class="hidden text-xs sm:inline">{{ store.getTranslation('chat.temporary.toggle') }}</span>
			</ShadButton>
			<ChatSettingsMenu v-if="!arena" :key="chatStore.activeChat?.id" />
		</div>
	</Teleport>
</template>

<script setup lang="ts">
import {EyeOff} from 'lucide-vue-next';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useModelStore} from '~/stores/modelStore';
import {useMediaQuery} from '@vueuse/core';
import ChatSettingsMenu from './ChatSettingsMenu.vue';

defineProps<{newChat?: boolean}>();

const store = useMainStore();
const chatStore = useChatStore();
const modelStore = useModelStore();
const isMobile = useMediaQuery('(width < 48rem)');
const arena = computed(() => isArena(modelStore.selectedModel?.preset));
</script>
