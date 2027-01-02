/** About 5,000 tokens, which also fits local models with a short context. */
export const MAX_CHARACTERS = 20_000;
const MAX_MATCHES = 20;
const EXCERPT_CHARACTERS = 100;
/** What the ID and the field names of one paragraph take up in a result. */
const PARAGRAPH_OVERHEAD = 40;

/** A paragraph as Word gives it. */
export interface WordParagraph {
	uniqueLocalId: string;
	text: string;
	styleBuiltIn: string;
	outlineLevel: number;
	tableNestingLevel: number;
	placeholder?: boolean;
	/** The header, footer, note or text box it is in. */
	part?: string;
	/** The number of the table it is in, and its place there unless that is a table within a table. */
	table?: number;
	cell?: {row: number; cell: number};
	/** The number or bullet Word shows in front of it. */
	list?: {text: string; level: number};
}

/** A paragraph as the model sees it, or a table row, whose text has a `|` between the cells. */
export interface Paragraph {
	id: string;
	uniqueId: string;
	text: string;
	/** The heading level; text below headings has none. */
	level?: number;
	/** The number or bullet in front of it, and how deep it is in its list. */
	list?: string;
	list_level?: number;
	table?: number;
	/** It shows sample text of form fields that are still empty. */
	placeholder?: true;
	/** The header, footer, note or text box it is in. */
	in?: string;
}

/** The text as the reader sees it: Word ends paragraphs with a carriage return, breaks lines with a vertical tab, and has characters of its own for notes, comments and the end of a cell. */
export const plainText = (text: string) =>
	text
		.replace(/[\u0002\u0005\u0007]/g, '')
		.replace(/\r\n?|\v/g, '\n')
		.replace(/\n+$/, '');

/** The server refuses a text that starts or ends in the middle of an emoji. */
export const wholeCharacter = (text: string, index: number) => (/[\uDC00-\uDFFF]/.test(text[index] ?? '') ? index - 1 : index);

export const shortId = (uniqueId: string) => uniqueId.slice(0, 8).toLowerCase();

/** Word for Mac may still run a browser without `Map.groupBy`. */
export function groupBy<K, T>(items: T[], keyOf: (item: T) => K) {
	const groups = new Map<K, T[]>();
	for (const item of items) {
		const group = groups.get(keyOf(item));
		if (group) group.push(item);
		else groups.set(keyOf(item), [item]);
	}
	return groups;
}

/** Notes belong to the main text, in which they stand behind the paragraph that refers to them. */
const isNote = (part?: string) => !!part && /^(foot|end)note/.test(part);
/** The text a paragraph is in; sections and headings never reach into another one. */
export const textOf = (part?: string) => (isNote(part) ? undefined : part);

/** The paragraphs with text. Their IDs are shortened, since a model reads and repeats them, unless two start the same. */
export function paragraphsOf(all: WordParagraph[]): Paragraph[] {
	const used = new Map<string, number>();
	const short = ({uniqueLocalId}: WordParagraph) => shortId(uniqueLocalId);
	for (const paragraph of all) used.set(short(paragraph), (used.get(short(paragraph)) ?? 0) + 1);
	const levels = headingLevels(all);
	const rows = plainRows(all);
	const written = new Set<WordParagraph[]>();

	return all.flatMap((paragraph, index) => {
		const cells = rows.get(paragraph);
		if (cells && written.has(cells)) return [];
		if (cells) written.add(cells);
		const shown = cells?.[0] ?? paragraph;
		const text = cells ? rowText(cells) : isNote(paragraph.part) ? plainText(paragraph.text).trimStart() : plainText(paragraph.text);
		if (!text.trim()) return [];
		const uniqueId = shown.uniqueLocalId.toLowerCase();
		const level = cells ? undefined : levels[index];
		const list = cells ? undefined : paragraph.list;
		return [
			{
				id: used.get(short(shown)) === 1 ? short(shown) : uniqueId,
				uniqueId,
				text,
				...(level ? {level} : {}),
				...(list ? {list: marker(list.text)} : {}),
				...(list?.level ? {list_level: list.level + 1} : {}),
				...(paragraph.table ? {table: paragraph.table} : {}),
				...((cells ?? [paragraph]).some(({placeholder}) => placeholder) ? {placeholder: true as const} : {}),
				...(paragraph.part ? {in: paragraph.part} : {}),
			},
		];
	});
}

