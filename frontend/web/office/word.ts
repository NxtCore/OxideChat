/// <reference types="office-js" />

/** About 5,000 tokens, which also fits local models with a short context. */
const MAX_CHARACTERS = 20_000;

/** The text as the reader sees it: Word ends paragraphs with a carriage return and breaks lines with a vertical tab. */
export const plainText = (text: string) => text.replace(/\r\n?|\v/g, '\n').replace(/\n+$/, '');

/** The server refuses a text that starts or ends in the middle of an emoji. */
const wholeCharacter = (text: string, index: number) => (/[\uDC00-\uDFFF]/.test(text[index] ?? '') ? index - 1 : index);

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

const TOOLS: Record<string, (args: any) => Promise<unknown>> = {
	word_read_selection: readSelection,
};

export async function runWordTool(name: string, args: any) {
	const tool = TOOLS[name];
	if (!tool) throw new Error(`This version of the add-in has no tool ${name}`);
	return tool(args ?? {});
}
