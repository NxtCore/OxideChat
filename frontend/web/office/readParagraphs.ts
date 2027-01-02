/// <reference types="office-js" />
import {emptyFields} from './fields';
import {shownText} from './ooxml';
import {groupBy} from './paragraphs';
import type {WordParagraph} from './paragraphs';
import {withParts} from './parts';
import type {TextPart} from './parts';

/** How many paragraphs one request to Word asks for. */
const BATCH = 500;
/** Word wraps the XML of each paragraph in a whole document, and Word on the web limits the size of an answer. */
const OOXML_BATCH = 20;

async function inBatches<T, R>(context: Word.RequestContext, items: T[], ask: (item: T) => R, size = BATCH): Promise<R[]> {
	const answers: R[] = [];
	for (let start = 0; start < items.length; start += size) {
		answers.push(...items.slice(start, start + size).map(ask));
		await context.sync();
	}
	return answers;
}

/** The paragraphs with empty form fields as they look on the page: to Word, their sample text is no text. */
async function readEmptyFields(context: Word.RequestContext, bodies: Word.Body[]) {
	const inFields = (await emptyFields(context, bodies)).map(({paragraphs}) => paragraphs);
	const paragraphs = [...new Map(inFields.flat().map(paragraph => [paragraph.uniqueLocalId, paragraph])).values()];
	const texts = await inBatches(context, paragraphs, paragraph => ({id: paragraph.uniqueLocalId, ooxml: paragraph.getOoxml()}), OOXML_BATCH);
	return new Map(texts.map(({id, ooxml}) => [id, shownText(ooxml.value)]));
}

/** The number or bullet of list items, and the row and cell of paragraphs in tables. Word is only asked about these. */
async function readStructure(context: Word.RequestContext, paragraphs: Word.Paragraph[]) {
	const inLists = paragraphs.filter(({isListItem}) => isListItem);
	const inTables = paragraphs.filter(({tableNestingLevel}) => tableNestingLevel === 1);
	const items = await inBatches(context, inLists, paragraph => paragraph.listItemOrNullObject.load('listString,level'));
	const cells = await inBatches(context, inTables, paragraph => paragraph.parentTableCellOrNullObject.load('rowIndex,cellIndex'));
	return {
		lists: new Map(inLists.map((paragraph, index) => [paragraph, items[index]!])),
		cells: new Map(inTables.map((paragraph, index) => [paragraph, cells[index]!])),
	};
}

/** Reads the reviewed text of each paragraph only in a document with tracked changes, since Word takes long for it. */
async function readAll(context: Word.RequestContext, parts: TextPart[]): Promise<WordParagraph[]> {
	const main: Omit<TextPart, 'name'> & {name?: string} = {body: context.document.body};
	const all = [main, ...parts].map(({name, body, reference}) => ({
		name,
		paragraphs: body.paragraphs.load('items/uniqueLocalId,items/text,items/styleBuiltIn,items/outlineLevel,items/tableNestingLevel,items/isListItem'),
		current: body.getReviewedText('Current'),
		original: body.getReviewedText('Original'),
		anchor: reference?.paragraphs.getFirst().load('uniqueLocalId'),
	}));
	await context.sync();

	/** A section without a header of its own shows the one before it, which Word then lists again. */
	const seen = new Set<string>();
	const items = all.flatMap(({name, paragraphs, anchor}) =>
		paragraphs.items.flatMap(paragraph => (seen.has(paragraph.uniqueLocalId) ? [] : (seen.add(paragraph.uniqueLocalId), [{paragraph, name, anchor}])))
	);
	const paragraphs = items.map(({paragraph}) => paragraph);
	const isReviewed = all.some(({current, original}) => current.value !== original.value);
	const reviewed = isReviewed ? await inBatches(context, paragraphs, paragraph => paragraph.getReviewedText('Current')) : undefined;
	const {lists, cells} = await readStructure(context, paragraphs);
	const fields = await readEmptyFields(
		context,
		[main, ...parts.filter(({reference}) => !reference)].map(({body}) => body)
	);

	let table = 0;
	const read = items.map(({paragraph, name, anchor}, index) => {
		const {uniqueLocalId, text, styleBuiltIn, outlineLevel, tableNestingLevel} = paragraph;
		if (tableNestingLevel && !(paragraphs[index - 1]?.tableNestingLevel && items[index - 1]!.name === name)) table++;
		const [list, cell] = [lists.get(paragraph), cells.get(paragraph)];
		const own: WordParagraph = {
			uniqueLocalId,
			styleBuiltIn,
			outlineLevel,
			tableNestingLevel,
			text: fields.get(uniqueLocalId) || (reviewed?.[index]!.value ?? text),
			placeholder: !!fields.get(uniqueLocalId),
			part: name,
			...(tableNestingLevel ? {table} : {}),
			...(cell && !cell.isNullObject ? {cell: {row: cell.rowIndex, cell: cell.cellIndex}} : {}),
			...(list && !list.isNullObject ? {list: {text: list.listString, level: list.level}} : {}),
		};
		return {paragraph: own, anchor: anchor?.uniqueLocalId};
	});
	return inReadingOrder(read);
}

/** Headers and footers first, each note behind the paragraph or table row that refers to it, and text boxes last. */
function inReadingOrder(all: {paragraph: WordParagraph; anchor?: string}[]) {
	const of = (pattern: RegExp) => all.filter(({paragraph: {part}}) => part && pattern.test(part)).map(({paragraph}) => paragraph);
	const main = all.filter(({paragraph: {part}}) => !part).map(({paragraph}) => paragraph);
	const waiting = groupBy(
		all.filter(({anchor}) => anchor),
		({anchor}) => anchor!
	);
	const isSameRow = (one: WordParagraph, other?: WordParagraph) => !!one.cell && one.table === other?.table && one.cell.row === other?.cell?.row;
	let notes: WordParagraph[] = [];
	const text = main.flatMap((paragraph, index) => {
		notes.push(...(waiting.get(paragraph.uniqueLocalId) ?? []).map(note => note.paragraph));
		if (isSameRow(paragraph, main[index + 1])) return [paragraph];
		const behind = notes;
		notes = [];
		return [paragraph, ...behind];
	});
	return [...of(/header|footer/), ...text, ...of(/text box/)];
}

/** All paragraphs, also those without text. `hasTextBoxes` tells whether Word could list the text boxes. */
export async function readParagraphs() {
	const {result, hasTextBoxes} = await withParts(readAll);
	return {paragraphs: result, hasTextBoxes};
}
