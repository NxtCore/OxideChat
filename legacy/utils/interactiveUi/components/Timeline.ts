import {defineUiComponent} from '../define';
import {asString} from '../values';

export default defineUiComponent({
	name: 'Timeline',
	pack: 'core',
	group: 'layout',
	props: ['title', 'numbered'],
	prompt: '<Timeline title=""><Step title="" description="" tone="default|info|success|warning|danger">...</Step></Timeline>',
	toMarkdown: ({props, children}) => {
		const title = asString(props.title);
		const body = children();
		return title ? `#### ${title}\n\n${body}`.trim() : body;
	},
});
