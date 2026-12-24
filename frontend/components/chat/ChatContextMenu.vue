<template>
	<ShadDropdownMenu v-model:open="open">
		<ShadDropdownMenuTrigger as-child>
			<slot name="trigger" />
		</ShadDropdownMenuTrigger>
		<ShadDropdownMenuContent align="end" class="min-w-48">
			<ShadDropdownMenuItem @select="togglePin">
				<Pin class="h-4 w-4" :class="chat.is_pinned ? 'text-primary' : ''" aria-hidden="true" />
				<span>{{ chat.is_pinned ? store.getTranslation('chat.context_menu.unpin') : store.getTranslation('chat.context_menu.pin') }}</span>
			</ShadDropdownMenuItem>

			<ShadDropdownMenuItem @select="openRenameDialog">
				<Pencil class="h-4 w-4" aria-hidden="true" />
				<span>{{ store.getTranslation('chat.context_menu.rename') }}</span>
			</ShadDropdownMenuItem>

			<ShadDropdownMenuSub>
				<ShadDropdownMenuSubTrigger>
					<FolderInput class="h-4 w-4" aria-hidden="true" />
					<span>{{ store.getTranslation('chat.context_menu.move_to') }}</span>
				</ShadDropdownMenuSubTrigger>
				<ShadDropdownMenuSubContent class="max-h-64 overflow-y-auto">
					<ShadDropdownMenuItem
						v-for="workspace in workspaceStore.workspaces"
						:key="workspace.id"
						:disabled="workspace.id === currentWorkspaceId"
						@select="moveToWorkspace(workspace.id)"
					>
						<span class="h-2.5 w-2.5 shrink-0 rounded-full border border-border" :style="{backgroundColor: workspace.color || 'var(--muted)'}" aria-hidden="true" />
						<span class="truncate">{{ workspace.name }}</span>
						<Check v-if="workspace.id === currentWorkspaceId" class="ml-auto h-4 w-4 text-primary" aria-hidden="true" />
					</ShadDropdownMenuItem>
				</ShadDropdownMenuSubContent>
			</ShadDropdownMenuSub>

			<ShadDropdownMenuItem @select="toggleArchive">
				<Archive class="h-4 w-4" aria-hidden="true" />
				<span>{{ chat.is_archived ? store.getTranslation('chat.context_menu.unarchive') : store.getTranslation('chat.context_menu.archive') }}</span>
			</ShadDropdownMenuItem>

			<ShadDropdownMenuSeparator />

			<ShadDropdownMenuItem
				v-if="!chat.is_temporary && !chat.subagent"
				data-testid="chat-menu-share"
				@select="openShareDialog"
			>
				<Share2 class="h-4 w-4" aria-hidden="true" />
				<span>{{ store.getTranslation('chat.context_menu.share') }}</span>
			</ShadDropdownMenuItem>

			<ShadDropdownMenuItem data-testid="chat-export-json" :disabled="exporting" @select="exportChat('json')">
				<Download class="h-4 w-4" aria-hidden="true" />
				<span>{{ store.getTranslation('chat.context_menu.export_json') }}</span>
			</ShadDropdownMenuItem>

			<ShadDropdownMenuItem data-testid="chat-export-markdown" :disabled="exporting" @select="exportChat('markdown')">
				<FileText class="h-4 w-4" aria-hidden="true" />
				<span>{{ store.getTranslation('chat.context_menu.export_markdown') }}</span>
			</ShadDropdownMenuItem>

			<ShadDropdownMenuSeparator />

			<ShadDropdownMenuItem class="text-destructive focus:bg-destructive/10 focus:text-destructive" @select="openDeleteDialog">
				<Trash2 class="h-4 w-4" aria-hidden="true" />
				<span>{{ store.getTranslation('chat.context_menu.delete') }}</span>
			</ShadDropdownMenuItem>
		</ShadDropdownMenuContent>
	</ShadDropdownMenu>

	<ShadDialog v-model:open="showRenameDialog">
		<ShadDialogContent class="sm:max-w-md">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('chat.context_menu.rename') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('chat.context_menu.rename_prompt') }}</ShadDialogDescription>
			</ShadDialogHeader>
			<div class="py-4">
				<ShadFormField>
					<ShadLabel class="sr-only">{{ store.getTranslation('chat.context_menu.rename') }}</ShadLabel>
					<ShadInput v-model="renameValue" :placeholder="store.getTranslation('chat.list.new_chat')" @keydown.enter="submitRename" />
				</ShadFormField>
			</div>
			<ShadDialogFooter>
				<ShadButton variant="outline" @click="showRenameDialog = false">
					{{ store.getTranslation('common.cancel') }}
				</ShadButton>
				<ShadButton @click="submitRename">
					{{ store.getTranslation('common.save') }}
				</ShadButton>
			</ShadDialogFooter>
		</ShadDialogContent>
	</ShadDialog>

	<ShadDialog v-model:open="showDeleteDialog">
		<ShadDialogContent class="sm:max-w-md">
			<ShadDialogHeader>
				<ShadDialogTitle>{{ store.getTranslation('chat.context_menu.delete') }}</ShadDialogTitle>
				<ShadDialogDescription>{{ store.getTranslation('chat.context_menu.delete_confirm') }}</ShadDialogDescription>
			</ShadDialogHeader>
			<ShadDialogFooter>
				<ShadButton variant="outline" @click="showDeleteDialog = false">
					{{ store.getTranslation('common.cancel') }}
				</ShadButton>
				<ShadButton variant="destructive" @click="executeDelete">
					{{ store.getTranslation('chat.context_menu.delete') }}
				</ShadButton>
			</ShadDialogFooter>
		</ShadDialogContent>
	</ShadDialog>

	<ChatShareDialog v-model:open="showShareDialog" :chat="chat" />
