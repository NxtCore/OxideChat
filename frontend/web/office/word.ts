/// <reference types="office-js" />
import {MAX_CHARACTERS, outline, paragraphsOf, plainText, read, search, wholeCharacter} from './paragraphs';
import type {Paragraph} from './paragraphs';

/** How many paragraphs one request to Word asks for. */
const BATCH = 500;

export function part(text: string, offset: number) {
	const start = wholeCharacter(text, Math.min(Math.max(0, Math.trunc(offset) || 0), text.length));
	const end = wholeCharacter(text, start + MAX_CHARACTERS);
	return {text: text.slice(start, end), total_characters: text.length, ...(end < text.length ? {next_offset: end} : {})};
}

/** `text` still contains deleted words of tracked changes in Word on the web, the reviewed text does not. */
async function readSelection({offset}: {offset?: number}) {
	return Word.run(async context => {
		const text = context.document.getSelection().getReviewedText('Current');
		await context.sync();
		return part(plainText(text.value), offset ?? 0);
	});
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
		return paragraphsOf(
			items.map(({uniqueLocalId, styleBuiltIn, outlineLevel, tableNestingLevel}, index) => ({
				uniqueLocalId,
				styleBuiltIn,
				outlineLevel,
				tableNestingLevel,
				text: texts[index]!,
			}))
		);
	});
}

const TOOLS: Record<string, (args: any) => Promise<unknown>> = {
	word_read_selection: readSelection,
	word_read_outline: async args => outline(await readParagraphs(), args),
	word_read_document: async args => read(await readParagraphs(), args),
	word_search: async args => search(await readParagraphs(), args),
};

export async function runWordTool(name: string, args: any) {
	const tool = TOOLS[name];
	if (!tool) throw new Error(`This version of the add-in has no tool ${name}`);
	return tool(args ?? {});
}
