import {onUnmounted} from '../../lib/vue';
import {window, document} from '../../lib/browser';
import {View} from 'nsh';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {sessionEpoch} from '../../../legacy/utils/inflight';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import ChatEmptyState from './ChatEmptyState';
import ChatHeader from './ChatHeader';
import {useChatStream} from '../../composables/useChatStream';
import {useRouter, useNuxtApp} from '../../lib/nuxt';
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
	const nuxtApp = useNuxtApp();

	async function handleSendMessage(content: string, parts?: any[]) {
		const myEpoch = sessionEpoch();
		let chatId = '';
		let stream: Promise<boolean> | undefined;
		const temporary = chatStore.draftTemporary;
		const send = prepareTurn(content, parts);
		const workspace = workspaceStore.activeWorkspaceId;
		const stillHere = () => mounted && workspace === workspaceStore.activeWorkspaceId;

		const start = async () => {
			if (myEpoch !== sessionEpoch() || !stillHere()) return;
			const shown = new Promise(resolve => nuxtApp.hooks.hookOnce('page:finish', resolve));
			const chat = await chatStore.createChat({workspace_id: workspace || undefined}, stillHere);
			if (myEpoch !== sessionEpoch()) return;
			if (!chat) {
				chatStore.stageDraft(content, parts, null);
				store.toast(store.getTranslation('chat.errors.create_failed'), {type: 'error'});
				return;
			}
			chatId = chat.id;
			stream = send(chatId);
			if (chatStore.activeChat?.id === chatId) await shown;
			if (myEpoch !== sessionEpoch()) return;
		};
		const animated = 'startViewTransition' in document && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		await (animated ? (document as any).startViewTransition(start).updateCallbackDone : start());
		if (myEpoch !== sessionEpoch() || !stream) return;

		const refused = await stream;
		if (myEpoch !== sessionEpoch() || !refused) return;
		const discarded = await chatStore.discardIfEmpty(chatId);
		if (myEpoch !== sessionEpoch() || !discarded) return;
		await router.push('/');
		if (myEpoch !== sessionEpoch() || router.currentRoute.value.path !== '/' || chatStore.activeChat) return;
		chatStore.draftTemporary = temporary;
		chatStore.stageDraft(content, parts, null);
	}

	return (
		<View class='shrink min-w-auto flex h-full flex-col'>
			<ChatHeader newChat />
			<ChatEmptyState onSend={handleSendMessage} />
		</View>
	);
}
