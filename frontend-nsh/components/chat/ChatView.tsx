import {window, document} from '../../lib/browser';
import {View} from 'nsh';
import {useMainStore} from '../../stores';
import {useChatStore} from '../../stores/chatStore';
import {useWorkspaceStore} from '../../stores/workspaceStore';
import ChatEmptyState from './ChatEmptyState';
import {useChatStream} from '../../composables/useChatStream';
import {useRouter, useNuxtApp} from '../../lib/nuxt';
import type {ComponentProps} from '../../lib/vue';

export default function ChatView(props: ComponentProps) {
	const store = useMainStore();
	const chatStore = useChatStore();
	const workspaceStore = useWorkspaceStore();
	const {sendAndStream} = useChatStream();
	const router = useRouter();
	const nuxtApp = useNuxtApp();

	async function handleSendMessage(content: string, parts?: any[]) {
		let chatId = '';
		let stream: Promise<boolean> | undefined;
		const temporary = chatStore.draftTemporary;

		const start = async () => {
			const shown = new Promise(resolve => nuxtApp.hooks.hookOnce('page:finish', resolve));
			const chat = await chatStore.createChat({
				workspace_id: workspaceStore.activeWorkspaceId || undefined,
			});
			if (!chat) {
				chatStore.stageDraft(content, parts);
				store.toast(store.getTranslation('chat.errors.create_failed'), {type: 'error'});
				return;
			}
			chatId = chat.id;
			stream = sendAndStream(chatId, content, parts);
			await shown;
		};
		const animated = 'startViewTransition' in document && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		await (animated ? (document as any).startViewTransition(start).updateCallbackDone : start());
		if (!stream) return;

		const refused = await stream;
		if (refused && (await chatStore.discardIfEmpty(chatId))) {
			await router.push('/');
			chatStore.draftTemporary = temporary;
			chatStore.stageDraft(content, parts);
		}
	}

	return (
		<View class='shrink min-w-auto flex h-full flex-col'>
			<ChatEmptyState
				temporary={chatStore.draftTemporary}
				onUpdateTemporary={($value: any) => {
					chatStore.draftTemporary = $value;
				}}
				onSend={handleSendMessage}
			/>
		</View>
	);
}
