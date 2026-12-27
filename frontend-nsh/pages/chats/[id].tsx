import {teleported} from '../../lib/teleport';
import {cx} from '../../lib/utils';
import {View, Text} from 'nsh';
import {attributes} from '../../lib/page-parts';
import {ShadBreadcrumb, ShadBreadcrumbList, ShadBreadcrumbLink, ShadButton} from '../../ui';
import {ArrowLeft, BookmarkCheck, ChevronRight, EyeOff, Trash2} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import ChatDeleteDialog from '../../components/chat/ChatDeleteDialog';
import MessageList from '../../components/chat/MessageList';
import ChatComposer from '../../components/chat/ChatComposer';
import ChatHeader from '../../components/chat/ChatHeader';
import {useRoute} from '../../lib/nuxt';
import {useNow} from '../../lib/vueuse';
import {useChatStream} from '../../composables/useChatStream';
import {useRouter, useHead} from '../../lib/nuxt';
import {ref, computed} from '../../lib/vue';
import {formatTimeUntil} from '../../../frontend/utils/duration';
import type {ComponentProps} from '../../lib/vue';

export default function PagesChatsId(props: ComponentProps) {
	const store = useMainStore();
	const chatStore = useChatStore();
	const workspaceStore = useWorkspaceStore();
	const {sendAndStream} = useChatStream();
	const router = useRouter();
	const route = useRoute();
	const savingTemporary = ref(false);
	const showDeleteDialog = ref(false);

	async function handleSaveTemporary() {
		const chat = chatStore.activeChat;
		if (!chat || savingTemporary.value) return;
		savingTemporary.value = true;
		try {
			const saved = await chatStore.saveTemporaryChat(chat.id);
			store.toast(store.getTranslation(saved ? 'chat.temporary.saved' : 'chat.temporary.save_failed'), {type: saved ? 'success' : 'error'});
		} finally {
			savingTemporary.value = false;
		}
	}

	const now = useNow({interval: 30_000});
	const temporaryTimeLeft = computed(() =>
		chatStore.activeChat?.expires_at ? formatTimeUntil(chatStore.activeChat.expires_at, now.value.getTime(), store.base?.language) : ''
	);

	const chatTitle = computed(() => chatStore.activeChat?.title || store.getTranslation('chat.list.new_chat') || 'Chat');

	useHead({
		title: () => chatTitle.value,
	});

	async function handleSendMessage(content: string, parts?: any[]) {
		let chatId = chatStore.activeChat?.id;
		const isNew = !chatId;
		if (!chatId) {
			const chat = await chatStore.createChat({
				workspace_id: workspaceStore.activeWorkspaceId || undefined,
			});
			if (!chat) return;
			chatId = chat.id;
		}
		const refused = await sendAndStream(chatId, content, parts);
		if (isNew && refused && (await chatStore.discardIfEmpty(chatId))) {
			await router.push('/');
			chatStore.stageDraft(content, parts);
		}
	}

	const loaded = ref(chatStore.activeChat?.id === route.params.id);
	if (!loaded.value) chatStore.fetchChat(route.params.id as string).finally(() => (loaded.value = true));

	return (
		<If when={loaded.value}>
			<View class='shrink min-w-auto flex h-full'>
				<View class='relative flex min-w-0 flex-1 flex-col'>
					<Text class={cx('shrink sr-only')} role='header' accessibilityLevel={1}>
						{chatTitle.value}
					</Text>
					<ChatHeader />
					<If when={chatStore.parentChat}>
						<ShadBreadcrumb
							class='mx-auto w-full max-w-[50rem] px-4 pt-3'
							testID='subagent-breadcrumb'
							accessibilityLabel={store.getTranslation('subagents.breadcrumb')}
						>
							<ShadBreadcrumbList>
								<Text class='shrink min-w-auto'>{store.getTranslation('subagents.started_from')}</Text>
								<ShadBreadcrumbLink
									class='flex items-center gap-1 underline underline-offset-2'
									to={`/chats/${chatStore.parentChat.id}`}
									testID='subagent-back'
								>
									<ArrowLeft class='h-3.5 w-3.5' accessibilityElementsHidden />
									<Text>{chatStore.parentChat.title || store.getTranslation('chat.list.new_chat')}</Text>
								</ShadBreadcrumbLink>
								<ChevronRight class='h-3.5 w-3.5' accessibilityElementsHidden />
								<ShadBreadcrumbLink class='truncate'>
									<Text class='shrink truncate'>{chatStore.activeChat?.title || chatStore.activeChat?.subagent?.agent}</Text>
								</ShadBreadcrumbLink>
							</ShadBreadcrumbList>
						</ShadBreadcrumb>
					</If>
					<If when={chatStore.activeChat?.is_temporary}>
						<View class='shrink-0 px-4 max-md:mt-2'>
							<View
								class='mx-auto flex w-full max-w-3xl shrink-0 flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/10 px-3 py-2 text-xs text-foreground'
								testID='temporary-chat-banner'
							>
								<View class='shrink flex min-w-0 grow basis-64 items-center gap-2'>
									<EyeOff class='h-4 w-4 shrink-0 text-primary' accessibilityElementsHidden />
									<Text class='shrink min-w-auto'>{store.getTranslation('chat.temporary.banner', {time: temporaryTimeLeft.value})}</Text>
								</View>
								<View class='shrink min-w-auto ml-auto flex flex-wrap items-center justify-end gap-2'>
									<ShadButton
										class='h-7 text-xs'
										size='sm'
										variant='secondary'
										testID='save-temporary-chat'
										disabled={savingTemporary.value}
										onClick={handleSaveTemporary}
									>
										<BookmarkCheck class='mr-1 h-3.5 w-3.5' accessibilityElementsHidden />
										<Text class='shrink min-w-auto'>{store.getTranslation('chat.temporary.save')}</Text>
									</ShadButton>
									<ShadButton
										class='h-7 text-xs text-destructive hover:bg-destructive/10'
										size='sm'
										variant='ghost'
										testID='delete-temporary-chat'
										onClick={() => {
											showDeleteDialog.value = true;
										}}
									>
										<Trash2 class='mr-1 h-3.5 w-3.5' accessibilityElementsHidden />
										<Text class='shrink min-w-auto'>{store.getTranslation('chat.context_menu.delete')}</Text>
									</ShadButton>
								</View>
							</View>
						</View>
					</If>
					<If when={chatStore.activeChat}>
						<ChatDeleteDialog
							open={showDeleteDialog.value}
							onUpdateOpen={($value: any) => {
								showDeleteDialog.value = $value;
							}}
							chat={chatStore.activeChat}
						/>
					</If>
					<MessageList messages={chatStore.messages} loading={chatStore.messagesLoading} />
					<ChatComposer class='px-4 pb-2' onSend={handleSendMessage} />
				</View>
				<If when={teleported('chat-inspector')}>
					<View
						class='flex w-full shrink-0 flex-col bg-background max-lg:fixed max-lg:inset-0 max-lg:z-40 lg:w-[400px] lg:border-l lg:border-border/40'
						testID='chat-inspector'
						{...attributes({id: 'chat-inspector'})}
						accessibilityLabel={store.getTranslation('chat.activity.title')}
						web={{element: 'aside'}}
					>
						{teleported('chat-inspector')()}
					</View>
				</If>
			</View>
		</If>
	);
}
