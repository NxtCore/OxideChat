import {mount, Text, View, signal, Keyboard} from 'nsh';
import {native, usePage} from '../lib/browser';
import {createStores} from '../lib/pinia';
import {useNuxtApp, useRoute} from '../lib/nuxt';
import {useMarkdown} from '../composables/useMarkdown';
import {Markup} from '../ui/html';
import {ShadSidebarProvider, ShadSidebarTrigger} from '../ui';
import AppSidebar from '../components/AppSidebar';
import {useChatStore} from '../stores/chatStore';
import {useWorkspaceStore} from '../stores/workspaceStore';
import ChatComposer from '../components/chat/ChatComposer';
import {useModelStore} from '../stores/modelStore';

if (native) usePage(await (await import('../lib/page')).openPage());
createStores();

const model = {id: 'mock', display_name: 'Probe', model_id: 'mock', capabilities: [], input_modalities: [], provider: {name: 'probe'}};
useModelStore().models = [model];
useModelStore().selectedModel = model;
const sent = signal('');

const dismissed = signal(0);
const dismiss = Keyboard.dismiss;
Keyboard.dismiss = () => {
	dismissed.set(dismissed() + 1);
	dismiss();
};

const chat = {id: 'abc', title: 'Original', updated_at: new Date().toISOString(), is_pinned: false};
useChatStore().chats = [chat];
useChatStore().chatCursor = {id: chat.id, pinned: false, updated_at: chat.updated_at};
useWorkspaceStore().activeWorkspaceId = 'xyz';
useNuxtApp().$customFetch = async (url: string, options: any) => {
	if (url.endsWith('presets') || url.endsWith('providers')) return [];
	if (url === '/api/v1/chats') {
		const {workspace_id, before_id} = options.query;
		return {items: before_id ? [] : [{...chat, title: 'Fetched ' + workspace_id}], has_more: false};
	}
	return {items: [model], has_more: false};
};

const {renderComplete} = useMarkdown();
const html = renderComplete('```html\n<p>html</p>\n```');

mount(() => (
	<ShadSidebarProvider class='h-full'>
		<AppSidebar />
		<View class='flex-1'>
			<ShadSidebarTrigger testID='drawer' />
			<Text>{useRoute().path}</Text>
			<Markup testID='code' html={html} />
			<ChatComposer onSend={(s: string) => sent.set(s)} />
			<Text>{sent()}</Text>
			<Text>{'dismissed ' + dismissed()}</Text>
		</View>
	</ShadSidebarProvider>
));
