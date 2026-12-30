import {defineUiComponent} from '../define';
import {isTruthy} from '../values';

export default defineUiComponent({
	name: 'Show',
	pack: 'core',
	group: 'layout',
	props: ['when'],
	prompt: '<Show when={expr}>...</Show>',
	toMarkdown: ({props, children}) => (isTruthy(props.when) ? children() : ''),
});
