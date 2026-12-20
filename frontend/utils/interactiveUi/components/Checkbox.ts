import {defineUiComponent} from '../define';
import {asString, boundValue} from '../values';

export default defineUiComponent({
	name: 'Checkbox',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'description'],
	selfClosing: true,
	prompt: '<Checkbox bind="k" label="" />',
	toMarkdown: ({props, state}) => `- [${boundValue(props, state) ? 'x' : ' '}] ${asString(props.label, asString(props.bind))}`,
});
