import {defineUiComponent} from '../define';

export default defineUiComponent({
	name: 'Tabs',
	pack: 'core',
	group: 'layout',
	props: ['defaultValue', 'bind'],
	prompt: '<Tabs><Tab value="" label="">...</Tab></Tabs>',
});
