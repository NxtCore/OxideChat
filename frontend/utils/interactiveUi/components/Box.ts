import {defineUiComponent} from '../define';

export default defineUiComponent({
	name: 'Box',
	pack: 'core',
	group: 'layout',
	props: ['direction', 'gap', 'columns', 'wrap', 'align', 'justify', 'padded', 'bordered'],
	prompt: '<Box direction="row|column" columns={2} gap="sm|md|lg">',
});
