/// <reference types="office-js" />
import {editDocument} from './edit';
import {fieldTypes, isEmpty} from './fields';
import {shownText, textBoxText} from './ooxml';
import {MAX_CHARACTERS, outline, paragraphsOf, plainText, read, search, shortId, wholeCharacter} from './paragraphs';
import type {Paragraph} from './paragraphs';
import {readParagraphs} from './readParagraphs';
import {readReview, writeComment} from './review';

const MAX_SELECTED_IDS = 20;
/** Saying where the cursor is made a small model reword the text there and elsewhere (7 instead of 28 of 40 runs right). */
const NOTHING_SELECTED = 'Nothing is selected. Find the text with word_search or word_read_document instead of asking the user.';
const HOW_TO_WRITE =
	'To write there, use word_edit with its id, an empty old_text, and the whole text as new_text. Each line becomes a paragraph, lines that start with # a heading, and lines that start with - a bullet.';
const CURSOR_IN_EMPTY = `Nothing is selected. The cursor is in an empty paragraph, whose id is in cursor. ${HOW_TO_WRITE}`;
const EMPTY_DOCUMENT = `The document has no text yet. empty_paragraph is the ID of its empty paragraph. ${HOW_TO_WRITE}`;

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
			if (selected.total_characters) return {...selected, ...ids(paragraphs.items.filter(paragraph => paragraph.text.trim()))};
			const at = paragraphs.items[0];
			return at && !at.text.trim()
				? {...selected, cursor: {id: shortId(at.uniqueLocalId), text: ''}, note: CURSOR_IN_EMPTY}
				: {...selected, note: NOTHING_SELECTED};
		}

		const ooxml = selection.getOoxml();
		await context.sync();
		return {...part(shownText(ooxml.value), offset ?? 0), ...ids(paragraphs.items), placeholder: true};
	});
}

const TEXT_BOX_NOTE =
	'text_boxes is text in text boxes on the page. It is part of the document, but word_edit cannot change it. If the user wants something changed or removed there, tell them that it is in a text box, which you cannot change in this version of Word, and that they have to do it by hand.';

interface WholeDocument {
	paragraphs: Paragraph[];
	hasTextBoxes: boolean;
	/** Where to write in a document whose main text is empty. */
	empty?: string;
}

async function readDocument(): Promise<WholeDocument> {
	const {paragraphs, hasTextBoxes} = await readParagraphs();
	const main = paragraphs.filter(({part}) => !part);
	const isEmpty = main.every(({text}) => !plainText(text).trim());
	return {paragraphs: paragraphsOf(paragraphs), hasTextBoxes, ...(isEmpty && main[0] ? {empty: shortId(main[0].uniqueLocalId)} : {})};
}

/**
 * Adds the text of text boxes where Word does not list them, as on the web, or the model says that the document does not contain what the user sees on the page.
 * A long document is not checked: Word would have to return all of it, and its text is hardly ever in text boxes.
 */
async function withTextBoxes<T extends object>({paragraphs, hasTextBoxes, empty}: WholeDocument, result: T): Promise<T & {text_boxes?: string; note?: string}> {
	const space = MAX_CHARACTERS - paragraphs.reduce((total, {text}) => total + text.length, 0);
	const text = hasTextBoxes || space <= 0 ? '' : await textInBoxes();
	if (text) return {...result, text_boxes: text.slice(0, wholeCharacter(text, space)), note: TEXT_BOX_NOTE};
	return empty ? {...result, empty_paragraph: empty, note: EMPTY_DOCUMENT} : result;
}

const textInBoxes = () =>
	Word.run(async context => {
		const ooxml = context.document.body.getOoxml();
		await context.sync();
		return textBoxText(ooxml.value);
	}).catch(() => '');

const TOOLS: Record<string, (args: any, isRunning: () => boolean) => Promise<unknown>> = {
	word_read_selection: readSelection,
	word_read_outline: async args => {
		const all = await readDocument();
		return withTextBoxes(all, outline(all.paragraphs, args));
	},
	word_read_document: async args => {
		const all = await readDocument();
		const result = read(all.paragraphs, args);
		return args.section || args.from ? result : withTextBoxes(all, result);
	},
	word_search: async args => {
		const all = await readDocument();
		const result = search(all.paragraphs, args);
		return result.total ? result : withTextBoxes(all, result);
	},
	word_read_comments_and_changes: readReview,
	word_edit: editDocument,
	word_comment: writeComment,
};

export async function runWordTool(name: string, args: any, isRunning: () => boolean) {
	const tool = TOOLS[name];
	if (!tool) throw new Error(`This version of the add-in has no tool ${name}`);
	return tool(args ?? {}, isRunning);
}
