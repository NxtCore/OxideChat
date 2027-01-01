/// <reference types="office-js" />
import {editDocument} from './edit';
import {emptyFields, fieldTypes, isEmpty} from './fields';
import {shownText} from './ooxml';
import {MAX_CHARACTERS, outline, paragraphsOf, plainText, read, search, shortId, wholeCharacter} from './paragraphs';
import type {Paragraph} from './paragraphs';

/** How many paragraphs one request to Word asks for. */
const BATCH = 500;
/** Word wraps the XML of each paragraph in a whole document, and Word on the web limits the size of an answer. */
const OOXML_BATCH = 20;
const MAX_SELECTED_IDS = 20;
const NOTHING_SELECTED = 'Nothing is selected. Find the text with word_search or word_read_document instead of asking the user.';

export function part(text: string, offset: number) {
	const start = wholeCharacter(text, Math.min(Math.max(0, Math.trunc(offset) || 0), text.length));
	const end = wholeCharacter(text, start + MAX_CHARACTERS);
	return {text: text.slice(start, end), total_characters: text.length, ...(end < text.length ? {next_offset: end} : {})};
}

/** `text` still contains deleted words of tracked changes in Word on the web, the reviewed text does not. */
async function readSelection({offset}: {offset?: number}) {
	return Word.run(async context => {
		const selection = context.document.getSelection();
		const text = selection.getReviewedText('Current');
		const fields = selection.getContentControls(fieldTypes()).load('items/text,items/placeholderText');
		const around = selection.parentContentControlOrNullObject.load('text,placeholderText');
		const paragraphs = selection.paragraphs.load('items/uniqueLocalId,items/text');
		await context.sync();
		const ids = (items: Word.Paragraph[]) => ({paragraph_ids: items.slice(0, MAX_SELECTED_IDS).map(({uniqueLocalId}) => shortId(uniqueLocalId))});
		if (!fields.items.some(isEmpty) && (around.isNullObject || !isEmpty(around))) {
			const selected = part(plainText(text.value), offset ?? 0);
			return selected.total_characters ? {...selected, ...ids(paragraphs.items.filter(paragraph => paragraph.text.trim()))} : {...selected, note: NOTHING_SELECTED};
		}

		const ooxml = selection.getOoxml();
		await context.sync();
		return {...part(shownText(ooxml.value), offset ?? 0), ...ids(paragraphs.items), placeholder: true};
	});
}

/** The paragraphs with empty form fields as they look on the page: to Word, their sample text is no text. */
async function readEmptyFields(context: Word.RequestContext) {
	const inFields = (await emptyFields(context)).map(({paragraphs}) => paragraphs);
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
async function readParagraphs(): Promise<Paragraph[]> {
	return Word.run(async context => {
		const {body} = context.document;
		const {paragraphs} = body;
		paragraphs.load('items/uniqueLocalId,items/text,items/styleBuiltIn,items/outlineLevel,items/tableNestingLevel');
		const current = body.getReviewedText('Current');
		const original = body.getReviewedText('Original');
		await context.sync();

		const {items} = paragraphs;
		let texts = items.map(({text}) => text);
		if (current.value !== original.value) {
			texts = [];
			for (let start = 0; start < items.length; start += BATCH) {
				const reviewed = items.slice(start, start + BATCH).map(paragraph => paragraph.getReviewedText('Current'));
				await context.sync();
				texts.push(...reviewed.map(({value}) => value));
			}
		}
		const shown = await readEmptyFields(context);
		return paragraphsOf(
			items.map(({uniqueLocalId, styleBuiltIn, outlineLevel, tableNestingLevel}, index) => ({
				uniqueLocalId,
				styleBuiltIn,
				outlineLevel,
				tableNestingLevel,
				text: shown.get(uniqueLocalId) || texts[index]!,
				placeholder: !!shown.get(uniqueLocalId),
			}))
		);
	});
}

const TOOLS: Record<string, (args: any, isRunning: () => boolean) => Promise<unknown>> = {
	word_read_selection: readSelection,
	word_read_outline: async args => outline(await readParagraphs(), args),
	word_read_document: async args => read(await readParagraphs(), args),
	word_search: async args => search(await readParagraphs(), args),
	word_edit: editDocument,
};

export async function runWordTool(name: string, args: any, isRunning: () => boolean) {
	const tool = TOOLS[name];
	if (!tool) throw new Error(`This version of the add-in has no tool ${name}`);
	return tool(args ?? {}, isRunning);
}
