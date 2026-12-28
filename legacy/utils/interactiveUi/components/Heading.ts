import {defineUiComponent} from '../define';
import {asNumber} from '../values';

export default defineUiComponent({
	name: 'Heading',
	pack: 'core',
	group: 'layout',
	props: ['level'],
	prompt: '<Heading level={2}>',
	toMarkdown: ({props, inline}) => {
		const level = Math.max(1, Math.min(4, Math.trunc(asNumber(props.level, 3))));
		const text = inline();
		return text ? `${'#'.repeat(level)} ${text}` : '';
	},
});
