import ChatView from '../components/chat/ChatView';
import {useChatStore} from '../stores/chatStore';
import type {ComponentProps} from '../lib/vue';

export const meta: any = {
	titleKey: 'chat.list.new_chat',
	titleFallback: 'New Chat',
};

export default function PagesIndex(props: ComponentProps) {
	const chatStore = useChatStore();

	if (chatStore.activeChat) chatStore.setActiveChat(null);

	return <ChatView />;
}
