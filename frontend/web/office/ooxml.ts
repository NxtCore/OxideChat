const BREAKS: Record<string, string> = {'w:tab': '\t', 'w:br': '\n', 'w:cr': '\n', 'w:noBreakHyphen': '-'};
/** Properties, deleted words of tracked changes, and text boxes, which are no part of the paragraph's text. */
const SKIPPED = new Set(['w:pPr', 'w:rPr', 'w:sdtPr', 'w:del', 'w:moveFrom', 'w:drawing', 'w:pict', 'mc:AlternateContent']);

function textOf(node: Element): string {
	if (SKIPPED.has(node.nodeName)) return '';
	if (node.nodeName === 'w:t') return node.textContent ?? '';
	const text = BREAKS[node.nodeName] ?? [...node.children].map(textOf).join('');
	return node.nodeName === 'w:p' ? `${text}\n` : text;
}

/** The text on the page, with the sample text of empty form fields, from what `getOoxml` returns. */
export function shownText(ooxml: string) {
	const body = new DOMParser().parseFromString(ooxml, 'text/xml').getElementsByTagName('w:body')[0];
	return body ? textOf(body).trimEnd() : '';
}
