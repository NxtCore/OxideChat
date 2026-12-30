import {useMainStore} from '~/stores';
import type {ChatStyle} from '~/types/generated/ChatStyle';

export const CHAT_STYLES: ChatStyle[] = ['log', 'thread', 'inspector'];

export function useChatStyle() {
	const store = useMainStore();
	return computed<ChatStyle>(() => store.preferences?.chat_style ?? 'log');
}

export const useInspectedActivity = () => useState<string | null>('chat-inspected-activity', () => null);
