import {defineUiComponent} from '../define';

export default defineUiComponent({
	name: 'Form',
	pack: 'core',
	group: 'actions',
	props: ['action', 'submitLabel', 'resetLabel'],
	prompt: '<Form action="name" submitLabel="">...</Form> sends its inputs to you',
});
