import {defineUiComponent} from '../define';
import {asString, tableToMarkdown} from '../values';

export default defineUiComponent({
	name: 'Chart',
	pack: 'core',
	group: 'data',
	props: ['type', 'data', 'xKey', 'yKeys', 'title', 'unit'],
	selfClosing: true,
	prompt: '<Chart type="bar|stacked|line|area|horizontal|donut|pie" data={[{label: "2024", value: 3}]} unit="" />',
	toMarkdown: ({props}) => {
		const data = Array.isArray(props.data) ? props.data : [];
		const title = asString(props.title);
		const first = data[0];
		if (!first || typeof first !== 'object' || Array.isArray(first)) return title ? `**${title}**` : '';

		const keys = Object.keys(first as Record<string, unknown>);
		const xKey = asString(props.xKey, keys[0] ?? 'label');
		const yKeys = Array.isArray(props.yKeys) ? props.yKeys.map(k => asString(k)).filter(Boolean) : keys.filter(k => k !== xKey);
		const table = tableToMarkdown({columns: [xKey, ...yKeys], rows: data});
		return title ? `**${title}**\n\n${table}` : table;
	},
});