</template>

<script setup lang="ts">
import {Pin, Pencil, FolderInput, Archive, Share2, Download, FileText, Trash2, Check} from 'lucide-vue-next';
import ChatShareDialog from './ChatShareDialog.vue';
import type {Chat, ChatMessage} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import {useMainStore} from '~/stores';
import {messageMarkdown} from '~/utils/interactiveUi';
import {downloadFile} from '~/utils/developer';
import {formatChatAsJson, formatChatAsMarkdown, sanitizeFilename} from '~/utils/chatExport';

const props = defineProps<{
	chat: Chat;
}>();

const open = defineModel<boolean>('open', {default: false});

const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();
const store = useMainStore();
const showRenameDialog = ref(false);
const showDeleteDialog = ref(false);
const showShareDialog = ref(false);
const renameValue = ref('');
const exporting = ref(false);

async function togglePin() {
	await chatStore.updateChat(props.chat.id, {is_pinned: !props.chat.is_pinned});
}

function openRenameDialog() {
	renameValue.value = props.chat.title || store.getTranslation('chat.list.new_chat');
	showRenameDialog.value = true;
}

async function submitRename() {
	if (renameValue.value.trim()) {
		await chatStore.updateChat(props.chat.id, {title: renameValue.value.trim()});
	}
	showRenameDialog.value = false;
}

async function toggleArchive() {
	await chatStore.updateChat(props.chat.id, {is_archived: !props.chat.is_archived});
}

const currentWorkspaceId = computed(() => props.chat.workspace_id ?? workspaceStore.defaultWorkspace?.id);

async function moveToWorkspace(workspaceId: string) {
	if (workspaceId === currentWorkspaceId.value) {
		return;
	}
	await chatStore.updateChat(props.chat.id, {workspace_id: workspaceId});
	workspaceStore.fetchWorkspaces();
}

async function exportChat(format: 'json' | 'markdown') {
	if (exporting.value) return;
	exporting.value = true;
	try {
		const data = await chatStore.fetchChatForExport(props.chat.id);
		if (!data) {
			store.toast(store.getTranslation('chat.export.failed'), {type: 'error'});
			return;
		}
		const formatAssistant = (message: ChatMessage) => messageMarkdown(message, store.base?.interactive_ui, store.getTranslation);
		const stem = sanitizeFilename(data.chat.title, data.chat.id);
		const content = format === 'json' ? formatChatAsJson(data, formatAssistant) : formatChatAsMarkdown(data, store.getTranslation, formatAssistant);
		const mime = format === 'json' ? 'application/json' : 'text/markdown;charset=utf-8';
		const ext = format === 'json' ? 'json' : 'md';
		downloadFile(`${stem}.${ext}`, content, mime);
	} finally {
		exporting.value = false;
	}
}

function openShareDialog() {
	showShareDialog.value = true;
}

function openDeleteDialog() {
	showDeleteDialog.value = true;
}

async function executeDelete() {
	await chatStore.deleteChat(props.chat.id);
	showDeleteDialog.value = false;
}
</script>
