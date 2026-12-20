import {defineUiComponent} from '../define';
import {asString, boundValue, formatValue} from '../values';

export default defineUiComponent({
	name: 'Input',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'type', 'placeholder', 'multiline'],
	selfClosing: true,
	prompt: '<Input bind="k" label="" type="text|number" />',
	toMarkdown: ({props, state}) => `- **${asString(props.label, asString(props.bind))}**: ${formatValue(boundValue(props, state) ?? '')}`,
});
