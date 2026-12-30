import {defineUiComponent} from '../define';
import {tableToMarkdown} from '../values';

export default defineUiComponent({
	name: 'Table',
	pack: 'core',
	group: 'data',
	props: ['columns', 'rows', 'sortable', 'searchable', 'caption'],
	selfClosing: true,
	prompt: '<Table columns={["Name", "Qty"]} rows={[["Apples", 5]]} sortable searchable />',
	toMarkdown: ({props, format}) => tableToMarkdown(props, format),
});
