import {defineUiComponent} from '../define';
import {asString} from '../values';

export default defineUiComponent({
	name: 'Accordion',
	pack: 'core',
	group: 'layout',
	props: ['title', 'defaultOpen', 'bind'],
	prompt: '<Accordion title="" defaultOpen={false}>...</Accordion>',
	toMarkdown: ({props, children}) => {
		const title = asString(props.title);
		const body = children();
		return title ? `#### ${title}\n\n${body}`.trim() : body;
	},
});
