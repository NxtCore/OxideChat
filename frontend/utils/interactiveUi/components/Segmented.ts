import {defineUiComponent} from '../define';
import {asString, boundValue, formatValue, normalizeOptions} from '../values';

export default defineUiComponent({
	name: 'Segmented',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'options'],
	selfClosing: true,
	prompt: '<Segmented bind="k" label="" options={[{value: "a", label: "A"}]} />',
	toMarkdown: ({props, state}) => {
		const options = normalizeOptions(props.options);
		const current = boundValue(props, state);
		const currentStr = formatValue(current ?? '');
		const selected = options.find(opt => opt.value === currentStr)?.label ?? currentStr;
		return `- **${asString(props.label, asString(props.bind))}**: ${selected}`;
	},
});
