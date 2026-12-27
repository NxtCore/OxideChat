import {View, Text, Scroll} from 'nsh';
import {useEmit, each, onKeys, allKeys} from '../../lib/vue';
import {dom} from '../../lib/dom';
import {cx} from '../../lib/utils';
import {HtmlDiv, HtmlInput} from '../../ui/html';
import {
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadLabel,
	ShadSelect,
	ShadSelectTrigger,
	ShadSelectValue,
	ShadSelectContent,
	ShadSelectItem,
	ShadDialogFooter,
	ShadButton,
} from '../../ui';
import {CheckCircle2, Loader2, Upload} from '../../lib/icons';
import {ref, watch} from '../../lib/vue';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import {chatImportErrorMessage, importChats} from '../../composables/api/chats';
import {FILE_MAX_BYTES} from '../../composables/api/files';
import type {ImportChatsResponse, ImportWarning} from '../../../frontend/types/chat';
import type {ComponentProps} from '../../lib/vue';

export default function ChatImportChatsDialog(props: {open: boolean} & ComponentProps) {
	const emit = useEmit(props);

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

	function selectFile(file: File | null) {
		const tooLarge = file !== null && file.size > FILE_MAX_BYTES;
		selectedFile.value = tooLarge ? null : file;
		errorMessage.value = tooLarge ? store.getTranslation('files.error.too_large') : null;
		result.value = null;
	}

	function handleFileChange(event: Event) {
		selectFile((event.target as HTMLInputElement).files?.[0] ?? null);
	}

	function handleDrop(event: DragEvent) {
		isDragging.value = false;
		const file = event.dataTransfer?.files?.[0];
		if (file) selectFile(file);
	}

	async function submitImport() {
		if (!selectedFile.value) return;
		importing.value = true;
		errorMessage.value = null;
		result.value = null;

		try {
			result.value = await importChats(await selectedFile.value.text(), selectedWorkspaceId.value || undefined);
			selectedFile.value = null;
			if (fileInputRef.value) fileInputRef.value.value = '';
			await Promise.all([chatStore.fetchChats({workspace_id: workspaceStore.activeWorkspaceId || undefined}), workspaceStore.fetchWorkspaces()]);
		} catch (e) {
			console.error('Chat import failed:', e);
			errorMessage.value = chatImportErrorMessage(e);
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

	return (
		<ShadDialog
			open={props.open}
			onUpdateOpen={($event: any) => {
				emit('update:open', $event);
			}}
		>
			<ShadDialogContent class='sm:max-w-[520px]'>
				<View class='block space-y-4' testID='import-chats-dialog'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('chat.import.title')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('chat.import.description')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='block space-y-4'>
						<If when={workspaceStore.workspaces.length > 0}>
							<View class='block space-y-1.5'>
								<ShadLabel class='text-sm text-foreground' for='import-workspace'>
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.import.workspace_label')}</Text>
								</ShadLabel>
								<ShadSelect
									modelValue={selectedWorkspaceId.value}
									onUpdateModelValue={($value: any) => {
										selectedWorkspaceId.value = $value;
									}}
								>
									<ShadSelectTrigger class='w-full' id='import-workspace' testID='import-chats-workspace'>
										<ShadSelectValue />
									</ShadSelectTrigger>
									<ShadSelectContent>
										<Each of={each(workspaceStore.workspaces)} key={ws => ws.id}>
											{ws => (
												<ShadSelectItem value={ws().id}>
													<Text>{ws().name}</Text>
												</ShadSelectItem>
											)}
										</Each>
									</ShadSelectContent>
								</ShadSelect>
							</View>
						</If>
						<HtmlDiv
							class={cx(
								'border-border flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
								isDragging.value ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/50'
							)}
							role='button'
							onClick={() => {
								fileInputRef.value?.click();
							}}
							onKeydown={allKeys(
								onKeys('enter.prevent', () => {
									fileInputRef.value?.click();
								}),
								onKeys('space.prevent', () => {
									fileInputRef.value?.click();
								})
							)}
							onDragover={() => {
								isDragging.value = true;
							}}
							onDragleave={() => {
								isDragging.value = false;
							}}
							onDrop={handleDrop}
						>
							<Upload class='mb-2 h-8 w-8 text-muted-foreground' />
							<Text class='shrink text-sm font-medium text-foreground' web={{element: 'p'}}>
								{selectedFile.value ? selectedFile.value.name : store.getTranslation('chat.import.select_file')}
							</Text>
							<Text class='shrink mt-1 text-xs text-muted-foreground' web={{element: 'p'}}>
								{store.getTranslation('chat.import.supported_formats')}
							</Text>
							<HtmlInput
								class='shrink hidden'
								ref={(el: any) => {
									fileInputRef.value = dom(el);
								}}
								type='file'
								accept='.json,application/json'
								testID='import-chats-file-input'
								onChange={handleFileChange}
							/>
						</HtmlDiv>
						<If when={errorMessage.value}>
							<Text class='rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive' testID='import-chats-error'>
								{errorMessage.value}
							</Text>
						</If>
						<If when={result.value}>
							<View class='block space-y-2 rounded-md border border-border bg-muted/40 p-3 text-sm' testID='import-chats-result'>
								<View class='flex items-center gap-2 font-medium text-foreground'>
									<CheckCircle2 class='h-4 w-4 text-success' />
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.import.success', {imported: result.value.chat_ids.length})}</Text>
								</View>
								<If when={result.value.skipped_count > 0}>
									<Text class='text-xs text-muted-foreground' web={{element: 'p'}}>
										{store.getTranslation('chat.import.skipped_summary', {skipped: result.value.skipped_count})}
									</Text>
								</If>
								<If when={result.value.warnings.length > 0}>
									<Scroll
										keyboardShouldPersistTaps='handled'
										class={cx('max-h-28 list-disc text-xs text-muted-foreground')}
										contentClass='block space-y-0.5 pl-5'
										web={{element: 'ul'}}
									>
										<Each of={each(result.value.warnings)} key={(warning, idx) => idx}>
											{(warning, idx) => <Text web={{element: 'li'}}>{warningText(warning())}</Text>}
										</Each>
									</Scroll>
								</If>
							</View>
						</If>
					</View>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								emit('update:open', false);
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.close')}</Text>
						</ShadButton>
						<ShadButton disabled={!selectedFile.value || importing.value} testID='import-chats-submit' onClick={submitImport}>
							<If when={importing.value}>
								<Loader2 class='mr-2 h-4 w-4 animate-spin' />
							</If>
							<Text class='shrink min-w-auto'>
								{importing.value ? store.getTranslation('chat.import.importing') : store.getTranslation('chat.import.submit')}
							</Text>
						</ShadButton>
					</ShadDialogFooter>
				</View>
			</ShadDialogContent>
		</ShadDialog>
	);
}
