<template>
	<ShadDialog v-model:open="open">
		<ShadDialogContent class="sm:max-w-md">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('chat.context_menu.delete') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('chat.context_menu.delete_confirm') }}</ShadDialogDescription>
			</ShadDialogHeader>
			<ShadDialogFooter>
				<ShadButton variant="outline" @click="open = false">
					{{ store.getTranslation('common.cancel') }}
				</ShadButton>
				<ShadButton variant="destructive" data-testid="chat-delete-confirm" @click="executeDelete">
					{{ store.getTranslation('chat.context_menu.delete') }}
				</ShadButton>
			</ShadDialogFooter>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import type {Chat} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';
import {useMainStore} from '~/stores';

const props = defineProps<{
	chat: Chat;
}>();

const open = defineModel<boolean>('open', {default: false});

const chatStore = useChatStore();
const store = useMainStore();

async function executeDelete() {
	if (!(await chatStore.deleteChat(props.chat.id))) {
		store.toast(store.getTranslation('chat.errors.delete_failed'), {type: 'error'});
	}
	open.value = false;
}
</script>
