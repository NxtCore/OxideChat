/// <reference types="office-js" />
import {applyChanges, changes, droppedSentence, findText, indexesOf, maskFields, place as placed, withoutRepeated} from './changes';
import type {Placed} from './changes';
import {emptyFields} from './fields';
import {isBlank, shownText, textBoxText} from './ooxml';
import {headingLevel, isOutlined, MAX_CHARACTERS, noParagraph, plainText, shortId, wholeCharacter} from './paragraphs';
import {findParagraphs, textBoxes} from './textBoxes';
import type {Place} from './textBoxes';

/** Word refuses to search for longer texts. */
const MAX_SEARCH = 255;
/** The server waits two minutes for an answer, and an edit made after that would surprise the user. */
const TIME_LIMIT = 90_000;
const NOT_FOUND =
	'Word cannot change this passage, which may hold a picture, a footnote or a field. Nothing was changed. Try again with a shorter old_text next to it, or tell the user to change it by hand.';

interface Edit {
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

/** Small models sometimes leave out the list around a single edit, or send it as text. */
function editsOf(args: any): Edit[] {
	const edits = typeof args.edits === 'string' ? JSON.parse(args.edits) : (args.edits ?? (args.id ? args : []));
	const list = Array.isArray(edits) ? edits : [edits];
	if (!list.length) throw new Error('Give at least one edit with id, old_text and new_text.');
	return list;
}

/** Models write bold text as in the chat, and Word would show the asterisks. */
const withoutMarkdown = (next: string, text: string) => (text.includes('**') ? next : next.replace(/\*\*(\S|\S.*?\S)\*\*/g, '$1'));
const withoutMark = (text: string) => text.replace(/\r$/, '');
const sameWords = (one: string, other: string) => one.split(/\s+/).join(' ').trim() === other.split(/\s+/).join(' ').trim();
const shown = (text: string) => text.slice(0, wholeCharacter(text, MAX_CHARACTERS));

/** Splits what an edit adds as paragraphs of their own from the text that stays in this one. */
function splitParagraphs(oldText: string, newText: string, isStart: boolean, isEnd: boolean) {
	if (oldText.includes('\n') || !newText.trim().includes('\n')) return {text: newText.trim() ? newText.replace(/^\n+|\n+$/g, '') : newText, before: [], after: []};
	const lines = newText.split(/\s*\n\s*/).filter(Boolean);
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
		const ranges = search.found.items.filter((_, item) => withoutMark(texts[index]![item]!.value) === search.wanted);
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
async function tracked(context: Word.RequestContext, writeAll: () => void) {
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

async function applyEdit(place: Place, {old_text, new_text}: Edit) {
	const {uniqueId} = place;
	return Word.run(async context => {
		context.document.load('changeTrackingMode');
		const [found] = await findParagraphs(context, [place]);
		const paragraph = found!.paragraph.load('styleBuiltIn');
		const reviewed = paragraph.getReviewedText('Current');
		const fields = (await emptyFields(context, [found!.body]))
			.filter(({paragraphs}) => paragraphs.some(({uniqueLocalId}) => uniqueLocalId === uniqueId))
			.map(({field}) => field);
		const ooxml = fields.length ? paragraph.getOoxml() : undefined;
		if (ooxml) await context.sync();
		const text = ooxml ? shownText(ooxml.value) : plainText(reviewed.value);

		const old = (() => {
			try {
				return findText(text, old_text ?? '');
			} catch (error) {
				throw new Error(`${(error as Error).message} The paragraph reads: ${shown(text)}`);
			}
		})();
		const plain = withoutMarkdown(new_text ?? '', text);
		const typed = withoutRepeated(old.match === 'exact' ? plain : plain.trim(), old, text);
		const dropped = droppedSentence(text.slice(old.start, old.end), typed);
		if (dropped && !`${text.slice(0, old.start)}${text.slice(old.end)}`.includes(dropped)) {
			const changed = text.slice(old.start, old.end).replace(dropped, '').trim();
			throw new Error(
				`This would also delete the sentence: ${dropped} Nothing was changed. Send the edit again with only this as old_text: ${changed} If the user wants the other sentence gone, delete it with an edit of its own that has an empty new_text.`
			);
		}
		const added = splitParagraphs(text.slice(old.start, old.end), typed, old.start === 0, !text.slice(old.end).trim());
		const wanted = text.slice(0, old.start) + added.text + text.slice(old.end);
		const isRemoved = !wanted.trim() && !added.after.length;

		const masked = maskFields(
			text,
			fields.map(field => field.placeholderText)
		);
		const all = changes(masked.text, masked.mask(wanted), old.match);
		if (!all.length && !added.before.length && !added.after.length) throw new Error(`Nothing to change, the paragraph already reads: ${shown(text)}`);
		const result = masked.unmask(applyChanges(masked.text, all));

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

		const before: Word.Paragraph[] = [];
		const after: Word.Paragraph[] = [];
		const isHeading = /^(Heading|Title|Subtitle)/.test(paragraph.styleBuiltIn);
		await tracked(context, () => {
			if (isRemoved) return paragraph.delete();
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
			for (const line of added.before) before.push(paragraph.insertParagraph(line, 'Before'));
			for (const line of added.after) after.push((after.at(-1) ?? paragraph).insertParagraph(line, 'After'));
			if (isHeading) for (const next of [...before, ...after]) next.styleBuiltIn = 'Normal';
		});
		if (isRemoved) return {uniqueId, text: ''};

		const edited = after[0]?.getPrevious() ?? before.at(-1)?.getNext() ?? (await findParagraphs(context, [place]))[0]!.paragraph;
		edited.load('uniqueLocalId');
		const current = fields.length ? edited.getOoxml() : edited.getReviewedText('Current');
		const news = [...before, ...after].map(next => ({next: next.load('uniqueLocalId'), text: next.getReviewedText('Current')}));
		await context.sync();
		const now = fields.length ? shownText(current.value) : plainText(current.value);
		return {
			uniqueId: edited.uniqueLocalId,
			text: shown(now),
			...(news.length ? {added: news.map(({next, text: {value}}) => ({id: shortId(next.uniqueLocalId), text: plainText(value)}))} : {}),
			...(sameWords(now, result) ? {} : {problem: `Word changed the text in another way than asked. Expected: ${shown(result)}`}),
		};
	});
}

interface Line extends Place {
	/** Has no text and stands outside of tables. It may still hold a picture or an empty form field. */
	isEmpty: boolean;
	isInTable: boolean;
	level?: number;
}

async function readLines(): Promise<Line[]> {
	const linesOf = async (context: Word.RequestContext, boxes: Word.Body[]) => {
		const all = [context.document.body, ...boxes].map(body =>
			body.paragraphs.load('items/uniqueLocalId,items/text,items/styleBuiltIn,items/outlineLevel,items/tableNestingLevel')
		);
		await context.sync();
		const outlined = isOutlined(all.flatMap(({items}) => items));
		return all.flatMap(({items}, textBox) =>
			items.map(paragraph => ({
				uniqueId: paragraph.uniqueLocalId,
				textBox,
				isEmpty: !paragraph.text.trim() && !paragraph.tableNestingLevel,
				isInTable: paragraph.tableNestingLevel > 0,
				level: headingLevel(paragraph, outlined),
			}))
		);
	};
	const all = await Word.run(async context => linesOf(context, (await textBoxes(context)) ?? [])).catch(error => console.warn('Text boxes could not be read', error));
	return all ?? Word.run(context => linesOf(context, []));
}

/** The empty lines that removed paragraphs leave behind: those between them, and those below them when there is one above as well. */
export function leftoverLines(lines: Line[], removed: Set<string>) {
	const isRemoved = (index: number) => !!lines[index] && removed.has(lines[index].uniqueId);
	const leftover: string[] = [];
	let isSpaceAbove = true;
	for (let start = 0; start < lines.length; start++) {
		if (isRemoved(start)) continue;
		let end = start;
		while (lines[end]?.isEmpty && !isRemoved(end)) end++;
		const isBelow = isRemoved(start - 1);
		if (end > start && isBelow && (isSpaceAbove || isRemoved(end))) leftover.push(...lines.slice(start, end).map(({uniqueId}) => uniqueId));
		else isSpaceAbove = end > start;
		start = Math.max(start, end - 1);
	}
	return leftover;
}

/** Removes the empty lines around removed paragraphs, which the model does not see and so cannot remove. One with a picture, a form field or a page break in it stays. */
async function removeLeftoverLines(lines: Line[], removed: Set<string>) {
	const texts = [...new Set(lines.map(({textBox}) => textBox))].map(number => lines.filter(({textBox}) => textBox === number));
	const possible = texts.flatMap(text => leftoverLines(text, removed));
	if (!possible.length) return;
	await Word.run(async context => {
		context.document.load('changeTrackingMode');
		const places = lines.filter(({uniqueId}) => possible.includes(uniqueId));
		const paragraphs = await findParagraphs(context, places);
		const found = new Map(paragraphs.map(({paragraph}, index) => [places[index]!.uniqueId, {paragraph, ooxml: paragraph.getOoxml()}]));
		await context.sync();
		const isFilled = (uniqueId: string) => found.has(uniqueId) && !isBlank(found.get(uniqueId)!.ooxml.value);
		const blank = texts.flatMap(text =>
			leftoverLines(
				text.map(line => ({...line, isEmpty: line.isEmpty && !isFilled(line.uniqueId)})),
				removed
			)
		);
		if (blank.length) await tracked(context, () => blank.forEach(uniqueId => found.get(uniqueId)?.paragraph.delete()));
	});
}

const isNamed = ({uniqueId}: Line, id: string) => [uniqueId.toLowerCase(), shortId(uniqueId)].includes(id.trim().toLowerCase());

/** Whether a heading is the title of the whole text: the only one of its level, with all others below it. */
function isTitle(lines: Line[], heading: Line) {
	const others = lines.filter(line => line !== heading && line.textBox === heading.textBox && line.level);
	return others.length > 0 && others.every(({level}) => level! > heading.level!) && lines.indexOf(heading) < lines.indexOf(others[0]!);
}

/** What an edit removes together with a heading: the paragraphs up to the next heading of its level, unless another edit changes one of them. */
function sectionOf(lines: Line[], heading: Line, {new_text}: Edit, edits: Edit[]) {
	if (!heading.level || new_text?.trim() || isTitle(lines, heading)) return [];
	const below = lines.slice(lines.indexOf(heading) + 1);
	const end = below.findIndex(({level, textBox}) => textBox !== heading.textBox || (level && level <= heading.level!));
	const section = end < 0 ? below : below.slice(0, end);
	const isChanged = edits.some(({id, new_text: text}) => text?.trim() && section.some(line => isNamed(line, String(id))));
	return isChanged ? [] : section.slice(0, section.findLastIndex(({isEmpty}) => !isEmpty) + 1);
}

/** A text box goes with the paragraph it is attached to, wherever on the page it stands. */
async function checkSection(section: Line[]) {
	if (section.some(({isInTable}) => isInTable)) {
		throw new Error(
			'There is a table in the section below this heading, which cannot be removed yet. Nothing was changed. Tell the user to remove the section by hand.'
		);
	}
	const text = await Word.run(async context => {
		const [first, last] = await findParagraphs(context, [section[0]!, section.at(-1)!]);
		const ooxml = first!.paragraph.getRange('Whole').expandTo(last!.paragraph.getRange('Whole')).getOoxml();
		await context.sync();
		return textBoxText(ooxml.value);
	});
	if (text) throw new Error('Text boxes are attached to this section and would be removed with it. Nothing was changed. Tell the user to remove the section by hand.');
}

async function removeSection(section: Line[]) {
	await Word.run(async context => {
		context.document.load('changeTrackingMode');
		const found = await findParagraphs(context, section);
		await context.sync();
		await tracked(context, () => found.forEach(({paragraph}) => paragraph.delete()));
	});
}

/** Makes the edits one after the other, each from the text as it then is, and returns the text or the error of each. */
export async function editDocument(args: any, isRunning: () => boolean) {
	const edits = editsOf(args);
	const lines = await readLines();
	/** The edited paragraphs whose ID went to a paragraph added behind them. */
	const moved = new Map<string, string>();
	const removed = new Set<string>();
	const end = Date.now() + TIME_LIMIT;
	const results: {id: string; [field: string]: unknown}[] = [];
	for (const edit of edits) {
		const id = String(edit.id ?? '').trim();
		const found = lines.filter(line => isNamed(line, id));
		try {
			if (!isRunning()) throw new Error('The user stopped the reply before this edit. Nothing was changed.');
			if (Date.now() > end) throw new Error('Word took too long, so this edit was not made. Send it again in a new call.');
			if (found.length !== 1) throw new Error(noParagraph(id));
			const line = found[0]!;
			const before = line.uniqueId;
			if (removed.has(before) && !edit.new_text?.trim()) {
				results.push({id, text: ''});
				continue;
			}
			const section = sectionOf(lines, line, edit, edits).filter(({uniqueId}) => !removed.has(uniqueId));
			if (section.length) await checkSection(section);
			const {uniqueId, ...result} = await applyEdit({...line, uniqueId: moved.get(before) ?? before}, edit);
			moved.set(before, uniqueId);
			if (!result.text && !('problem' in result)) {
				removed.add(before);
				if (section.length) await removeSection(section);
				for (const {uniqueId: below} of section) removed.add(below);
			}
			const isWhole = section.length > 0 && removed.has(before);
			results.push({
				id: uniqueId === before ? id : shortId(uniqueId),
				...result,
				...(isWhole
					? {note: 'The section below this heading was removed with it. If the user wants to keep that text, tell them to reject these changes in Word.'}
					: {}),
			});
		} catch (error) {
			results.push({id, error: (error as Error).message});
		}
	}
	if (isRunning() && Date.now() < end) await removeLeftoverLines(lines, removed).catch(error => console.warn('Empty lines could not be removed', error));
	return {edits: results};
}
