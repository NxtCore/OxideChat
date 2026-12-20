import {defineUiComponent} from '../define';
import {asString, boundValue, formatValue} from '../values';

export default defineUiComponent({
	name: 'Select',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'options', 'placeholder'],
	selfClosing: true,
	prompt: '<Select bind="k" label="" options={[{value: "a", label: "A"}]} />',
	toMarkdown: ({props, state}) => `- **${asString(props.label, asString(props.bind))}**: ${formatValue(boundValue(props, state) ?? '')}`,
});
