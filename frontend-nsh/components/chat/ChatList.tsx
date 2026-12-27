import {View, Text, Scroll} from 'nsh';
import {useEmit, unref, each} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {ShadButton} from '../../ui';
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
			<View class='shrink mx-2 mt-2 mb-3 flex flex-col gap-2'>
				<ShadButton
					class='flex items-center gap-2 rounded-lg bg-primary px-4 py-3 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90'
					onClick={createNewChat}
				>
					<Plus class='h-4 w-4' />
					<Text>{store.getTranslation('chat.list.new_chat')}</Text>
				</ShadButton>
				<ShadButton
					class='flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs text-muted-foreground hover:text-foreground'
					variant='outline'
					testID='sidebar-search-trigger'
					onClick={() => {
						emit('open-search');
					}}
				>
					<View class='flex items-center gap-2 truncate'>
						<Search class='h-3.5 w-3.5 shrink-0' />
						<Text class='shrink truncate'>{store.getTranslation('chat.list.search_chats')}</Text>
					</View>
					<Text class='font-mono hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] sm:inline-block'>{unref(modKey)}+K</Text>
				</ShadButton>
				<If when={store.base?.images.available}>
					<ShadButton
						class={cx('justify-start rounded-lg px-3', onImages.value ? 'bg-muted text-foreground' : 'text-muted-foreground')}
						asChild
						variant='ghost'
					>
						<NuxtLink to='/images' testID='sidebar-images'>
							<Image class='h-4 w-4' />
							<Text>{store.getTranslation('images.title')}</Text>
						</NuxtLink>
					</ShadButton>
				</If>
			</View>
			<Scroll class='flex-1' contentClass='block space-y-1 px-2'>
				<If
					when={chatStore.chatsLoading}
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
										disabled={chatStore.chatsLoadingMore}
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
