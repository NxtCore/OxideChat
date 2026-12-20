import {defineUiComponent} from '../define';
import {asNumber, asString} from '../values';

export default defineUiComponent({
	name: 'Progress',
	pack: 'core',
	group: 'layout',
	props: ['value', 'max', 'label', 'detail', 'variant'],
	selfClosing: true,
	prompt: '<Progress value={expr} max={100} label="" />',
	toMarkdown: ({props}) => {
		const max = Math.max(0.0001, asNumber(props.max, 100));
		const raw = asNumber(props.value, 0);
		const pct = Math.round(Math.min(100, Math.max(0, (raw / max) * 100)));
		const label = asString(props.label);
		const detail = asString(props.detail);
		const main = label ? `- **${label}**: ${pct}%` : `${pct}%`;
		return detail ? `${main} (${detail})` : main;
	},
});
