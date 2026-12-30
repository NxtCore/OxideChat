import {defineUiComponent} from '../define';
import {asString, boundValue} from '../values';

export default defineUiComponent({
	name: 'Checklist',
	pack: 'core',
	group: 'inputs',
	props: ['bind', 'title', 'items'],
	selfClosing: true,
	prompt: '<Checklist bind="done" title="" items={[{id: "a", label: "Step 1"}]} />',
	toMarkdown: ({props, state}) => {
		const rawItems = Array.isArray(props.items) ? props.items : [];
		const saved = boundValue(props, state);
		const checkedSet = new Set<string>(Array.isArray(saved) ? saved.map(v => asString(v)).filter(Boolean) : []);
		const checkedMap = saved && typeof saved === 'object' && !Array.isArray(saved) ? (saved as Record<string, unknown>) : null;
		const lines: string[] = [];
		const title = asString(props.title);
		if (title) lines.push(`#### ${title}`);
		const itemLines: string[] = [];
		rawItems.forEach((item, idx) => {
			let id = `item-${idx}`;
			let label = '';
			if (typeof item === 'string' || typeof item === 'number') {
				label = String(item);
			} else if (item && typeof item === 'object' && !Array.isArray(item)) {
				const rec = item as Record<string, unknown>;
				id = asString(rec.id, id);
				label = asString(rec.label) || asString(rec.title) || id;
			}
			if (!label) return;
			const done = checkedMap ? Boolean(checkedMap[id]) : checkedSet.has(id);
			itemLines.push(`- [${done ? 'x' : ' '}] ${label}`);
		});
		if (itemLines.length > 0) lines.push(itemLines.join('\n'));
		return lines.join('\n\n');
	},
});
