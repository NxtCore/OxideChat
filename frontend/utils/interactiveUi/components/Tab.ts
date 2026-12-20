import {defineUiComponent} from '../define';
import {asString} from '../values';

export default defineUiComponent({
	name: 'Tab',
	pack: 'core',
	group: 'layout',
	props: ['value', 'label'],
	toMarkdown: ({props, children}) => {
		const label = asString(props.label, asString(props.value));
		const body = children();
		return label ? `#### ${label}\n\n${body}`.trim() : body;
	},
});
