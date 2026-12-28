import {defineUiComponent} from '../define';
import {asString, boundValue} from '../values';

export default defineUiComponent({
	name: 'Switch',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'description'],
	selfClosing: true,
	prompt: '<Switch bind="k" label="" />',
	toMarkdown: ({props, state}) => `- [${boundValue(props, state) ? 'x' : ' '}] ${asString(props.label, asString(props.bind))}`,
});
