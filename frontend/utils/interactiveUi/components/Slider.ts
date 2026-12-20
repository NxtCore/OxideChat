import {defineUiComponent} from '../define';
import {asString, boundValue} from '../values';

export default defineUiComponent({
	name: 'Slider',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'label', 'min', 'max', 'step', 'prefix', 'suffix'],
	selfClosing: true,
	prompt: '<Slider bind="k" label="" min={0} max={100} step={1} prefix="" suffix="" />',
	toMarkdown: ({props, state, format}) => {
		const label = asString(props.label, asString(props.bind));
		const value = boundValue(props, state) ?? props.min ?? 0;
		return `- **${label}**: ${asString(props.prefix)}${format(value)}${asString(props.suffix)}`;
	},
});
