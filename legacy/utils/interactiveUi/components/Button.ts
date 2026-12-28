import {defineUiComponent} from '../define';
import {asString} from '../values';

export default defineUiComponent({
	name: 'Button',
	pack: 'core',
	group: 'actions',
	props: ['label', 'variant', 'set', 'action', 'prompt', 'payload', 'disabled'],
	prompt: '<Button label="" set="k = expr" /> changes state locally, <Button label="" prompt="..." /> sends that text to you',
	toMarkdown: ({props, inline}) => {
		const label = asString(props.label) || inline();
		return label ? `[${label}]` : '';
	},
});
