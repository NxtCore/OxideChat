import {defineUiComponent} from '../define';
import {asString} from '../values';

export default defineUiComponent({
	name: 'Card',
	pack: 'core',
	group: 'layout',
	props: ['title', 'description'],
	prompt: '<Card title="" description="">',
	toMarkdown: ({props, children}) => {
		const title = asString(props.title);
		const desc = asString(props.description);
		return [title ? `### ${title}` : '', desc, children()].filter(Boolean).join('\n\n');
	},
});
