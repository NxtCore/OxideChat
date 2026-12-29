import {onUnmounted} from '../../lib/vue';
import {window, document} from '../../lib/browser';
import {View} from 'nsh';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {sendNewChat} from '../../../legacy/utils/composerDraft';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import ChatEmptyState from './ChatEmptyState';
import ChatHeader from './ChatHeader';
import {useChatStream} from '../../composables/useChatStream';
import {useRouter} from '../../lib/nuxt';
import type {ComponentProps} from '../../lib/vue';

export default function ChatView(props: ComponentProps) {
	const store = useMainStore();
	const chatStore = useChatStore();
	const workspaceStore = useWorkspaceStore();
	let mounted = true;
	onUnmounted(() => {
		mounted = false;
	});
	const {prepareTurn} = useChatStream();
	const router = useRouter();

	function handleSendMessage(starter?: string) {
		const animated = 'startViewTransition' in document && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		return sendNewChat(chatStore, {
			userId: store.auth.user?.id ?? '',
			workspace: () => workspaceStore.activeWorkspaceId,
			mounted: () => mounted,
			prepare: prepareTurn,
			showError: () => store.toast(store.getTranslation('chat.errors.create_failed'), {type: 'error'}),
			goHome: async () => {
				await router.push('/');
				return router.currentRoute.value.path === '/';
			},
			transition: start => animated ? (document as any).startViewTransition(start).updateCallbackDone : start(),
		}, starter);
	}

	return (
		<View class='shrink min-w-auto flex h-full flex-col'>
			<ChatHeader newChat />
			<ChatEmptyState onSend={handleSendMessage} />
		</View>
	);
}
