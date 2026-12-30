import {defineUiComponent} from '../define';

export default defineUiComponent({
	name: 'Badge',
	pack: 'core',
	group: 'layout',
	props: ['variant'],
	prompt: '<Badge>',
	toMarkdown: ({inline}) => {
		const text = inline();
		return text ? `\`${text}\`` : '';
	},
});
