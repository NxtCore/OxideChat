import {useMainStore} from '~/stores';
import type {ChatStyle} from '~/types/generated/ChatStyle';

export const CHAT_STYLES: ChatStyle[] = ['log', 'thread', 'inspector'];

/** How the user wants reasoning, tool calls and subagents to be shown. */
export function useChatStyle() {
	const store = useMainStore();
	return computed<ChatStyle>(() => store.preferences?.chat_style ?? 'log');
}

/** The run of work the side panel shows, see `ActivityInspector`. */
export const useInspectedActivity = () => useState<string | null>('chat-inspected-activity', () => null);
