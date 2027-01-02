/// <reference types="office-js" />
import {emptyFields} from './fields';
import {shownText} from './ooxml';
import {paragraphsOf} from './paragraphs';
import type {Paragraph} from './paragraphs';
import {textBoxes} from './textBoxes';

/** How many paragraphs one request to Word asks for. */
const BATCH = 500;
/** Word wraps the XML of each paragraph in a whole document, and Word on the web limits the size of an answer. */
const OOXML_BATCH = 20;

/** The paragraphs with empty form fields as they look on the page: to Word, their sample text is no text. */
async function readEmptyFields(context: Word.RequestContext, bodies: Word.Body[]) {
	const inFields = (await emptyFields(context, bodies)).map(({paragraphs}) => paragraphs);
	const paragraphs = [...new Map(inFields.flat().map(paragraph => [paragraph.uniqueLocalId, paragraph])).values()];
	const texts = new Map<string, string>();
	for (let start = 0; start < paragraphs.length; start += OOXML_BATCH) {
		const batch = paragraphs.slice(start, start + OOXML_BATCH).map(paragraph => ({id: paragraph.uniqueLocalId, ooxml: paragraph.getOoxml()}));
		await context.sync();
		for (const {id, ooxml} of batch) texts.set(id, shownText(ooxml.value));
	}
	return texts;
}

/** Reads the reviewed text of each paragraph only in a document with tracked changes, since Word takes long for it. */
async function readBodies(context: Word.RequestContext, boxes: Word.Body[]): Promise<Paragraph[]> {
	const bodies = [context.document.body, ...boxes];
	const all = bodies.map(body => ({
		paragraphs: body.paragraphs.load('items/uniqueLocalId,items/text,items/styleBuiltIn,items/outlineLevel,items/tableNestingLevel'),
		current: body.getReviewedText('Current'),
		original: body.getReviewedText('Original'),
	}));
	await context.sync();

	const items = all.flatMap(({paragraphs}, textBox) => paragraphs.items.map(paragraph => ({paragraph, textBox})));
	let texts = items.map(({paragraph}) => paragraph.text);
	if (all.some(({current, original}) => current.value !== original.value)) {
		texts = [];
		for (let start = 0; start < items.length; start += BATCH) {
			const reviewed = items.slice(start, start + BATCH).map(({paragraph}) => paragraph.getReviewedText('Current'));
			await context.sync();
			texts.push(...reviewed.map(({value}) => value));
		}
	}
	const shown = await readEmptyFields(context, bodies);
	return paragraphsOf(
		items.map(({paragraph: {uniqueLocalId, styleBuiltIn, outlineLevel, tableNestingLevel}, textBox}, index) => ({
			uniqueLocalId,
			styleBuiltIn,
			outlineLevel,
			tableNestingLevel,
			textBox,
			text: shown.get(uniqueLocalId) || texts[index]!,
			placeholder: !!shown.get(uniqueLocalId),
		}))
	);
}

/** All paragraphs, those in text boxes last. `hasTextBoxes` tells whether Word could list these. */
export async function readParagraphs() {
	const all = await Word.run(async context => {
		const boxes = await textBoxes(context);
		return boxes && {paragraphs: await readBodies(context, boxes), hasTextBoxes: true};
	}).catch(error => console.warn('Text boxes could not be read', error));
	return all || {paragraphs: await Word.run(context => readBodies(context, [])), hasTextBoxes: false};
}
