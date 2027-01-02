/// <reference types="office-js" />
import {applyChanges, changes, droppedSentence, findText, indexesOf, maskFields, place as placed, withoutRepeated} from './changes';
import type {Placed} from './changes';
import {emptyFields} from './fields';
import {readLine, takesPlace, withItemsOnLines, withoutNumber, withoutTypedMark} from './lines';
import type {AddedLine} from './lines';
import {shownText} from './ooxml';
import {marker, MAX_CHARACTERS, plainText, shortId, wholeCharacter} from './paragraphs';
import {findParagraphs} from './parts';
import type {Place} from './parts';
import type {WordParagraph} from './paragraphs';
import {blocksOf} from './rows';

/** Word refuses to search for longer texts. */
const MAX_SEARCH = 255;
const NOT_FOUND =
	'Word cannot change this passage, which may hold a picture, a footnote or a field. Nothing was changed. Try again with a shorter old_text next to it, or tell the user to change it by hand.';
const HOLDS_MORE =
	'This passage holds a footnote or a picture, which would be removed with it. Nothing was changed. Change the words before and behind it with edits of their own, each with a short old_text.';

const LONGER_ITEM =
	'These words are now part of this list item. If the user asked for a new item, send another edit that has the added words as old_text and the same words behind a line break as new_text.';

export interface Edit {
	id: string;
	old_text: string;
	new_text: string;
}

interface Target {
	range: Word.Range;
	/** What `range` holds in front of and behind the change, when Word could only find whole words. */
	before: string;
	after: string;
}

/** Models write bold text as in the chat, and Word would show the asterisks. */
const withoutMarkdown = (next: string, text: string) => (text.includes('**') ? next : next.replace(/\*\*(\S|\S.*?\S)\*\*/g, '$1'));
export const sameWords = (one: string, other: string) => one.split(/\s+/).join(' ').trim() === other.split(/\s+/).join(' ').trim();
export const shown = (text: string) => text.slice(0, wholeCharacter(text, MAX_CHARACTERS));

const isBreak = /[^\S\n]*\n/;

/** Splits what an edit adds as paragraphs of their own from the text that stays in this one. */
function splitParagraphs(oldText: string, newText: string, isStart: boolean, isEnd: boolean) {
	const isMoved = isEnd && !isStart && newText.startsWith('\n') && !!newText.trim();
	if (oldText.includes('\n') || (!newText.trim().includes('\n') && !isMoved))
		return {text: newText.trim() ? newText.replace(/^\n+|\n+$/g, '') : newText, before: [], after: []};
	const lines = newText.split(isBreak).filter(line => line.trim());
	if (isMoved) return {text: '', before: [], after: lines};
	if (isStart && sameWords(lines.at(-1)!, oldText)) return {text: oldText, before: lines.slice(0, -1), after: []};
	if (isEnd) return {text: lines[0]!, before: [], after: lines.slice(1)};
	throw new Error(
		'new_text has several lines, and new paragraphs can only follow the end of a paragraph. Nothing was changed. Take the last words of the paragraph as old_text, and repeat them in new_text in front of the new lines.'
	);
}

/** Finds where the changes go. Deleted words of tracked changes are still there for Word, so only the reviewed text of a place tells whether it is the right one. */
async function findTargets(context: Word.RequestContext, paragraph: Word.Paragraph, text: string, places: Placed[]): Promise<Target[]> {
	const searches = places.map(({start, end}) => {
		const wanted = text.slice(start, end);
		if (wanted.length > MAX_SEARCH || /[\n\t^]/.test(wanted)) return undefined;
		return {wanted, found: paragraph.search(wanted, {matchCase: true}).load('items')};
	});
	await context.sync();
	const texts = searches.map(search => search?.found.items.map(range => range.getReviewedText('Current')));
	await context.sync();
	const targets = searches.map((search, index) => {
		if (!search) return undefined;
		const ranges = search.found.items.filter((_, item) => plainText(texts[index]![item]!.value) === search.wanted);
		const expected = indexesOf(text, search.wanted);
		const range = ranges.length === expected.length ? ranges[expected.indexOf(places[index]!.start)] : undefined;
		return range && {range, before: '', after: ''};
	});
	if (targets.every(target => target !== undefined)) return targets;

	const pieces = paragraph.getRange('Content').getTextRanges([' '], false).load('items');
	await context.sync();
	const reviewed = pieces.items.map(piece => piece.getReviewedText('Current'));
	await context.sync();
	const words = reviewed.map(({value}) => plainText(value));
	if (words.join('') !== text) throw new Error(NOT_FOUND);
	const spans = places.map(({start, end}) => coveringWords(words, start, end));
	const shared = spans.some(({last}, index) => index + 1 < spans.length && last >= spans[index + 1]!.first && !(targets[index] && targets[index + 1]));
	if (shared) throw new Error(NOT_FOUND);
	return targets.map((target, index) => {
		const {first, last, before, after} = spans[index]!;
		const from = pieces.items[first]!;
		const isLast = words.slice(last + 1).every(word => !word);
		return target ?? {range: isLast ? from.getRange('Start').expandTo(paragraph.getRange('End')) : from.expandTo(pieces.items[last]!), before, after};
	});
}