/**
 * The table rows that can be shown as one line, for each of their paragraphs: those with at most one filled paragraph in every cell.
 * Others, as in a table that only arranges the page, are shown paragraph by paragraph.
 */
export function plainRows(all: WordParagraph[]): Map<WordParagraph, WordParagraph[]> {
	const levels = new Map(headingLevels(all).map((level, index) => [all[index]!, level]));
	const rows = groupBy(
		all.filter(({cell}) => cell),
		({table, cell}) => `${table}/${cell!.row}`
	);
	return new Map(
		[...rows.values()].flatMap(row => {
			const filled = (cell: WordParagraph[]) => cell.filter(({text}) => plainText(text).trim());
			const cells = [...groupBy(row, ({cell}) => cell!.cell).values()];
			const isPlain = cells.every(
				cell => filled(cell).length < 2 && filled(cell).every(paragraph => !levels.get(paragraph) && !/[|\n]/.test(plainText(paragraph.text)))
			);
			if (cells.length < 2 || !isPlain) return [];
			const shown = cells.map(cell => filled(cell)[0] ?? cell[0]!);
			return row.map(paragraph => [paragraph, shown] as const);
		})
	);
}

export const rowText = (cells: WordParagraph[]) => cells.map(({text}) => plainText(text).trim()).join(' | ');

/** Word gives bullets as characters of a symbol font. */
export const marker = (text: string) => (/[\p{L}\p{N}]/u.test(text) ? text.trim() : '•');

/** The heading level of each paragraph, which only the main text and text boxes have. */
export function headingLevels(all: WordParagraph[]) {
	const outlined = isOutlined(all);
	return all.map(paragraph => (!paragraph.part || paragraph.part.startsWith('text box') ? headingLevel(paragraph, outlined) : undefined));
}

/** Text has an outline level as well, so levels only mean something when they differ within the document. */
export const isOutlined = (all: Pick<WordParagraph, 'outlineLevel'>[]) => new Set(all.map(({outlineLevel}) => outlineLevel)).size > 1;

export function headingLevel({styleBuiltIn, outlineLevel}: Pick<WordParagraph, 'styleBuiltIn' | 'outlineLevel'>, outlined: boolean) {
	const style = styleBuiltIn.match(/^Heading([1-9])$/)?.[1];
	if (style) return Number(style);
	return outlined && outlineLevel >= 1 && outlineLevel <= 9 ? outlineLevel : undefined;
}

export const noParagraph = (id: string) => `The document has no paragraph ${id} any more. Read the outline or search again for current IDs.`;

function indexOf(paragraphs: Paragraph[], id: string) {
	const wanted = id.trim().toLowerCase();
	const index = paragraphs.findIndex(paragraph => paragraph.id === wanted || paragraph.uniqueId === wanted);
	if (index < 0) throw new Error(noParagraph(id));
	return index;
}

/** As many paragraphs as one result holds, and the ID to go on with. */
function firstPart(paragraphs: Paragraph[]) {
	let size = 0;
	const end = paragraphs.findIndex(({text}, index) => (size += text.length + PARAGRAPH_OVERHEAD) > MAX_CHARACTERS && index > 0);
	const items = (end < 0 ? paragraphs : paragraphs.slice(0, end)).map(({uniqueId: _, text, ...paragraph}) => ({
		...paragraph,
		text: text.slice(0, wholeCharacter(text, MAX_CHARACTERS)),
		...(text.length > MAX_CHARACTERS ? {cut: true} : {}),
	}));
	return {items, ...(end < 0 ? {} : {next: paragraphs[end]!.id})};
}

