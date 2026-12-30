import {mount, signal, Text, View} from 'nsh';
import {createStreamingBlockCache, renderStreamingBlocks} from '../composables/useMarkdown';
import {usePage} from '../lib/browser';
import {openPage} from '../lib/page';
import {ensureShikiLanguage} from '../utils/shikiLoader';

const growing = signal('');
const ended = signal('');

usePage(await openPage());
await ensureShikiLanguage('typescript');
const cache = createStreamingBlockCache();
const html = (content: string) =>
	renderStreamingBlocks(content, cache, undefined, false)
		.map(block => block.html)
		.join('');
const block = '```ts\nconst answer = 42;\n';
const coloured = (text: string) => String(/style="[^"]*color/.test(text.slice(text.indexOf('<code'))));
growing.set(coloured(html(block)));
ended.set(coloured(html(`${block}\`\`\`\n\nDone.`)));

mount(() => (
	<View>
		<Text testID='growing'>{growing()}</Text>
		<Text testID='ended'>{ended()}</Text>
	</View>
));
