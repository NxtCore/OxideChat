import {View, Text} from 'nsh';
import {useEmit} from '../../lib/vue';
import {cx} from '../../lib/utils';
import {HtmlDiv} from '../../ui/html';
import {ShadButton, ShadTooltip, ShadTooltipTrigger, ShadTooltipContent} from '../../ui';
import {NuxtLink} from '../../lib/nuxt';
import {MessageSquare, Pin, GitBranch, MoreHorizontal, Loader2} from '../../lib/icons';
import ChatContextMenu from './ChatContextMenu';
import type {Chat} from '../../../legacy/types/chat';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {ref, computed} from '../../lib/vue';
import type {ComponentProps} from '../../lib/vue';

export default function ChatListItem(
	props: {
		chat: Chat;
		active: boolean;
	} & ComponentProps
) {
	const store = useMainStore();
	const chatStore = useChatStore();

	const emit = useEmit(props);

	const menuOpen = ref(false);
	const chatTitle = computed(() => props.chat.title || store.getTranslation('chat.list.new_chat'));
	const isStreaming = computed(() => chatStore.isChatStreaming(props.chat.id));
	const unread = computed(() => (props.active || isStreaming.value ? null : chatStore.unreadCompletion(props.chat.id)));

	return (
		<HtmlDiv
			class={cx(
				'shrink min-w-auto group/chat-item relative flex w-full items-center gap-1 rounded-lg pr-1 transition-colors',
				props.active ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground'
			)}
			data-active={props.active}
			onContextmenu={() => {
				menuOpen.value = true;
			}}
		>
			<ShadButton
				class='flex min-w-0 flex-1 items-center justify-start gap-3 rounded-lg px-3 py-2 text-sm hover:bg-transparent'
				variant='ghost'
				testID='sidebar-chat'
				onClick={() => {
					emit('select', props.chat);
				}}
			>
				<If
					when={isStreaming.value}
					else={
						<If when={props.chat.is_pinned} else={<MessageSquare class='h-4 w-4 shrink-0' accessibilityElementsHidden />}>
							<Pin class='h-3 w-3 shrink-0 text-primary' accessibilityElementsHidden />
						</If>
					}
				>
					<Loader2 class='h-4 w-4 shrink-0 animate-spin text-primary' testID='chat-streaming-indicator' accessibilityElementsHidden />
				</If>
				<Text class='flex-1 truncate text-left'>{chatTitle.value}</Text>
				<If when={unread.value}>
					<View
						class={cx('block h-2 w-2 shrink-0 rounded-full', unread.value === 'failed' ? 'bg-destructive' : 'bg-primary')}
						role='img'
						testID='chat-unread-indicator'
						accessibilityLabel={store.getTranslation(unread.value === 'failed' ? 'chat.list.failed_reply' : 'chat.list.unread_reply')}
					/>
				</If>
			</ShadButton>
			<If when={props.chat.branched_from_chat_id}>
				<ShadTooltip>
					<ShadTooltipTrigger asChild>
						<NuxtLink
							class='inline-flex size-6 min-h-6 min-w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
							to={`/chats/${props.chat.branched_from_chat_id}`}
							accessibilityLabel={store.getTranslation('chat.go_to_source_chat')}
						>
							<GitBranch class='h-3.5 w-3.5' accessibilityElementsHidden />
						</NuxtLink>
					</ShadTooltipTrigger>
					<ShadTooltipContent side='right'>
						<Text class='text-xs' web={{element: 'p'}}>
							{store.getTranslation('chat.go_to_source_chat')}
						</Text>
					</ShadTooltipContent>
				</ShadTooltip>
			</If>
			<ChatContextMenu
				open={menuOpen.value}
				onUpdateOpen={($value: any) => {
					menuOpen.value = $value;
				}}
				chat={props.chat}
				triggerSlot={() => (
					<ShadButton
						class={cx(
							'shrink-0 opacity-0 transition-opacity pointer-coarse:opacity-100 group-hover/chat-item:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100'
						)}
						variant='ghost'
						size='icon-xs'
						accessibilityLabel={store.getTranslation('chat.list.options_for', {title: chatTitle.value})}
					>
						<MoreHorizontal class='h-3.5 w-3.5' accessibilityElementsHidden />
					</ShadButton>
				)}
			/>
		</HtmlDiv>
	);
}
