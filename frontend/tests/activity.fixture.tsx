import {mount, signal, Text, View} from 'nsh';
import {Marked} from 'marked';
import {native, usePage} from '../lib/browser';
import {createStores} from '../lib/pinia';
import {reactive} from '../lib/vue';
import {Markup} from '../ui/html';
import ChatMessageItem from '../components/chat/MessageItem';
import type {ChatMessage} from '../../legacy/types/chat';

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

const renders = signal(0);
let count = 0;
const lexer = Marked.prototype.lexer;
Marked.prototype.lexer = function (text, options) {
	if (text === 'A plain reply') renders.set(++count);
	return lexer.call(this, text, options);
};

function plainReply() {
	message.content = 'A plain reply';
	message.content_parts = [{type: 'text', text: message.content}];
}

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
		<Text onPress={() => message.content_parts?.push({type: 'text', text: 'Partial'})} testID='part'>Part</Text>
		<Text onPress={() => {
			const tail = message.content_parts?.at(-1);
			if (tail?.type === 'text') tail.text += ' reply';
		}} testID='append'>Append</Text>
		<Text testID='plain' onPress={plainReply}>Plain</Text>
		<Text testID='renders'>{String(renders())}</Text>
		<ChatMessageItem message={message} />
		<Markup class='prose' html={'<div>'.repeat(80) + 'Nested' + '</div>'.repeat(80)} />
	</View>
));