export function outline(paragraphs: Paragraph[], {from}: {from?: string}) {
	const start = from ? indexOf(paragraphs, from) : 0;
	const {items, ...rest} = firstPart(paragraphs.slice(start).filter(({level}) => level));
	return {
		paragraphs: paragraphs.length,
		total_characters: paragraphs.reduce((total, {text}) => total + text.length, 0),
		headings: items,
		...rest,
	};
}

/** Reads on from a paragraph, or to the end of a section. A paragraph that is no heading stands for the rest of its section, as models often name one. */
export function read(paragraphs: Paragraph[], {section, from}: {section?: string; from?: string}) {
	let start = 0;
	let end = paragraphs.length;
	if (section) {
		start = indexOf(paragraphs, section);
		const {level, in: part} = paragraphs[start]!;
		const next = paragraphs.findIndex(
			(paragraph, index) => index > start && (textOf(paragraph.in) !== textOf(part) || (paragraph.level && paragraph.level <= (level ?? paragraph.level)))
		);
		if (next > 0) end = next;
	}
	if (from) {
		const index = indexOf(paragraphs, from);
		if (index < start || index >= end) throw new Error(`Paragraph ${from} is not in section ${section}.`);
		start = index;
	}
	const {items, ...rest} = firstPart(paragraphs.slice(start, end));
	return {paragraphs: items, ...rest};
}

/** Matches a word however Word typed it: with curly quotes, other dashes or soft hyphens. */
export function wordPattern(word: string) {
	const characters = [...word].map(character => {
		if (/['‘’‚‛]/.test(character)) return "['‘’‚‛]";
		if (/["“”„‟«»]/.test(character)) return '["“”„‟«»]';
		if (/[-‐‑–—]/.test(character)) return '[-‐‑–—]';
		return character.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
	});
	return characters.join('\u00AD?');
}

/** Whether these are the words for a list item by its number, such as 2.1 for "2.1." */
const isNumber = (list: string, words: string) => list !== '•' && list.replace(/[().]+$/, '') === words.replace(/[().,:]+$/, '');

function excerpt(text: string, match = text.match(/^/)!) {
	const start = wholeCharacter(text, Math.max(0, match.index! - EXCERPT_CHARACTERS));
	const end = wholeCharacter(text, Math.min(text.length, match.index! + match[0].length + EXCERPT_CHARACTERS));
	return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

export function search(paragraphs: Paragraph[], {query}: {query?: string}) {
	const typed = (query ?? '').replaceAll('\u00AD', '').split(/\s+/).filter(Boolean);
	const words = typed.map(wordPattern);
	if (!words.length) throw new Error('Give the words to search for as query.');
	const find = (patterns: string[], sources: string[]) => {
		const expressions = patterns.map(pattern => new RegExp(pattern, 'iu'));
		return paragraphs.flatMap((paragraph, index) => {
			const matches = expressions.map(expression => paragraph.text.match(expression));
			const isFound = matches.every((match, word) => match || (paragraph.list && isNumber(paragraph.list, sources[word]!)));
			return isFound ? [{paragraph, index, match: matches.find(Boolean)}] : [];
		});
	};
	const phrase = find([words.join('\\s+')], [typed.join(' ')]);
	const found = phrase.length ? phrase : find(words, typed);
	return {
		total: found.length,
		matches: found.slice(0, MAX_MATCHES).map(({paragraph, index, match}) => {
			const {uniqueId: _, text, ...rest} = paragraph;
			const heading = paragraphs.slice(0, index + 1).findLast(({level, in: part}) => level && part === textOf(paragraph.in));
			return {...rest, text: excerpt(text, match ?? undefined), ...(heading ? {section: {id: heading.id, text: heading.text}} : {})};
		}),
	};
}
