const BREAKS: Record<string, string> = {'w:tab': '\t', 'w:br': '\n', 'w:cr': '\n', 'w:noBreakHyphen': '-'};
/** Properties, deleted words of tracked changes, and text boxes, which are no part of the paragraph's text. */
const SKIPPED = new Set(['w:pPr', 'w:rPr', 'w:sdtPr', 'w:del', 'w:moveFrom', 'w:drawing', 'w:pict', 'mc:AlternateContent']);

function textOf(node: Element): string {
	if (SKIPPED.has(node.nodeName)) return '';
	if (node.nodeName === 'w:t') return node.textContent ?? '';
	const text = BREAKS[node.nodeName] ?? [...node.children].map(textOf).join('');
	return node.nodeName === 'w:p' ? `${text}\n` : text;
}

const bodyOf = (ooxml: string) => new DOMParser().parseFromString(ooxml, 'text/xml').getElementsByTagName('w:body')[0];

/** What an empty line may consist of; anything else, such as a picture, a page break or a form field, is content. */
const BLANK = new Set(['w:body', 'w:p', 'w:r', 'w:bookmarkStart', 'w:bookmarkEnd', 'w:proofErr', 'w:lastRenderedPageBreak']);

/** Whether `getOoxml` returned nothing but an empty line. Word adds the layout of the page at the end of the body. */
export function isBlank(ooxml: string) {
	const isEmpty = (node: Element): boolean => {
		if (node.nodeName === 'w:pPr') return !node.getElementsByTagName('w:sectPr').length;
		if (node.nodeName === 'w:rPr' || (node.nodeName === 'w:sectPr' && node.parentNode?.nodeName === 'w:body')) return true;
		return BLANK.has(node.nodeName) && [...node.children].every(isEmpty);
	};
	const body = bodyOf(ooxml);
	return !!body && isEmpty(body);
}

/** The text in text boxes, which Word leaves out of the paragraphs of a document. It writes each box a second time for old versions of Word. */
export function textBoxText(ooxml: string) {
	const isCopy = (node: Node | null): boolean => !!node && (node.nodeName === 'mc:Fallback' || isCopy(node.parentNode));
	const boxes = [...new DOMParser().parseFromString(ooxml, 'text/xml').getElementsByTagName('w:txbxContent')];
	return boxes
		.filter(box => !isCopy(box))
		.map(box => textOf(box).trim())
		.filter(Boolean)
		.join('\n\n');
}

/** The text on the page, with the sample text of empty form fields, from what `getOoxml` returns. */
export function shownText(ooxml: string) {
	const body = bodyOf(ooxml);
	return body ? textOf(body).trimEnd() : '';
}
