import {View, Text, Scroll, platform} from 'nsh';
import {useEmit, unref, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadSidebarMenuButton, ShadButton, iconic} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {Image, Loader2, Plus, Search} from '../../lib/icons';
import ChatListItem from './ChatListItem';
import SubagentListItem from './SubagentListItem';
import type {Chat} from '../../../frontend/types/chat';
import {useChatStore} from '../../stores/chatStore';
import {useMainStore} from '../../stores';
import {computed} from '../../lib/vue';
import {useRouter} from '../../lib/nuxt';
import {useModKey} from '../../composables/useModKey';
import {useRoute} from '../../lib/nuxt';
import type {ComponentProps} from '../../lib/vue';

interface ChatGroup {
	label: string;
	chats: Chat[];
}

export default function ChatList(props: ComponentProps) {
	const emit = useEmit(props);

	const router = useRouter();

	const chatStore = useChatStore();
	const store = useMainStore();

	const actionClass = 'h-10 rounded-lg px-3 font-medium md:h-7.5 md:text-[13px]';
	const modKey = useModKey();
	const onImages = computed(() => useRoute().path.startsWith('/images'));

	const lineageId = computed(() => chatStore.parentChat?.id ?? chatStore.activeChat?.id ?? null);

	const groupedChats = computed((): ChatGroup[] => {
		const now = new Date();
		const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
		const yesterday = new Date(today.getTime() - 86400000);
		const weekAgo = new Date(today.getTime() - 7 * 86400000);
		const monthAgo = new Date(today.getTime() - 30 * 86400000);

		const groups: Record<string, Chat[]> = {
			Today: [],
			Yesterday: [],
			'Past 7 days': [],
			'Past 30 days': [],
			Older: [],
		};

		for (const chat of chatStore.recentChats) {
			const date = new Date(chat.updated_at);
			if (date >= today) {
				groups['Today']!.push(chat);
			} else if (date >= yesterday) {
				groups['Yesterday']!.push(chat);
			} else if (date >= weekAgo) {
				groups['Past 7 days']!.push(chat);
			} else if (date >= monthAgo) {
				groups['Past 30 days']!.push(chat);
			} else {
				groups['Older']!.push(chat);
			}
		}

		return Object.entries(groups)
			.filter(([_, chats]) => chats.length > 0)
			.map(([label, chats]) => ({label, chats}));
	});

	function selectChat(chat: Chat) {
		chatStore.clearChatUnread(chat.id);
		router.push(`/chats/${chat.id}`);
	}

	async function createNewChat() {
		router.push('/');
		chatStore.setActiveChat(null);
	}

	function loadMore() {
		chatStore.loadMoreChats();
	}

	return (
		<View class='shrink min-w-auto flex flex-col h-full'>
			<View class={iconic('shrink mx-2 mt-1 mb-3 flex flex-col gap-0.5 group-data-[collapsible=icon]:mx-0')}>
				<ShadSidebarMenuButton
					class={cx([actionClass, 'mb-0.5 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary'])}
					tooltip={store.getTranslation('chat.list.new_chat')}
					onClick={createNewChat}
				>
					<Plus class='size-4' accessibilityElementsHidden />
					<Text class={iconic('shrink truncate group-data-[collapsible=icon]:sr-only')}>{store.getTranslation('chat.list.new_chat')}</Text>
				</ShadSidebarMenuButton>
				<ShadSidebarMenuButton
					class={cx([actionClass, 'text-muted-foreground'])}
					tooltip={store.getTranslation('chat.list.search_chats')}
					testID='sidebar-search-trigger'
					onClick={() => {
						emit('open-search');
					}}
				>
					<Search class='size-4' accessibilityElementsHidden />
					<Text class={iconic('shrink truncate group-data-[collapsible=icon]:sr-only')}>{store.getTranslation('chat.list.search_chats')}</Text>
					<Text
						class={iconic(
							'shrink min-w-auto font-mono ml-auto hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] md:inline-block group-data-[collapsible=icon]:hidden'
						)}
					>
						{unref(modKey)}+K
					</Text>
				</ShadSidebarMenuButton>
				<If when={store.base?.images.available}>
					<ShadSidebarMenuButton
						class={cx([actionClass, onImages.value ? 'bg-muted text-foreground' : 'text-muted-foreground'])}
						asChild
						tooltip={store.getTranslation('images.title')}
					>
						<NuxtLink to='/images' testID='sidebar-images'>
							<Image class='size-4' accessibilityElementsHidden />
							<Text class={iconic('truncate group-data-[collapsible=icon]:sr-only')}>{store.getTranslation('images.title')}</Text>
						</NuxtLink>
					</ShadSidebarMenuButton>
				</If>
			</View>
			<Scroll
				keyboardShouldPersistTaps='handled'
				class={iconic('flex-1 group-data-[collapsible=icon]:hidden')}
				contentClass='block space-y-1 px-2'
				testID='chat-list-scroll'
				refreshing={chatStore.chatsRefreshing}
				onRefresh={platform.desktop ? undefined : () => chatStore.refreshChats()}
			>
				<If
					when={chatStore.chatsLoading && !chatStore.chatsRefreshing}
					else={
						<>
							<If when={chatStore.pinnedChats.length > 0}>
								<Text class='mb-2 px-2 text-xs font-medium text-muted-foreground'>{store.getTranslation('chat.list.pinned')}</Text>
								<Each of={each(chatStore.pinnedChats)} key={chat => chat.id}>
									{chat => (
										<>
											<ChatListItem chat={chat()} active={chat().id === chatStore.activeChat?.id} onSelect={selectChat} />
											<If when={chat().id === lineageId.value}>
												<Each of={each(chatStore.subagents)} key={agent => agent.id}>
													{agent => <SubagentListItem agent={agent()} active={agent().id === chatStore.activeChat?.id} />}
												</Each>
											</If>
										</>
									)}
								</Each>
							</If>
							<Each of={each(groupedChats.value)} key={(group, index) => group.label}>
								{(group, index) => (
									<>
										<Text
											class={cx('mb-2 px-2 text-xs font-medium text-muted-foreground', {'mt-4': index() > 0 || chatStore.pinnedChats.length > 0})}
										>
											{store.getTranslation('chat.list.' + group().label.replace(/\s+/g, '_').toLowerCase())}
										</Text>
										<Each of={each(group().chats)} key={chat => chat.id}>
											{chat => (
												<>
													<ChatListItem chat={chat()} active={chat().id === chatStore.activeChat?.id} onSelect={selectChat} />
													<If when={chat().id === lineageId.value}>
														<Each of={each(chatStore.subagents)} key={agent => agent.id}>
															{agent => <SubagentListItem agent={agent()} active={agent().id === chatStore.activeChat?.id} />}
														</Each>
													</If>
												</>
											)}
										</Each>
									</>
								)}
							</Each>
							<If when={chatStore.hasMoreChats}>
								<View class='block py-2 text-center'>
									<ShadButton
										class='w-full text-xs text-muted-foreground hover:text-foreground'
										variant='ghost'
										size='sm'
										testID='chat-list-load-more'
										disabled={chatStore.chatsLoadingMore || chatStore.chatsLoading}
										onClick={loadMore}
									>
										<If when={chatStore.chatsLoadingMore}>
											<Loader2 class='mr-2 h-3.5 w-3.5 animate-spin' />
										</If>
										<Text class='shrink min-w-auto'>
											{chatStore.chatsLoadingMore ? store.getTranslation('chat.list.loading_more') : store.getTranslation('chat.list.load_more')}
										</Text>
									</ShadButton>
								</View>
							</If>
						</>
					}
				>
					<Each of={each(5)} key={i => i}>
						{i => <View class='block mx-1 h-8 animate-pulse rounded-md bg-muted' />}
					</Each>
				</If>
			</Scroll>
		</View>
	);
}
