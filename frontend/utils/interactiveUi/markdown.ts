import {collectInitialState, resolveProps, splitInteractiveSegments, type UiElementNode, type UiNode} from './parser';
import {evaluateExpression} from './sandbox';
import {asNumber, asString} from './schema';

function formatVal(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'boolean') return value ? 'Yes' : 'No';
	if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
	if (typeof value === 'string') return value;
	if (Array.isArray(value)) return value.map(formatVal).join(', ');
	try {
		return JSON.stringify(value);
	} catch {
		return '';
	}
}

function escapeCell(value: string): string {
	return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

function renderInlineChildren(nodes: UiNode[], state: Record<string, unknown>): string {
	const parts: string[] = [];
	for (const node of nodes) {
		if (node.kind === 'text') {
			parts.push(node.text);
		} else if (node.kind === 'expr') {
			const res = evaluateExpression(node.source, state);
			if (res.ok && res.value != null) parts.push(formatVal(res.value));
		} else {
			const rendered = elementToMarkdown(node, state);
			if (rendered) parts.push(rendered);
		}
	}
	return parts.join('').replace(/\s+/g, ' ').trim();
}

function tableToMarkdown(props: Record<string, unknown>): string {
	const rawCols = Array.isArray(props.columns) ? props.columns : [];
	const rawRows = Array.isArray(props.rows) ? props.rows : [];
	if (rawCols.length === 0 && rawRows.length === 0) return '';

	const columns = rawCols.map((col, i) => {
		if (typeof col === 'string') return {key: col, label: col};
		if (col && typeof col === 'object') {
			const c = col as Record<string, unknown>;
			const key = asString(c.key, String(i));
			return {key, label: asString(c.label, key)};
		}
		return {key: String(i), label: String(i)};
	});

	if (columns.length === 0 && rawRows[0] && typeof rawRows[0] === 'object' && !Array.isArray(rawRows[0])) {
		for (const key of Object.keys(rawRows[0] as Record<string, unknown>)) {
			columns.push({key, label: key});
		}
	}

	if (columns.length === 0) return '';

	const header = `| ${columns.map(c => escapeCell(c.label)).join(' | ')} |`;
	const sep = `| ${columns.map(() => '---').join(' | ')} |`;
	const lines = [header, sep];

	for (const row of rawRows) {
		if (Array.isArray(row)) {
			lines.push(`| ${columns.map((_, i) => escapeCell(formatVal(row[i]))).join(' | ')} |`);
		} else if (row && typeof row === 'object') {
			const rec = row as Record<string, unknown>;
			lines.push(`| ${columns.map(c => escapeCell(formatVal(Object.hasOwn(rec, c.key) ? rec[c.key] : ''))).join(' | ')} |`);
		}
	}
	return lines.join('\n');
}

function chartToMarkdown(props: Record<string, unknown>): string {
	const data = Array.isArray(props.data) ? props.data : [];
	const title = asString(props.title);
	if (data.length === 0) return title ? `**${title}**` : '';

	const first = data[0];
	if (!first || typeof first !== 'object' || Array.isArray(first)) return title ? `**${title}**` : '';

	const keys = Object.keys(first as Record<string, unknown>);
	const xKey = asString(props.xKey, keys[0] ?? 'label');
	const yKeys = Array.isArray(props.yKeys)
		? props.yKeys.map(k => asString(k)).filter(Boolean)
		: keys.filter(k => k !== xKey);
	const columns = [xKey, ...yKeys];
	const table = tableToMarkdown({columns, rows: data});
	return title ? `**${title}**\n\n${table}` : table;
}

function elementToMarkdown(el: UiElementNode, state: Record<string, unknown>): string {
	const props = resolveProps(el.props, state);
	const childBlocks = () =>
		el.children
			.map(child => nodeToMarkdown(child, state))
			.map(s => s.trim())
			.filter(Boolean)
			.join('\n\n');

	switch (el.tag) {
		case 'State':
			return '';
		case 'UI':
		case 'Box':
		case 'Tabs':
		case 'Form':
			return childBlocks();
		case 'Tab': {
			const label = asString(props.label, asString(props.value));
			const body = childBlocks();
			return label ? `#### ${label}\n\n${body}`.trim() : body;
		}
		case 'Card': {
			const lines: string[] = [];
			const title = asString(props.title);
			const desc = asString(props.description);
			if (title) lines.push(`### ${title}`);
			if (desc) lines.push(desc);
			const body = childBlocks();
			if (body) lines.push(body);
			return lines.join('\n\n');
		}
		case 'Heading': {
			const level = Math.max(1, Math.min(4, Math.trunc(asNumber(props.level, 3))));
			const text = renderInlineChildren(el.children, state);
			return text ? `${'#'.repeat(level)} ${text}` : '';
		}
		case 'Text':
			return renderInlineChildren(el.children, state);
		case 'Badge': {
			const text = renderInlineChildren(el.children, state);
			return text ? `\`${text}\`` : '';
		}
		case 'Divider':
			return '---';
		case 'Metric': {
			const label = asString(props.label);
			const value = formatVal(props.value);
			const detail = asString(props.detail);
			const main = label ? `- **${label}**: ${value}` : value;
			return detail ? `${main} (${detail})` : main;
		}
		case 'Table':
			return tableToMarkdown(props);
		case 'Chart':
			return chartToMarkdown(props);
		case 'Slider': {
			const bind = asString(props.bind);
			const label = asString(props.label, bind);
			const prefix = asString(props.prefix);
			const suffix = asString(props.suffix);
			const val = bind && Object.hasOwn(state, bind) ? state[bind] : props.min ?? 0;
			return `- **${label}**: ${prefix}${formatVal(val)}${suffix}`;
		}
		case 'Checkbox': {
			const bind = asString(props.bind);
			const label = asString(props.label, bind);
			const checked = Boolean(bind && Object.hasOwn(state, bind) ? state[bind] : false);
			return `- [${checked ? 'x' : ' '}] ${label}`;
		}
		case 'Select':
		case 'Input': {
			const bind = asString(props.bind);
			const label = asString(props.label, bind);
			const val = bind && Object.hasOwn(state, bind) ? state[bind] : '';
			return `- **${label}**: ${formatVal(val)}`;
		}
		case 'Button': {
			const label = asString(props.label) || renderInlineChildren(el.children, state);
			return label ? `[${label}]` : '';
		}
	}
}

function nodeToMarkdown(node: UiNode, state: Record<string, unknown>): string {
	if (node.kind === 'text') return node.text.trim();
	if (node.kind === 'expr') {
		const res = evaluateExpression(node.source, state);
		return res.ok ? formatVal(res.value) : '';
	}
	return elementToMarkdown(node, state);
}

export function interactiveUiToMarkdown(content: string, savedState?: Record<string, unknown> | null): string {
	if (!content) return '';
	const segments = splitInteractiveSegments(content, false);
	if (segments.every(seg => seg.type === 'markdown')) {
		return content;
	}

	const allUiNodes = segments.flatMap(seg => (seg.type === 'ui' ? seg.nodes : []));
	const state: Record<string, unknown> = {
		...collectInitialState(allUiNodes),
		...(savedState && typeof savedState === 'object' ? savedState : {}),
	};

	const out: string[] = [];
	for (const seg of segments) {
		if (seg.type === 'markdown') {
			out.push(seg.content.trim());
		} else {
			const rendered = seg.nodes
				.map(node => nodeToMarkdown(node, state))
				.map(s => s.trim())
				.filter(Boolean)
				.join('\n\n');
			if (rendered) out.push(rendered);
		}
	}
	return out.filter(Boolean).join('\n\n');
}
