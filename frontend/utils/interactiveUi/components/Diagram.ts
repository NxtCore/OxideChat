import {defineUiComponent} from '../define';
import {diagramToMarkdown} from '../diagram';

export default defineUiComponent({
	name: 'Diagram',
	pack: 'core',
	group: 'data',
	props: ['title', 'nodes', 'edges', 'height'],
	selfClosing: true,
	prompt: '<Diagram title="" nodes={[{id: "a", title: "Start"}]} edges={[{from: "a", to: "b", label: ""}]} />',
	toMarkdown: ({props}) => diagramToMarkdown(props),
});