/** The words that hold a passage, and what they hold besides it. */
function coveringWords(words: string[], start: number, end: number) {
	let offset = 0;
	const starts = words.map(word => (offset += word.length) - word.length);
	const first = starts.findLastIndex((from, index) => from <= start && words[index]);
	const last = starts.findIndex((from, index) => from + words[index]!.length >= end && words[index]);
	return {first, last, before: words[first]!.slice(0, start - starts[first]!), after: words[last]!.slice(end - starts[last]!)};
}

function write({range, before, after}: Target, old: string, {text, at}: Placed) {
	const isExact = !before && !after;
	if (isExact && at !== 'Replace') range.insertText(text, at);
	else if (isExact && !text) range.delete();
	else range.insertText(before + (at === 'End' ? old + text : at === 'Start' ? text + old : text) + after, 'Replace');
}

/** Runs the writes as tracked changes and leaves the user's own setting as it was. */
export async function tracked(context: Word.RequestContext, writeAll: () => void) {
	const {document} = context;
	const wasOff = document.changeTrackingMode === 'Off';
	if (wasOff) document.changeTrackingMode = 'TrackAll';
	try {
		writeAll();
		if (wasOff) document.changeTrackingMode = 'Off';
		await context.sync();
	} catch (error) {
		if (wasOff) document.changeTrackingMode = 'Off';
		await context.sync().catch(() => {});
		throw error;
	}
}

/** Refuses to replace words together with a footnote or a picture between them, which Word's text does not show. */
async function checkContent(context: Word.RequestContext, targets: Target[], places: Placed[]) {
	const replaced = targets.filter(({before, after}, index) => places[index]!.at === 'Replace' || before || after);
	const held = replaced.flatMap(({range}) => [range.footnotes.load('items/type'), range.endnotes.load('items/type'), range.inlinePictures.load('items/width')]);
	if (held.length) await context.sync();
	if (held.some(({items}) => items.length)) throw new Error(HOLDS_MORE);
}

type Added = Word.Paragraph | Word.Table;
const isTable = (added: Added): added is Word.Table => 'addRows' in added;

/** Adds lines and tables in front of a paragraph or behind it. A new paragraph looks like the one it is added to, so after one with a style of its own the first look has to be set again. */
function addBlocks(paragraph: Word.Paragraph, blocks: (AddedLine | string[][])[], at: 'Before' | 'After', isStyled: boolean) {
	const added: Added[] = [];
	for (const block of blocks) {
		const beside = (at === 'After' && added.at(-1)) || paragraph;
		if (Array.isArray(block)) {
			added.push(beside.insertTable(block.length, block[0]!.length, at, block));
			isStyled = true;
			continue;
		}
		const next = beside.insertParagraph(block.text, at);
		if (block.style) next.styleBuiltIn = block.style as Word.BuiltInStyleName;
		else if (isStyled && at === 'After') next.style = paragraph.style;
		isStyled = !!block.style;
		added.push(next);
	}
	return added;
}

export interface EditedParagraph extends Place, Pick<WordParagraph, 'list' | 'table'> {
	/** The last item below this list item, behind which the next one goes. Otherwise it would take over the items below. */
	lastBelow?: string;
}

export interface Edited {
	uniqueId: string;
	/** The ID that `lastBelow` has now. */
	lastBelow?: string;
	text: string;
	/** The number of the list item, as it is now. */
	list?: string;
	added?: {id?: string; list?: string; text: string}[];
	problem?: string;
	/** The text of a removed table row, so that the model notices when it took the wrong one. */
	removed?: string;
	note?: string;
}

