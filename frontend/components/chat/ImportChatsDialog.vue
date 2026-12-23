<template>
	<ShadDialog :open="open" @update:open="$emit('update:open', $event)">
		<ShadDialogContent class="sm:max-w-[520px]">
			<div data-testid="import-chats-dialog" class="space-y-4">
				<ShadDialogHeader>
					<ShadDialogTitle>{{ store.getTranslation('chat.import.title') }}</ShadDialogTitle>
					<ShadDialogDescription>{{ store.getTranslation('chat.import.description') }}</ShadDialogDescription>
				</ShadDialogHeader>

				<div class="space-y-4">
					<div v-if="workspaceStore.workspaces.length > 0" class="space-y-1.5">
						<ShadLabel for="import-workspace" class="text-sm text-foreground">
							{{ store.getTranslation('chat.import.workspace_label') }}
						</ShadLabel>
						<ShadSelect v-model="selectedWorkspaceId">
							<ShadSelectTrigger id="import-workspace" class="w-full" data-testid="import-chats-workspace">
								<ShadSelectValue />
							</ShadSelectTrigger>
							<ShadSelectContent>
								<ShadSelectItem v-for="ws in workspaceStore.workspaces" :key="ws.id" :value="ws.id">
									{{ ws.name }}
								</ShadSelectItem>
							</ShadSelectContent>
						</ShadSelect>
					</div>

					<div
						role="button"
						tabindex="0"
						class="flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
						:class="isDragging ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'"
						@click="fileInputRef?.click()"
						@keydown.enter.prevent="fileInputRef?.click()"
						@keydown.space.prevent="fileInputRef?.click()"
						@dragover.prevent="isDragging = true"
						@dragleave.prevent="isDragging = false"
						@drop.prevent="handleDrop"
					>
						<Upload class="mb-2 h-8 w-8 text-muted-foreground" />
						<p class="text-sm font-medium text-foreground">
							{{ selectedFile ? selectedFile.name : store.getTranslation('chat.import.select_file') }}
						</p>
						<p class="mt-1 text-xs text-muted-foreground">
							{{ store.getTranslation('chat.import.supported_formats') }}
						</p>
						<input
							ref="fileInputRef"
							type="file"
							accept=".json,application/json"
							class="hidden"
							data-testid="import-chats-file-input"
							@change="handleFileChange"
						/>
					</div>

					<div v-if="errorMessage" class="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive" data-testid="import-chats-error">
						{{ errorMessage }}
					</div>

					<div v-if="result" class="space-y-2 rounded-md border border-border bg-muted/40 p-3 text-sm" data-testid="import-chats-result">
						<div class="flex items-center gap-2 font-medium text-foreground">
							<CheckCircle2 class="h-4 w-4 text-success" />
							<span>{{ store.getTranslation('chat.import.success', {imported: result.imported_count}) }}</span>
						</div>
						<p v-if="result.skipped_count > 0" class="text-xs text-muted-foreground">
							{{ store.getTranslation('chat.import.skipped_summary', {skipped: result.skipped_count}) }}
						</p>
						<ul v-if="result.warnings.length > 0" class="max-h-28 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs text-muted-foreground">
							<li v-for="(warning, idx) in result.warnings" :key="idx">{{ warningText(warning) }}</li>
						</ul>
					</div>
				</div>

				<ShadDialogFooter>
					<ShadButton variant="outline" @click="$emit('update:open', false)">
						{{ store.getTranslation('common.close') }}
					</ShadButton>
					<ShadButton :disabled="!selectedFile || importing" data-testid="import-chats-submit" @click="submitImport">
						<Loader2 v-if="importing" class="mr-2 h-4 w-4 animate-spin" />
						{{ importing ? store.getTranslation('chat.import.importing') : store.getTranslation('chat.import.submit') }}
					</ShadButton>
				</ShadDialogFooter>
			</div>
		</ShadDialogContent>
	</ShadDialog>
</template>

<script setup lang="ts">
import {CheckCircle2, Loader2, Upload} from 'lucide-vue-next';
import {ref, watch} from 'vue';
import {useMainStore} from '~/stores';
import {useChatStore} from '~/stores/chatStore';
import {useWorkspaceStore} from '~/stores/workspaceStore';
import type {ImportChatsResponse, ImportWarning} from '~/types/chat';

const props = defineProps<{open: boolean}>();
defineEmits<{(e: 'update:open', value: boolean): void}>();

const store = useMainStore();
const chatStore = useChatStore();
const workspaceStore = useWorkspaceStore();

const fileInputRef = ref<HTMLInputElement | null>(null);
const selectedFile = ref<File | null>(null);
const selectedWorkspaceId = ref<string>('');
const isDragging = ref(false);
const importing = ref(false);
const errorMessage = ref<string | null>(null);
const result = ref<ImportChatsResponse | null>(null);

function warningText(warning: ImportWarning): string {
	return store.getTranslation(`chat.import.warning.${warning.reason}`, {
		index: warning.index,
		title: warning.title ?? store.getTranslation('chat.export.untitled'),
		count: warning.count,
	});
}

function handleFileChange(event: Event) {
	const target = event.target as HTMLInputElement;
	selectedFile.value = target.files?.[0] ?? null;
	errorMessage.value = null;
	result.value = null;
}

function handleDrop(event: DragEvent) {
	isDragging.value = false;
	const file = event.dataTransfer?.files?.[0];
	if (file) {
		selectedFile.value = file;
		errorMessage.value = null;
		result.value = null;
	}
}

async function submitImport() {
	if (!selectedFile.value) return;
	importing.value = true;
	errorMessage.value = null;
	result.value = null;

	try {
		const text = await selectedFile.value.text();
		const {$customFetch} = useNuxtApp();
		const query = new URLSearchParams();
		if (selectedWorkspaceId.value) {
			query.set('workspace_id', selectedWorkspaceId.value);
		}
		const url = `/api/v1/chats/import${query.toString() ? '?' + query.toString() : ''}`;
		const response = await $customFetch<ImportChatsResponse>(url, {
			method: 'POST',
			headers: {'Content-Type': 'application/json'},
			body: text,
		});
		result.value = response;
		selectedFile.value = null;
		if (fileInputRef.value) fileInputRef.value.value = '';
		await Promise.all([
			chatStore.fetchChats({workspace_id: workspaceStore.activeWorkspaceId || undefined}),
			workspaceStore.fetchWorkspaces(),
		]);
	} catch (e: any) {
		console.error('Chat import failed:', e);
		const reason = e?.data?.errors?.[0]?.details?.reason;
		const reasonKey = reason ? `chat.import.error.${reason}` : null;
		const translated = reasonKey ? store.getTranslation(reasonKey) : null;
		if (translated && translated !== reasonKey) {
			errorMessage.value = translated;
		} else {
			errorMessage.value = e?.data?.errors?.[0]?.message || store.getTranslation('chat.import.error.failed');
		}
	} finally {
		importing.value = false;
	}
}

watch(
	() => props.open,
	isOpen => {
		if (isOpen) {
			selectedWorkspaceId.value = workspaceStore.activeWorkspaceId || workspaceStore.defaultWorkspace?.id || workspaceStore.workspaces[0]?.id || '';
			errorMessage.value = null;
			result.value = null;
			selectedFile.value = null;
			if (fileInputRef.value) fileInputRef.value.value = '';
		}
	}
);
</script>
