import {View, Text} from 'nsh';
import {Teleport} from '../../lib/teleport';
import {cx} from '../../lib/utils';
import {ShadButton} from '../../ui';
import {EyeOff} from '../../lib/icons';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useModelStore} from '../../stores/modelStore';
import {useMediaQuery} from '../../lib/vueuse';
import ChatSettingsMenu from './ChatSettingsMenu';
import {computed} from '../../lib/vue';
import {isArena} from '../../../frontend/utils/presets';
import type {ComponentProps} from '../../lib/vue';

export default function ChatChatHeader(props: {newChat?: boolean} & ComponentProps) {
	const store = useMainStore();
	const chatStore = useChatStore();
	const modelStore = useModelStore();
	const isMobile = useMediaQuery('(width < 48rem)');
	const arena = computed(() => isArena(modelStore.selectedModel?.preset));

	return (
		<If when={store.auth.isAuthenticated}>
			<Teleport to='mobile-header-actions' disabled={!isMobile.value}>
				<If when={props.newChat || !arena.value}>
					<View class={cx('shrink min-w-auto flex shrink-0 items-center justify-end gap-1 md:px-3 md:py-2', props.class)} testID='chat-header'>
						<If when={props.newChat}>
							<ShadButton
								class={cx(
									'rounded-full',
									chatStore.draftTemporary ? 'bg-primary/10 text-primary hover:bg-primary/10 hover:text-primary' : 'text-muted-foreground'
								)}
								variant='ghost'
								size='sm'
								testID='temporary-chat-toggle'
								accessibilityLabel={store.getTranslation('chat.temporary.toggle')}
								accessibilityHint={store.getTranslation('chat.temporary.toggle')}
								onClick={() => {
									chatStore.draftTemporary = !chatStore.draftTemporary;
								}}
								accessibilityState={{pressed: chatStore.draftTemporary}}
							>
								<EyeOff accessibilityElementsHidden />
								<Text class='shrink min-w-auto hidden text-xs sm:inline'>{store.getTranslation('chat.temporary.toggle')}</Text>
							</ShadButton>
						</If>
						<If when={!arena.value}>
							<Each of={[chatStore.activeChat?.id ?? '']} key={id => id}>
								{() => <ChatSettingsMenu />}
							</Each>
						</If>
					</View>
				</If>
			</Teleport>
		</If>
	);
}
