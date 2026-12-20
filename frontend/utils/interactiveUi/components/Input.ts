import {defineUiComponent} from '../define';
import {asString, boundValue} from '../values';

export default defineUiComponent({
	name: 'Input',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'type', 'placeholder', 'multiline'],
	selfClosing: true,
	prompt: '<Input bind="k" label="" type="text|number" />',
	toMarkdown: ({props, state, format}) => `- **${asString(props.label, asString(props.bind))}**: ${format(boundValue(props, state) ?? '')}`,
});
