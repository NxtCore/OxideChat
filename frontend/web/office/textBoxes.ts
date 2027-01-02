/// <reference types="office-js" />
import {noParagraph, shortId} from './paragraphs';

const WITH_TEXT = ['TextBox', 'GeometricShape', 'Group'] as Word.ShapeType[];

/** Where a paragraph stands: in the text of the document, or in the text box with this number, from 1. */
export interface Place {
	uniqueId: string;
	textBox?: number;
}

/** The text boxes of the document, also those in a group, or nothing when this version of Word does not offer them. A shape without text is left out first: Word adds a text to it as soon as its body is asked for. */
export async function textBoxes(context: Word.RequestContext): Promise<Word.Body[] | undefined> {
	if (!Office.context.requirements.isSetSupported('WordApiDesktop', '1.2')) return undefined;
	const shapesOf = (all: Word.ShapeCollection) => all.getByTypes(WITH_TEXT).load('items/type');
	const top = shapesOf(context.document.body.shapes);
	await context.sync();
	const groups = top.items.filter(({type}) => type === 'Group').map(({shapeGroup}) => shapesOf(shapeGroup.shapes));
	if (groups.length) await context.sync();
	const shapes = [top, ...groups].flatMap(({items}) => items).filter(({type}) => type !== 'Group');
	const frames = shapes.map(({textFrame}) => textFrame.load('hasText'));
	if (frames.length) await context.sync();
	return shapes.filter((_, index) => frames[index]!.hasText).map(({body}) => body);
}

/** Finds paragraphs again. Those in text boxes are looked up in their box, as Word documents the search by ID only for the document. */
export async function findParagraphs(context: Word.RequestContext, places: Place[]): Promise<{paragraph: Word.Paragraph; body: Word.Body}[]> {
	const {document} = context;
	const inBoxes = new Map<string, {paragraph: Word.Paragraph; body: Word.Body}>();
	if (places.some(({textBox}) => textBox)) {
		const boxes = ((await textBoxes(context)) ?? []).map(body => ({body, paragraphs: body.paragraphs.load('items/uniqueLocalId')}));
		await context.sync();
		for (const {body, paragraphs} of boxes) for (const paragraph of paragraphs.items) inBoxes.set(paragraph.uniqueLocalId, {paragraph, body});
	}
	return places.map(({uniqueId, textBox}) => {
		if (!textBox) return {paragraph: document.getParagraphByUniqueLocalId(uniqueId), body: document.body};
		const found = inBoxes.get(uniqueId);
		if (!found) throw new Error(noParagraph(shortId(uniqueId)));
		return found;
	});
}
