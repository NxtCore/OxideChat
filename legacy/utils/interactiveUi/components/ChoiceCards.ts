import {defineUiComponent} from '../define';
import {asString, boundValue, formatValue, normalizeOptions} from '../values';

export default defineUiComponent({
	name: 'ChoiceCards',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'options', 'multi', 'columns'],
	selfClosing: true,
	prompt: '<ChoiceCards bind="k" label="" multi options={[{value: "a", label: "A", description: ""}]} />',
	toMarkdown: ({props, state}) => {
		const options = normalizeOptions(props.options);
		const labelByVal = new Map(options.map(opt => [opt.value, opt.label]));
		const raw = boundValue(props, state);
		const values = Array.isArray(raw) ? raw.map(v => formatValue(v)).filter(Boolean) : raw != null && raw !== '' ? [formatValue(raw)] : [];
		const joined = values.map(v => labelByVal.get(v) ?? v).join(', ');
		return `- **${asString(props.label, asString(props.bind))}**: ${joined}`;
	},
});
