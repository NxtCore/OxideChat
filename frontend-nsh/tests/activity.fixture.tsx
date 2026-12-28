import {mount, Text, View} from 'nsh';
import {native, usePage} from '../lib/browser';
import {createStores} from '../lib/pinia';
import {reactive} from '../lib/vue';
import ChatMessageItem from '../components/chat/MessageItem';
import type {ChatMessage} from '../../frontend/types/chat';

if (native) usePage(await (await import('../lib/page')).openPage());
createStores();

const message = reactive({
	id: 'streaming-1',
	client_id: 'reply',
	created_at: new Date().toISOString(),
	role: 'assistant',
	content: '',
	reasoning_content: 'First thought',
	usage_details: {},
	cost_details: {},
	reasoning_details: {},
	tool_calls: [],
} as ChatMessage);

function afterTool() {
	message.tool_calls = [
		{tool_call_id: 'search', tool_name: 'search', input_args: '{}', output: 'ok', execution_ms: 10, error: null, tool_id: null, tool_function: null},
	];
	message.content_parts = [
		{type: 'tool_call', id: 'search', name: 'search', arguments: '{}'},
		{type: 'reasoning', text: 'Thought after tool'},
	];
}

mount(() => (
	<View class='p-4 text-base text-foreground'>
		<Text class='text-muted-foreground'>Muted</Text>
		<Text onPress={() => (message.reasoning_content += '\n\nSecond thought')} testID='paragraph'>
			Paragraph
		</Text>
		<Text onPress={() => (message.reasoning_content += ' more')} testID='more'>
			More
		</Text>
		<Text onPress={afterTool} testID='tool'>
			Tool
		</Text>
		<Text onPress={() => (message.content = 'Answer')} testID='answer'>
			Answer
		</Text>
		<Text onPress={() => (message.id = 'saved')} testID='finish'>
			Finish
		</Text>
		<ChatMessageItem message={message} />
	</View>
));
