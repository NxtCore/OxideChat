import {defineUiComponent} from '../define';
import {tableToMarkdown} from '../values';

export default defineUiComponent({
	name: 'Table',
	pack: 'core',
	group: 'data',
	props: ['columns', 'rows', 'sortable', 'caption'],
	selfClosing: true,
	prompt: '<Table columns={["Name", "Qty"]} rows={[["Apples", 5]]} />',
	toMarkdown: ({props}) => tableToMarkdown(props),
});
