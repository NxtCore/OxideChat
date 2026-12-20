import {defineUiComponent} from '../define';
import {asString} from '../values';

export default defineUiComponent({
	name: 'Step',
	pack: 'core',
	group: 'layout',
	props: ['title', 'description', 'tone', 'badge'],
	toMarkdown: ({props, children}) => {
		const title = asString(props.title);
		const badge = asString(props.badge);
		const description = asString(props.description);
		const body = children();
		const heading = title ? (badge ? `- **${title}** \`${badge}\`` : `- **${title}**`) : badge ? `- \`${badge}\`` : '';
		return [heading, description, body].filter(Boolean).join('\n\n');
	},
});
