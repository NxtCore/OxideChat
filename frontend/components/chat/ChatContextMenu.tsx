import {View, Text} from 'nsh';
import {useModel, renderSlot, each, css, onKeys} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {
	ShadDropdownMenu,
	ShadDropdownMenuTrigger,
	ShadDropdownMenuContent,
	ShadDropdownMenuItem,
	ShadDropdownMenuSub,
	ShadDropdownMenuSubTrigger,
	ShadDropdownMenuSubContent,
	ShadDropdownMenuSeparator,
	ShadDialog,
	ShadDialogContent,
	ShadDialogHeader,
	ShadDialogTitle,
	ShadDialogDescription,
	ShadFormField,
	ShadLabel,
	ShadInput,
	ShadDialogFooter,
	ShadButton,
} from '../../ui';
import {Pin, Pencil, FolderInput, Archive, Share2, Download, FileText, Trash2, Check} from '../../lib/icons';
import ChatDeleteDialog from './ChatDeleteDialog';
import ChatShareDialog from './ChatShareDialog';
import type {Chat, ChatMessage} from '../../../legacy/types/chat';
import {useChatStore} from '../../stores/chatStore';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import {useMainStore} from '../../stores';
import {messageMarkdown} from '../../../legacy/utils/interactiveUi';
import {downloadFile} from '../../utils/developer';
import {formatChatAsJson, formatChatAsMarkdown, sanitizeFilename} from '../../utils/chatExport';
import {office} from '../../lib/office';
import {ref, computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatContextMenu(
	props: {
		chat: Chat;
	} & ComponentProps
) {
	const open = useModel<boolean>(props, 'open', {default: false});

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

	return (
		<>
			<ShadDropdownMenu
				open={open.value}
				onUpdateOpen={($value: any) => {
					open.value = $value;
				}}
			>
				<ShadDropdownMenuTrigger asChild>{renderSlot(props.triggerSlot)}</ShadDropdownMenuTrigger>
				<ShadDropdownMenuContent class='min-w-48' align='end'>
					<ShadDropdownMenuItem onSelect={togglePin}>
						<Pin class={cx('h-4 w-4', props.chat.is_pinned ? 'text-primary' : '')} accessibilityElementsHidden />
						<Text class='shrink min-w-auto'>
							{props.chat.is_pinned ? store.getTranslation('chat.context_menu.unpin') : store.getTranslation('chat.context_menu.pin')}
						</Text>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuItem onSelect={openRenameDialog}>
						<Pencil class='h-4 w-4' accessibilityElementsHidden />
						<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.rename')}</Text>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuSub>
						<ShadDropdownMenuSubTrigger>
							<FolderInput class='h-4 w-4' accessibilityElementsHidden />
							<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.move_to')}</Text>
						</ShadDropdownMenuSubTrigger>
						<ShadDropdownMenuSubContent class={cx('max-h-64 overflow-y-auto')}>
							<Each of={each(workspaceStore.workspaces)} key={workspace => workspace.id}>
								{workspace => (
									<ShadDropdownMenuItem
										disabled={workspace().id === currentWorkspaceId.value}
										onSelect={() => {
											moveToWorkspace(workspace().id);
										}}
									>
										<View
											class='block h-2.5 w-2.5 shrink-0 rounded-full border border-border'
											accessibilityElementsHidden
											style={css({backgroundColor: workspace().color || 'var(--muted)'})}
										/>
										<Text class='shrink truncate'>{workspace().name}</Text>
										<If when={workspace().id === currentWorkspaceId.value}>
											<Check class='ml-auto h-4 w-4 text-primary' accessibilityElementsHidden />
										</If>
									</ShadDropdownMenuItem>
								)}
							</Each>
						</ShadDropdownMenuSubContent>
					</ShadDropdownMenuSub>
					<ShadDropdownMenuItem onSelect={toggleArchive}>
						<Archive class='h-4 w-4' accessibilityElementsHidden />
						<Text class='shrink min-w-auto'>
							{props.chat.is_archived ? store.getTranslation('chat.context_menu.unarchive') : store.getTranslation('chat.context_menu.archive')}
						</Text>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuSeparator />
					<If when={!props.chat.is_temporary && !props.chat.subagent && !office()}>
						<ShadDropdownMenuItem testID='chat-menu-share' onSelect={openShareDialog}>
							<Share2 class='h-4 w-4' accessibilityElementsHidden />
							<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.share')}</Text>
						</ShadDropdownMenuItem>
					</If>
					<ShadDropdownMenuItem
						testID='chat-export-json'
						disabled={exporting.value}
						onSelect={() => {
							exportChat('json');
						}}
					>
						<Download class='h-4 w-4' accessibilityElementsHidden />
						<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.export_json')}</Text>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuItem
						testID='chat-export-markdown'
						disabled={exporting.value}
						onSelect={() => {
							exportChat('markdown');
						}}
					>
						<FileText class='h-4 w-4' accessibilityElementsHidden />
						<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.export_markdown')}</Text>
					</ShadDropdownMenuItem>
					<ShadDropdownMenuSeparator />
					<ShadDropdownMenuItem class='text-destructive focus:bg-destructive/10 focus:text-destructive' onSelect={openDeleteDialog}>
						<Trash2 class='h-4 w-4' accessibilityElementsHidden />
						<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.delete')}</Text>
					</ShadDropdownMenuItem>
				</ShadDropdownMenuContent>
			</ShadDropdownMenu>
			<ShadDialog
				open={showRenameDialog.value}
				onUpdateOpen={($value: any) => {
					showRenameDialog.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-md'>
					<ShadDialogHeader>
						<ShadDialogTitle>
							<Text>{store.getTranslation('chat.context_menu.rename')}</Text>
						</ShadDialogTitle>
						<ShadDialogDescription>
							<Text>{store.getTranslation('chat.context_menu.rename_prompt')}</Text>
						</ShadDialogDescription>
					</ShadDialogHeader>
					<View class='block py-4'>
						<ShadFormField>
							<ShadLabel class={cx('sr-only')}>
								<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.rename')}</Text>
							</ShadLabel>
							<ShadInput
								modelValue={renameValue.value}
								onUpdateModelValue={($value: any) => {
									renameValue.value = $value;
								}}
								placeholder={store.getTranslation('chat.list.new_chat')}
								onKeydown={onKeys('enter', submitRename)}
							/>
						</ShadFormField>
					</View>
					<ShadDialogFooter>
						<ShadButton
							variant='outline'
							onClick={() => {
								showRenameDialog.value = false;
							}}
						>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
						</ShadButton>
						<ShadButton onClick={submitRename}>
							<Text class='shrink min-w-auto'>{store.getTranslation('common.save')}</Text>
						</ShadButton>
					</ShadDialogFooter>
				</ShadDialogContent>
			</ShadDialog>
			<ChatDeleteDialog
				open={showDeleteDialog.value}
				onUpdateOpen={($value: any) => {
					showDeleteDialog.value = $value;
				}}
				chat={props.chat}
			/>
			<ChatShareDialog
				open={showShareDialog.value}
				onUpdateOpen={($value: any) => {
					showShareDialog.value = $value;
				}}
				chat={props.chat}
			/>
		</>
	);
}