/** Makes one edit in one paragraph. An empty paragraph takes an edit without `old_text`. */
export async function applyEdit(place: EditedParagraph, {old_text, new_text}: Edit): Promise<Edited> {
	const {uniqueId, list} = place;
	return Word.run(async context => {
		context.document.load('changeTrackingMode');
		const [found] = await findParagraphs(context, [place]);
		const paragraph = found!.paragraph.load('styleBuiltIn,style,isLastParagraph');
		const reviewed = paragraph.getReviewedText('Current');
		const fields = (await emptyFields(context, [found!.body]))
			.filter(({paragraphs}) => paragraphs.some(({uniqueLocalId}) => uniqueLocalId === uniqueId))
			.map(({field}) => field);
		const ooxml = fields.length ? paragraph.getOoxml() : undefined;
		if (ooxml) await context.sync();
		const text = ooxml ? shownText(ooxml.value) : plainText(reviewed.value);
		const isBlank = !text.trim();
		if (isBlank && old_text?.trim()) throw new Error('This paragraph is empty. To write into it, leave old_text empty.');
		if (isBlank && !new_text?.trim()) throw new Error('This paragraph is empty already.');

		const old = (() => {
			if (isBlank) return {start: 0, end: 0, match: 'exact' as const};
			try {
				return findText(text, withoutNumber(old_text ?? '', list?.text, text));
			} catch (error) {
				throw new Error(`${(error as Error).message} The paragraph reads: ${shown(text)}`);
			}
		})();
		const marked = withItemsOnLines(withoutMarkdown(new_text ?? '', text), list?.text, text);
		const plain = withoutTypedMark(marked, list?.text, text);
		const typed = withoutRepeated(old.match === 'exact' ? plain : plain.trim(), old, text);
		const dropped = droppedSentence(text.slice(old.start, old.end), typed);
		if (dropped && !`${text.slice(0, old.start)}${text.slice(old.end)}`.includes(dropped)) {
			const changed = text.slice(old.start, old.end).replace(dropped, '').trim();
			throw new Error(
				`This would also delete the sentence: ${dropped} Nothing was changed. Send the edit again with only this as old_text: ${changed} If the user wants the other sentence gone, delete it with an edit of its own that has an empty new_text.`
			);
		}
		const split = splitParagraphs(text.slice(old.start, old.end), typed, old.start === 0, !text.slice(old.end).trim());
		const lines = typed.split(isBreak).filter(line => line.trim());
		const isTableFirst = isBlank && Array.isArray(blocksOf(lines)[0]);
		const added = isTableFirst
			? {text: '', before: [], after: lines}
			: takesPlace(split.after[0], list?.text, marked)
				? {...split, before: split.after, after: []}
				: split;
		const look = {isHeading: /^(Heading|Title|Subtitle)/.test(paragraph.styleBuiltIn), list: list?.text};
		const blocks = (lines: string[]) => blocksOf(lines).map(block => (typeof block === 'string' ? readLine(block, look) : block));
		const first = isBlank ? readLine(added.text, {...look, isHeading: false}) : undefined;
		const wanted = text.slice(0, old.start) + (first?.text ?? added.text) + text.slice(old.end);
		const isRemoved = !wanted.trim() && !added.after.length;

		const masked = maskFields(
			text,
			fields.map(field => field.placeholderText)
		);
		const all = isBlank ? [] : changes(masked.text, masked.mask(wanted), old.match);
		if (!isBlank && !all.length && !added.before.length && !added.after.length) throw new Error(`Nothing to change, the paragraph already reads: ${shown(text)}`);
		const result = first?.text ?? masked.unmask(applyChanges(masked.text, all));

		const inFields = all.filter(({start, end}) => [...masked.text.slice(start, end)].some(character => masked.fieldAt(character)));
		if (!isRemoved && inFields.some(({start, end, text}) => end - start > 1 || text.includes('\n'))) {
			const samples = fields.map(field => JSON.stringify(field.placeholderText)).join(', ');
			throw new Error(
				`This changes an empty form field together with the text around it. Nothing was changed. Use one edit for each field, with its whole sample text as old_text: ${samples}`
			);
		}
		const places = all.filter(change => !inFields.includes(change)).map(change => placed(masked.text, change));
		if (!isRemoved && places.some(target => !target || target.text.includes('\n'))) throw new Error(NOT_FOUND);
		const targets = isRemoved || !places.length ? [] : await findTargets(context, paragraph, masked.text, places as Placed[]);
		await checkContent(context, targets, places as Placed[]);

		const news = {before: blocks(added.before), after: blocks(added.after)};
		let before: Added[] = [];
		let after: Added[] = [];
		const below = place.lastBelow && news.after.length ? (await findParagraphs(context, [{...place, uniqueId: place.lastBelow}]))[0]!.paragraph : undefined;
		await tracked(context, () => {
			if (isRemoved) return place.table && paragraph.isLastParagraph ? paragraph.getRange('Content').delete() : paragraph.delete();
			if (first?.text) paragraph.insertText(first.text, 'Start');
			if (first?.style) paragraph.styleBuiltIn = first.style as Word.BuiltInStyleName;
			targets.forEach((_, index) => {
				const last = targets.length - 1 - index;
				const target = places[last]!;
				write(targets[last]!, masked.text.slice(target.start, target.end), target);
			});
			for (const {start, text: value} of inFields) {
				const field = fields[masked.fieldAt(masked.text[start])!.field]!;
				if (value) field.insertText(value, 'Replace');
				else field.delete(false);
			}
			before = addBlocks(paragraph, news.before, 'Before', false);
			after = addBlocks(below ?? paragraph, news.after, 'After', !!first?.style);
		});
		if (isRemoved) return {uniqueId, text: ''};

		const [next, previous] = [after[0], before.at(-1)];
		const neighbour = next
			? isTable(next)
				? next.getParagraphBefore()
				: next.getPrevious()
			: previous && (isTable(previous) ? previous.getParagraphAfter() : previous.getNext());
		const lastBelow = below && neighbour?.load('uniqueLocalId');
		const edited = (lastBelow ? undefined : neighbour) ?? (await findParagraphs(context, [place]))[0]!.paragraph;
		edited.load('uniqueLocalId');
		const current = fields.length ? edited.getOoxml() : edited.getReviewedText('Current');
		const written = [...before, ...after].map(item =>
			isTable(item) ? {table: item.load('values')} : {paragraph: item.load('uniqueLocalId'), text: item.getReviewedText('Current')}
		);
		await context.sync();
		const now = fields.length ? shownText(current.value) : plainText(current.value);
		/** Small models put a new item behind the text of the one before it. */
		const isLonger = !!list && !written.length && result.startsWith(text) && /^\s+\p{Lu}/u.test(result.slice(text.length)) && /[.!?]\s*$/.test(text);
		const isIndented = await indent(context, place, [...news.before, ...news.after], [...before, ...after]);
		const problems = [
			...(sameWords(now, result) ? [] : [`Word changed the text in another way than asked. Expected: ${shown(result)}`]),
			...(isIndented ? [] : ['The new list items are there, but Word could not put them on the right level. Tell the user.']),
		];
		const numbers = list ? [edited, ...before, ...after].map(item => (isTable(item) ? undefined : item.listItemOrNullObject.load('listString'))) : [];
		if (numbers.length) await context.sync();
		const numbered = (index: number) => (numbers[index] && !numbers[index].isNullObject ? {list: marker(numbers[index].listString)} : {});
		return {
			uniqueId: edited.uniqueLocalId,
			...numbered(0),
			...(lastBelow ? {lastBelow: lastBelow.uniqueLocalId} : {}),
			text: shown(place.part ? now.trimStart() : now),
			...(written.length
				? {
						added: written.map((item, index) =>
							item.table
								? {text: item.table.values.map(row => row.join(' | ')).join('\n')}
								: {id: shortId(item.paragraph.uniqueLocalId), ...numbered(index + 1), text: plainText(item.text.value)}
						),
					}
				: {}),
			...(problems.length ? {problem: problems.join(' ')} : {}),
			...(isLonger ? {note: LONGER_ITEM} : {}),
		};
	});
}

/** Sets the level of added list items when Word gives them another one. */
async function indent(context: Word.RequestContext, {list, lastBelow}: EditedParagraph, lines: (AddedLine | string[][])[], added: Added[]) {
	if (!list || !(lastBelow || lines.some(line => !Array.isArray(line) && line.isDeeper))) return true;
	const items = lines.flatMap((line, index) => (Array.isArray(line) ? [] : [{level: list.level + (line.isDeeper ? 1 : 0), paragraph: added[index] as Word.Paragraph}]));
	return tracked(context, () => items.forEach(({level, paragraph}) => (paragraph.listItem.level = level))).then(
		() => true,
		() => false
	);
}
