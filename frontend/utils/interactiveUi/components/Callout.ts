import {defineUiComponent} from '../define';
import {asString} from '../values';

export default defineUiComponent({
	name: 'Callout',
	pack: 'core',
	group: 'layout',
	props: ['variant', 'title'],
	prompt: '<Callout variant="info|tip|warning|danger" title="">...</Callout>',
	toMarkdown: ({props, children}) => {
		const title = asString(props.title);
		const body = children();
		const lines: string[] = [];
		if (title) lines.push(`> **${title}**`);
		if (body) {
			if (title) lines.push('>');
			for (const line of body.split('\n')) {
				lines.push(line ? `> ${line}` : '>');
			}
		}
		return lines.join('\n');
	},
});
