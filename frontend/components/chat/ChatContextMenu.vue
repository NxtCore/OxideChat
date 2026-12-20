<template>
	<Teleport to="body">
		<div class="fixed inset-0 z-50" @click="emit('close')" @contextmenu.prevent="emit('close')" />
		<div
			ref="menuRef"
			class="fixed z-50 min-w-48 rounded-lg border border-border bg-popover p-1 shadow-lg"
			:style="{left: `${position.x}px`, top: `${position.y}px`}"
		>
			<template v-if="showMoveMenu">
				<ShadButton
					variant="ghost"
					class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-popover-foreground hover:bg-accent"
					@click="showMoveMenu = false"
				>
					<ChevronLeft class="h-4 w-4" />
					<span>{{ store.getTranslation('chat.context_menu.move_to') }}</span>
				</ShadButton>

				<div class="my-1 h-px bg-border" />

				<div class="max-h-64 overflow-y-auto">
					<ShadButton
						v-for="workspace in workspaceStore.workspaces"
						:key="workspace.id"
						variant="ghost"
						class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-popover-foreground hover:bg-accent"
						:disabled="workspace.id === currentWorkspaceId"
						@click="moveToWorkspace(workspace.id)"
					>
						<span class="h-2.5 w-2.5 shrink-0 rounded-full border border-border" :style="{backgroundColor: workspace.color || 'var(--muted)'}" />
						<span class="truncate">{{ workspace.name }}</span>
						<Check v-if="workspace.id === currentWorkspaceId" class="ml-auto h-4 w-4 text-primary" />
					</ShadButton>
				</div>
			</template>

			<template v-else>
			<ShadButton
				variant="ghost"
				class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-popover-foreground hover:bg-accent"
				@click="togglePin"
			>
				<Pin class="h-4 w-4" :class="chat.is_pinned ? 'text-primary' : ''" />
				<span>{{ chat.is_pinned ? store.getTranslation('chat.context_menu.unpin') : store.getTranslation('chat.context_menu.pin') }}</span>
			</ShadButton>

			<ShadButton
				variant="ghost"
				class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-popover-foreground hover:bg-accent"
				@click="openRenameDialog"
			>
				<Pencil class="h-4 w-4" />
				<span>{{ store.getTranslation('chat.context_menu.rename') }}</span>
			</ShadButton>

			<ShadButton
				variant="ghost"
				class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-popover-foreground hover:bg-accent"
				@click="showMoveMenu = true"
			>
				<FolderInput class="h-4 w-4" />
				<span>{{ store.getTranslation('chat.context_menu.move_to') }}</span>
			</ShadButton>

			<ShadButton
				variant="ghost"
				class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-popover-foreground hover:bg-accent"
				@click="toggleArchive"
			>
				<Archive class="h-4 w-4" />
				<span>{{ chat.is_archived ? store.getTranslation('chat.context_menu.unarchive') : store.getTranslation('chat.context_menu.archive') }}</span>
			</ShadButton>

			<div class="my-1 h-px bg-border" />

			<ShadButton
				variant="ghost"
				data-testid="chat-export-json"
				:disabled="exporting"
				class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-popover-foreground hover:bg-accent"
				@click="exportChat('json')"
			>
				<Download class="h-4 w-4" />
				<span>{{ store.getTranslation('chat.context_menu.export_json') }}</span>
			</ShadButton>

			<ShadButton
				variant="ghost"
				data-testid="chat-export-markdown"
				:disabled="exporting"
				class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-popover-foreground hover:bg-accent"
				@click="exportChat('markdown')"
			>
				<FileText class="h-4 w-4" />
				<span>{{ store.getTranslation('chat.context_menu.export_markdown') }}</span>
			</ShadButton>

			<div class="my-1 h-px bg-border" />

			<ShadButton
				variant="ghost"
				class="flex w-full justify-start items-center gap-2 rounded-md px-3 py-2 text-sm text-destructive hover:bg-destructive/10"
				@click="openDeleteDialog"
			>
				<Trash2 class="h-4 w-4" />
				<span>{{ store.getTranslation('chat.context_menu.delete') }}</span>
			</ShadButton>
			</template>
		</div>

		<ShadDialog v-model:open="showRenameDialog">
			<ShadDialogContent class="sm:max-w-md">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ store.getTranslation('chat.context_menu.rename') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ store.getTranslation('chat.context_menu.rename_prompt') }}</ShadDialogDescription>
				</ShadDialogHeader>
				<div class="py-4">
					<ShadInput v-model="renameValue" :placeholder="store.getTranslation('chat.list.new_chat')" @keydown.enter="submitRename" />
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
	</Teleport>
</template>

<script setup lang="ts">
import {Pin, Pencil, FolderInput, Archive, Download, FileText, Trash2, ChevronLeft, Check} from 'lucide-vue-next';
import type {Chat, ChatMessage} from '~/types/chat';
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import {useMainStore} from '~/stores';
import {messageMarkdown} from '~/utils/interactiveUi';
import {formatChatAsJson, formatChatAsMarkdown, sanitizeFilename} from '~/utils/chatExport';

const props = defineProps<{
	chat: Chat;
	position: {x: number; y: number};
}>();

const emit = defineEmits<{
	close: [];
}>();

const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();
const store = useMainStore();
const menuRef = ref<HTMLElement>();
const showMoveMenu = ref(false);
const showRenameDialog = ref(false);
const showDeleteDialog = ref(false);
const renameValue = ref('');
const exporting = ref(false);

async function togglePin() {
	await chatStore.updateChat(props.chat.id, {is_pinned: !props.chat.is_pinned});
	emit('close');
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
	emit('close');
}

async function toggleArchive() {
	await chatStore.updateChat(props.chat.id, {is_archived: !props.chat.is_archived});
	emit('close');
}

const currentWorkspaceId = computed(() => props.chat.workspace_id ?? workspaceStore.defaultWorkspace?.id);

async function moveToWorkspace(workspaceId: string) {
	if (workspaceId === currentWorkspaceId.value) {
		emit('close');
		return;
	}
	await chatStore.updateChat(props.chat.id, {workspace_id: workspaceId});
	await chatStore.fetchChats({workspace_id: workspaceStore.activeWorkspaceId || undefined});
	workspaceStore.fetchWorkspaces();
	emit('close');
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
		const content = format === 'json' ? formatChatAsJson(data, formatAssistant) : formatChatAsMarkdown(data, formatAssistant);
		const mime = format === 'json' ? 'application/json' : 'text/markdown;charset=utf-8';
		const ext = format === 'json' ? 'json' : 'md';

		const blob = new Blob([content], {type: mime});
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${stem}.${ext}`;
		a.click();
		URL.revokeObjectURL(url);
		emit('close');
	} finally {
		exporting.value = false;
	}
}

function openDeleteDialog() {
	showDeleteDialog.value = true;
}

async function executeDelete() {
	await chatStore.deleteChat(props.chat.id);
	showDeleteDialog.value = false;
	emit('close');
}

// Adjust position to keep menu in viewport
onMounted(() => {
	const menu = menuRef.value;
	if (!menu) return;

	const rect = menu.getBoundingClientRect();
	if (rect.right > window.innerWidth) {
		menu.style.left = `${window.innerWidth - rect.width - 8}px`;
	}
	if (rect.bottom > window.innerHeight) {
		menu.style.top = `${window.innerHeight - rect.height - 8}px`;
	}
});
</script>
