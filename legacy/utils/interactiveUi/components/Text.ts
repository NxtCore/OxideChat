import {defineUiComponent} from '../define';

export default defineUiComponent({
	name: 'Text',
	pack: 'core',
	group: 'layout',
	props: ['variant', 'size', 'bold'],
	prompt: '<Text variant="muted|success|warning">',
	toMarkdown: ({inline}) => inline(),
});
