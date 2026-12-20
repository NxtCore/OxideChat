import {defineUiComponent} from '../define';
import {asString, formatValue} from '../values';

export default defineUiComponent({
	name: 'Metric',
	pack: 'core',
	group: 'layout',
	props: ['label', 'value', 'detail'],
	selfClosing: true,
	prompt: '<Metric label="" value={expr} detail="" />',
	toMarkdown: ({props}) => {
		const label = asString(props.label);
		const value = formatValue(props.value);
		const detail = asString(props.detail);
		const main = label ? `- **${label}**: ${value}` : value;
		return detail ? `${main} (${detail})` : main;
	},
});
