import {defineUiComponent} from '../define';
import {asString, boundValue} from '../values';

export default defineUiComponent({
	name: 'Select',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'options', 'placeholder'],
	selfClosing: true,
	prompt: '<Select bind="k" label="" options={[{value: "a", label: "A"}]} />',
	toMarkdown: ({props, state, format}) => `- **${asString(props.label, asString(props.bind))}**: ${format(boundValue(props, state) ?? '')}`,
});
