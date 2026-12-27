import {cx} from '../../lib/utils';
import {View, Text, Scroll} from 'nsh';
import {useEmit, each} from '../../lib/vue';
import {HtmlButton} from '../../ui/html';
import {ShadDialog, ShadDialogContent, ShadDialogHeader, ShadDialogTitle, ShadDialogDescription, ShadButton, ShadDialogFooter} from '../../ui';
import {ArchiveRestore, ExternalLink, Loader2, Trash2} from '../../lib/icons';
import {ref, watch} from '../../lib/vue';
import {useRouter} from '../../lib/nuxt';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import {formatDateTime} from '../../utils/format';
import type {Chat} from '../../../frontend/types/chat';
import type {ComponentProps} from '../../lib/vue';

export default function ChatArchivedChatsDialog(props: {open: boolean} & ComponentProps) {
	const emit = useEmit(props);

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

	return (
		<>
			<ShadDialog
				open={props.open}
				onUpdateOpen={($event: any) => {
					emit('update:open', $event);
				}}
			>
				<ShadDialogContent class='sm:max-w-[560px]'>
					<View class='block space-y-4' testID='archived-chats-dialog'>
						<ShadDialogHeader>
							<ShadDialogTitle>
								<Text>{store.getTranslation('chat.archived.title')}</Text>
							</ShadDialogTitle>
							<ShadDialogDescription>
								<Text>{store.getTranslation('chat.archived.description')}</Text>
							</ShadDialogDescription>
						</ShadDialogHeader>
						<View class='block space-y-3'>
							<If
								when={chatStore.archivedChatsLoading}
								else={
									<If
										when={chatStore.archivedChatItems.length === 0 && !chatStore.archivedHasMore && !chatStore.archivedLoadFailed}
										else={
											<Scroll keyboardShouldPersistTaps='handled' class={cx('max-h-[50vh]')} contentClass='block space-y-2 pr-1'>
												<Each of={each(chatStore.archivedChatItems)} key={chat => chat.id}>
													{chat => (
														<View class='flex items-center gap-2 rounded-md border border-border p-2.5' testID='archived-chat-row'>
															<HtmlButton
																class='min-w-0 flex-1 text-left hover:underline'
																type='button'
																accessibilityHint={store.getTranslation('chat.archived.open')}
																onClick={() => {
																	openChat(chat());
																}}
															>
																<Text class='truncate text-sm font-medium text-foreground'>
																	{chat().title || store.getTranslation('chat.list.new_chat')}
																</Text>
																<Text class='text-xs text-muted-foreground'>{formatDateTime(chat().updated_at)}</Text>
															</HtmlButton>
															<ShadButton
																class='h-8 w-8 shrink-0'
																size='icon'
																variant='ghost'
																accessibilityHint={store.getTranslation('chat.archived.open')}
																testID='archived-chat-open'
																onClick={() => {
																	openChat(chat());
																}}
															>
																<ExternalLink class='h-4 w-4' />
															</ShadButton>
															<ShadButton
																class='h-8 w-8 shrink-0'
																size='icon'
																variant='ghost'
																disabled={busyId.value === chat().id}
																accessibilityHint={store.getTranslation('chat.archived.unarchive')}
																testID='archived-chat-unarchive'
																onClick={() => {
																	unarchiveChat(chat());
																}}
															>
																<ArchiveRestore class='h-4 w-4' />
															</ShadButton>
															<ShadButton
																class='h-8 w-8 shrink-0 text-destructive hover:bg-destructive/10'
																size='icon'
																variant='ghost'
																disabled={busyId.value === chat().id}
																accessibilityHint={store.getTranslation('chat.archived.delete')}
																testID='archived-chat-delete'
																onClick={() => {
																	requestDelete(chat());
																}}
															>
																<Trash2 class='h-4 w-4' />
															</ShadButton>
														</View>
													)}
												</Each>
											</Scroll>
										}
									>
										<Text class='py-8 text-center text-sm text-muted-foreground' testID='archived-chats-empty'>
											{store.getTranslation('chat.archived.empty')}
										</Text>
									</If>
								}
							>
								<View class='block space-y-2 py-2'>
									<Each of={each(3)} key={i => i}>
										{i => <View class='block h-12 animate-pulse rounded-md bg-muted' />}
									</Each>
								</View>
							</If>
							<If when={chatStore.archivedLoadFailed}>
								<Text class='text-sm text-destructive' testID='archived-chats-load-failed'>
									{store.getTranslation('chat.archived.load_failed')}
								</Text>
							</If>
							<If when={chatStore.archivedHasMore}>
								<View class='block py-2 text-center'>
									<ShadButton
										class='w-full text-xs text-muted-foreground hover:text-foreground'
										variant='ghost'
										size='sm'
										testID='archived-chats-load-more'
										disabled={chatStore.archivedChatsLoadingMore}
										onClick={() => {
											chatStore.loadMoreArchivedChats();
										}}
									>
										<If when={chatStore.archivedChatsLoadingMore}>
											<Loader2 class='mr-2 h-3.5 w-3.5 animate-spin' />
										</If>
										<Text class='shrink min-w-auto'>
											{chatStore.archivedChatsLoadingMore
												? store.getTranslation('chat.list.loading_more')
												: store.getTranslation('chat.list.load_more')}
										</Text>
									</ShadButton>
								</View>
							</If>
						</View>
					</View>
				</ShadDialogContent>
			</ShadDialog>
			<ShadDialog
				open={showDeleteConfirm.value}
				onUpdateOpen={($value: any) => {
					showDeleteConfirm.value = $value;
				}}
			>
				<ShadDialogContent class='sm:max-w-md'>
					<View class='block space-y-4' testID='archived-chat-delete-confirm'>
						<ShadDialogHeader>
							<ShadDialogTitle>
								<Text>{store.getTranslation('chat.archived.delete')}</Text>
							</ShadDialogTitle>
							<ShadDialogDescription>
								<Text>{store.getTranslation('chat.archived.delete_confirm')}</Text>
							</ShadDialogDescription>
						</ShadDialogHeader>
						<ShadDialogFooter>
							<ShadButton
								variant='outline'
								onClick={() => {
									showDeleteConfirm.value = false;
								}}
							>
								<Text class='shrink min-w-auto'>{store.getTranslation('common.cancel')}</Text>
							</ShadButton>
							<ShadButton variant='destructive' disabled={deleting.value} testID='archived-chat-delete-confirm-submit' onClick={confirmDelete}>
								<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.delete')}</Text>
							</ShadButton>
						</ShadDialogFooter>
					</View>
				</ShadDialogContent>
			</ShadDialog>
		</>
	);
}
