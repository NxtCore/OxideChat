<template>
	<ShadDialog :open="open" @update:open="$emit('update:open', $event)">
		<ShadDialogContent class="sm:max-w-[560px]">
			<div data-testid="archived-chats-dialog" class="space-y-4">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ store.getTranslation('chat.archived.title') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ store.getTranslation('chat.archived.description') }}</ShadDialogDescription>
				</ShadDialogHeader>

				<div class="space-y-3">
					<div v-if="chatStore.archivedChatsLoading" class="space-y-2 py-2">
						<div v-for="i in 3" :key="i" class="h-12 animate-pulse rounded-md bg-muted" />
					</div>
					<div v-else-if="chatStore.archivedChatItems.length === 0 && !chatStore.archivedHasMore && !chatStore.archivedLoadFailed" class="py-8 text-center text-sm text-muted-foreground" data-testid="archived-chats-empty">
						{{ store.getTranslation('chat.archived.empty') }}
					</div>
					<div v-else class="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
						<div
							v-for="chat in chatStore.archivedChatItems"
							:key="chat.id"
							data-testid="archived-chat-row"
							class="flex items-center gap-2 rounded-md border border-border p-2.5"
						>
							<button
								type="button"
								class="min-w-0 flex-1 text-left hover:underline"
								:title="store.getTranslation('chat.archived.open')"
								@click="openChat(chat)"
							>
								<div class="truncate text-sm font-medium text-foreground">
									{{ chat.title || store.getTranslation('chat.list.new_chat') }}
								</div>
								<div class="text-xs text-muted-foreground">
									{{ formatDateTime(chat.updated_at) }}
								</div>
							</button>
							<ShadButton
								size="icon"
								variant="ghost"
								class="h-8 w-8 shrink-0"
								:title="store.getTranslation('chat.archived.open')"
								data-testid="archived-chat-open"
								@click="openChat(chat)"
							>
								<ExternalLink class="h-4 w-4" />
							</ShadButton>
							<ShadButton
								size="icon"
								variant="ghost"
								class="h-8 w-8 shrink-0"
								:disabled="busyId === chat.id"
								:title="store.getTranslation('chat.archived.unarchive')"
								data-testid="archived-chat-unarchive"
								@click="unarchiveChat(chat)"
							>
								<ArchiveRestore class="h-4 w-4" />
							</ShadButton>
							<ShadButton
								size="icon"
								variant="ghost"
								class="h-8 w-8 shrink-0 text-destructive hover:bg-destructive/10"
								:disabled="busyId === chat.id"
								:title="store.getTranslation('chat.archived.delete')"
								data-testid="archived-chat-delete"
								@click="requestDelete(chat)"
							>
								<Trash2 class="h-4 w-4" />
							</ShadButton>
						</div>
					</div>
					<div v-if="chatStore.archivedLoadFailed" class="text-sm text-destructive" data-testid="archived-chats-load-failed">
						{{ store.getTranslation('chat.archived.load_failed') }}
					</div>
					<div v-if="chatStore.archivedHasMore" class="py-2 text-center">
						<ShadButton
							variant="ghost"
							size="sm"
							data-testid="archived-chats-load-more"
							class="w-full text-xs text-muted-foreground hover:text-foreground"
							:disabled="chatStore.archivedChatsLoadingMore"
							@click="chatStore.loadMoreArchivedChats()"
						>
							<Loader2 v-if="chatStore.archivedChatsLoadingMore" class="mr-2 h-3.5 w-3.5 animate-spin" />
							<span>{{ chatStore.archivedChatsLoadingMore ? store.getTranslation('chat.list.loading_more') : store.getTranslation('chat.list.load_more') }}</span>
						</ShadButton>
					</div>
				</div>
			</div>
		</ShadDialogContent>
	</ShadDialog>

	<ShadDialog v-model:open="showDeleteConfirm">
		<ShadDialogContent class="sm:max-w-md">
			<div data-testid="archived-chat-delete-confirm" class="space-y-4">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ store.getTranslation('chat.archived.delete') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ store.getTranslation('chat.archived.delete_confirm') }}</ShadDialogDescription>
				</ShadDialogHeader>
				<ShadDialogFooter>
					<ShadButton variant="outline" @click="showDeleteConfirm = false">
						{{ store.getTranslation('common.cancel') }}
					</ShadButton>
					<ShadButton variant="destructive" :disabled="deleting" data-testid="archived-chat-delete-confirm-submit" @click="confirmDelete">
						{{ store.getTranslation('chat.context_menu.delete') }}
					</ShadButton>
				</ShadDialogFooter>
			</div>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {ArchiveRestore, ExternalLink, Loader2, Trash2} from 'lucide-vue-next';
import {ref, watch} from 'vue';
import {useRouter} from 'vue-router';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import {formatDateTime} from '~/utils/format';
import type {Chat} from '~/types/chat';

const props = defineProps<{open: boolean}>();
const emit = defineEmits<{(e: 'update:open', value: boolean): void}>();

const store = useMainStore();
const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();
const router = useRouter();

const busyId = ref<string | null>(null);
const showDeleteConfirm = ref(false);
const deleteTarget = ref<Chat | null>(null);
const deleting = ref(false);

function openChat(chat: Chat) {
	emit('update:open', false);
	router.push(`/chats/${chat.id}`);
}

async function unarchiveChat(chat: Chat) {
	busyId.value = chat.id;
	try {
		const ok = await chatStore.updateChat(chat.id, {is_archived: false});
		if (ok) {
			store.toast(store.getTranslation('chat.archived.unarchived_toast'), {type: 'success'});
			await workspaceStore.fetchWorkspaces();
		} else {
			store.toast(store.getTranslation('chat.archived.unarchive_failed'), {type: 'error'});
		}
	} finally {
		busyId.value = null;
	}
}

function requestDelete(chat: Chat) {
	deleteTarget.value = chat;
	showDeleteConfirm.value = true;
}

async function confirmDelete() {
	if (!deleteTarget.value) return;
	deleting.value = true;
	try {
		const ok = await chatStore.deleteChat(deleteTarget.value.id);
		if (ok) {
			showDeleteConfirm.value = false;
			deleteTarget.value = null;
		} else {
			store.toast(store.getTranslation('chat.archived.delete_failed'), {type: 'error'});
		}
	} finally {
		deleting.value = false;
	}
}

watch(
	() => props.open,
	isOpen => {
		if (isOpen) {
			chatStore.fetchArchivedChats();
		}
	}
);
</script>
