import {mount, signal, Text, View} from 'nsh';
import {usePage} from '../lib/browser';
import {openPage} from '../lib/page';
import {createStores} from '../lib/pinia';
import {useMainStore} from '../stores';
import {useChatStore} from '../stores/chatStore';
import {useChatShortcuts} from '../composables/useChatShortcuts';
import {ShadInput, ShadTextarea} from '../ui';

usePage(await openPage());
createStores();
useMainStore().auth.isAuthenticated = true;
const chat = useChatStore();
chat.initialized = true;
chat.activeChat = {id: 'abc'} as typeof chat.activeChat;
chat.activeStreams.abc = {} as (typeof chat.activeStreams)[string];
const stops = signal(0);
chat.stop = async () => {
	stops.set(stops() + 1);
};

mount(() => {
	useChatShortcuts();
	return (
		<View>
			<ShadInput testID='other' />
			<ShadTextarea id='chat-composer-textarea' testID='composer' />
			<Text testID='stops'>{String(stops())}</Text>
		</View>
	);
});
