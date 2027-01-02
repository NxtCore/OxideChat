/// <reference types="office-js" />
import {editDocument} from './edit';
import {fieldTypes, isEmpty} from './fields';
import {shownText, textBoxText} from './ooxml';
import {MAX_CHARACTERS, outline, plainText, read, search, shortId, wholeCharacter} from './paragraphs';
import {readParagraphs} from './readParagraphs';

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

const TEXT_BOX_NOTE =
	'text_boxes is text in text boxes on the page. It is part of the document, but word_edit cannot change it. If the user wants something changed or removed there, tell them that it is in a text box, which you cannot change in this version of Word, and that they have to do it by hand.';

/**
 * Adds the text of text boxes where Word does not list them, as on the web, or the model says that the document does not contain what the user sees on the page.
 * A long document is not checked: Word would have to return all of it, and its text is hardly ever in text boxes.
 */
async function withTextBoxes<T extends object>(
	{paragraphs, hasTextBoxes}: Awaited<ReturnType<typeof readParagraphs>>,
	result: T
): Promise<T & {text_boxes?: string; note?: string}> {
	const space = MAX_CHARACTERS - paragraphs.reduce((total, {text}) => total + text.length, 0);
	if (hasTextBoxes || space <= 0) return result;
	const text = await Word.run(async context => {
		const ooxml = context.document.body.getOoxml();
		await context.sync();
		return textBoxText(ooxml.value);
	}).catch(() => '');
	return text ? {...result, text_boxes: text.slice(0, wholeCharacter(text, space)), note: TEXT_BOX_NOTE} : result;
}

const TOOLS: Record<string, (args: any, isRunning: () => boolean) => Promise<unknown>> = {
	word_read_selection: readSelection,
	word_read_outline: async args => {
		const all = await readParagraphs();
		return withTextBoxes(all, outline(all.paragraphs, args));
	},
	word_read_document: async args => {
		const all = await readParagraphs();
		const result = read(all.paragraphs, args);
		return args.section || args.from ? result : withTextBoxes(all, result);
	},
	word_search: async args => {
		const all = await readParagraphs();
		const result = search(all.paragraphs, args);
		return result.total ? result : withTextBoxes(all, result);
	},
	word_edit: editDocument,
};

export async function runWordTool(name: string, args: any, isRunning: () => boolean) {
	const tool = TOOLS[name];
	if (!tool) throw new Error(`This version of the add-in has no tool ${name}`);
	return tool(args ?? {}, isRunning);
}
