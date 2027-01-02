/// <reference types="office-js" />
import {noParagraph, shortId} from './paragraphs';

const WITH_TEXT = ['TextBox', 'GeometricShape', 'Group'] as Word.ShapeType[];

/** Where a paragraph stands: in the main text, or in the part of the document with this name. */
export interface Place {
	uniqueId: string;
	part?: string;
}

/** A text outside of the main text, which Word does not list with it. */
export interface TextPart {
	name: string;
	body: Word.Body;
	/** Where the main text refers to this footnote or endnote. */
	reference?: Word.Range;
}

const isSupported = (version: string) => Office.context.requirements.isSetSupported('WordApiDesktop', version);

/** The headers and footers with text. Those for the first or for even pages are left out where Word can tell that the document does not use them. */
async function headersAndFooters(context: Word.RequestContext): Promise<TextPart[]> {
	const sections = context.document.sections.load('items');
	await context.sync();
	const setups = isSupported('1.3') ? sections.items.map(({pageSetup}) => pageSetup.load('differentFirstPageHeaderFooter,oddAndEvenPagesHeaderFooter')) : [];
	if (setups.length) await context.sync();
	const all = sections.items.flatMap((section, index) => {
		const pages: [`${Word.HeaderFooterType}`, string][] = [['Primary', '']];
		if (setups[index]?.differentFirstPageHeaderFooter !== false) pages.push(['FirstPage', 'first page ']);
		if (setups[index]?.oddAndEvenPagesHeaderFooter !== false) pages.push(['EvenPages', 'even page ']);
		return pages.flatMap(([type, page]) => [
			{name: `${page}header`, body: section.getHeader(type).load('text')},
			{name: `${page}footer`, body: section.getFooter(type).load('text')},
		]);
	});
	await context.sync();
	return all.filter(({body}) => body.text.trim());
}

async function notes(context: Word.RequestContext): Promise<TextPart[]> {
	const {body} = context.document;
	const all = {footnote: body.footnotes.load('items/type'), endnote: body.endnotes.load('items/type')};
	await context.sync();
	return Object.entries(all).flatMap(([kind, {items}]) => items.map((note, index) => ({name: `${kind} ${index + 1}`, body: note.body, reference: note.reference})));
}

/** The text boxes, also those in a group. A shape without text is left out first: Word adds a text to it as soon as its body is asked for. */
async function textBoxes(context: Word.RequestContext): Promise<TextPart[]> {
	const shapesOf = (all: Word.ShapeCollection) => all.getByTypes(WITH_TEXT).load('items/type');
	const top = shapesOf(context.document.body.shapes);
	await context.sync();
	const groups = top.items.filter(({type}) => type === 'Group').map(({shapeGroup}) => shapesOf(shapeGroup.shapes));
	if (groups.length) await context.sync();
	const shapes = [top, ...groups].flatMap(({items}) => items).filter(({type}) => type !== 'Group');
	const frames = shapes.map(({textFrame}) => textFrame.load('hasText'));
	if (frames.length) await context.sync();
	return shapes.filter((_, index) => frames[index]!.hasText).map(({body}, index) => ({name: `text box ${index + 1}`, body}));
}

type Kind = (context: Word.RequestContext) => Promise<TextPart[]>;

async function partsOf(context: Word.RequestContext, kinds: Kind[]) {
	const parts: TextPart[] = [];
	for (const kind of kinds) parts.push(...(await kind(context)));
	return parts;
}

/** Runs with the main text and all others, or with fewer of them when this version of Word fails to list some. */
export async function withParts<T>(run: (context: Word.RequestContext, parts: TextPart[]) => Promise<T>): Promise<{result: T; hasTextBoxes: boolean}> {
	const attempts: Kind[][] = [[headersAndFooters, notes, textBoxes], [headersAndFooters, notes], []];
	for (const kinds of isSupported('1.2') ? attempts : attempts.slice(1)) {
		try {
			return {result: await Word.run(async context => run(context, await partsOf(context, kinds))), hasTextBoxes: kinds.includes(textBoxes)};
		} catch (error) {
			if (!kinds.length) throw error;
			console.warn('Parts of the document could not be read', error);
		}
	}
	throw new Error('The document could not be read.');
}

/** Finds paragraphs again. Those outside of the main text are looked up in their part, as Word documents the search by ID only for the document. */
export async function findParagraphs(context: Word.RequestContext, places: Place[]): Promise<{paragraph: Word.Paragraph; body: Word.Body}[]> {
	const {document} = context;
	const isIn = (pattern: RegExp) => places.some(({part}) => part && pattern.test(part));
	const kinds = [isIn(/header|footer/) && headersAndFooters, isIn(/note/) && notes, isIn(/text box/) && textBoxes].filter(kind => kind !== false);
	const outside = new Map<string, {paragraph: Word.Paragraph; body: Word.Body}>();
	if (kinds.length) {
		const all = (await partsOf(context, kinds)).map(({body}) => ({body, paragraphs: body.paragraphs.load('items/uniqueLocalId')}));
		await context.sync();
		for (const {body, paragraphs} of all) for (const paragraph of paragraphs.items) outside.set(paragraph.uniqueLocalId, {paragraph, body});
	}
	return places.map(({uniqueId, part}) => {
		if (!part) return {paragraph: document.getParagraphByUniqueLocalId(uniqueId), body: document.body};
		const found = outside.get(uniqueId);
		if (!found) throw new Error(noParagraph(shortId(uniqueId)));
		return found;
	});
}
