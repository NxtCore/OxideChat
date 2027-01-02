/// <reference types="office-js" />
import {applyEdit, sameWords, tracked} from './editParagraph';
import type {Edit, Edited} from './editParagraph';
import {isBlank, textBoxText} from './ooxml';
import {headingLevels, noParagraph, plainRows, plainText, shortId, textOf} from './paragraphs';
import type {WordParagraph} from './paragraphs';
import {findParagraphs} from './parts';
import type {Place} from './parts';
import {readParagraphs} from './readParagraphs';
import {addRows, removeRow} from './tables';
import {editRow} from './rows';

/** The server waits two minutes for an answer, and an edit made after that would surprise the user. */
const TIME_LIMIT = 90_000;

/** Small models sometimes write a line break as a backslash and an n. In a path such as C:\new, these are left alone. */
const withLineBreaks = (text: string, old: string) =>
	typeof text !== 'string' || text.includes('\n') || old?.includes('\\') ? text : text.replace(/(?<=[\s.!?%)|])\\n|\\n(?![a-z])/g, '\n');

/** Small models sometimes leave out the list around a single edit, or send it as text. */
function editsOf(args: any): Edit[] {
	const edits = typeof args.edits === 'string' ? JSON.parse(args.edits) : (args.edits ?? (args.id ? args : []));
	const list = Array.isArray(edits) ? edits : [edits];
	if (!list.length) throw new Error('Give at least one edit with id, old_text and new_text.');
	return list.map((edit: Edit) => ({...edit, new_text: withLineBreaks(edit.new_text, edit.old_text)}));
}

interface Line extends Place, Pick<WordParagraph, 'list' | 'table' | 'cell'> {
	/** As it reads after the edits made so far. */
	text: string;
	/** Has no text and stands outside of tables. It may still hold a picture. */
	isEmpty: boolean;
	level?: number;
	/** The cells of its table row, when the model sees that row as one line. */
	row?: Line[];
}

function linesOf(paragraphs: WordParagraph[]) {
	const levels = headingLevels(paragraphs);
	const lines = paragraphs.map(({uniqueLocalId, text, part, list, table, cell}, index): Line => ({
		uniqueId: uniqueLocalId,
		part,
		list,
		table,
		cell,
		text: plainText(text),
		isEmpty: !text.trim() && !table,
		level: levels[index],
	}));
	const lineOf = new Map(paragraphs.map((paragraph, index) => [paragraph, lines[index]!]));
	const rows = new Map<WordParagraph[], Line[]>();
	for (const [paragraph, cells] of plainRows(paragraphs)) {
		const row = rows.get(cells) ?? cells.map(cell => lineOf.get(cell)!);
		rows.set(cells, row);
		lineOf.get(paragraph)!.row = row;
	}
	return lines;
}

/** The empty lines that removed paragraphs leave behind: those between them, and those below them when there is one above as well. */
export function leftoverLines(lines: Pick<Line, 'uniqueId' | 'isEmpty'>[], removed: Set<string>) {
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
	const texts = [...new Set(lines.map(({part}) => part))].map(name => lines.filter(({part}) => part === name));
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
	const others = lines.filter(line => line !== heading && line.part === heading.part && line.level);
	return others.length > 0 && others.every(({level}) => level! > heading.level!) && lines.indexOf(heading) < lines.indexOf(others[0]!);
}

/** The last item of those below a list item, if it has any. */
function lastBelow(lines: Line[], item: Line) {
	if (!item.list) return undefined;
	const following = lines.slice(lines.indexOf(item) + 1).filter(({part}) => part === item.part);
	const end = following.findIndex(({list}) => !list || list.level <= item.list!.level);
	return (end < 0 ? following : following.slice(0, end)).at(-1);
}

const isSameCell = (one: Line, other: Line) => one.table === other.table && one.cell?.row === other.cell?.row && one.cell?.cell === other.cell?.cell;

/** What an edit removes together with a heading: the paragraphs up to the next heading of its level, unless another edit changes one of them. Notes go with the text that refers to them. */
function sectionOf(lines: Line[], heading: Line, {new_text}: Edit, edits: Edit[]) {
	if (!heading.level || new_text?.trim() || isTitle(lines, heading)) return [];
	const below = lines.slice(lines.indexOf(heading) + 1);
	const end = below.findIndex(
		line =>
			textOf(line.part) !== heading.part ||
			(line.level && line.level <= heading.level!) ||
			(heading.table && line.part === heading.part && !isSameCell(line, heading))
	);
	const section = (end < 0 ? below : below.slice(0, end)).filter(({part}) => part === heading.part);
	const isChanged = edits.some(({id, new_text: text}) => text?.trim() && section.some(line => isNamed(line, String(id))));
	return isChanged ? [] : section.slice(0, section.findLastIndex(({isEmpty}) => !isEmpty) + 1);
}

/** A text box goes with the paragraph it is attached to, wherever on the page it stands. */
async function checkSection(section: Line[], lines: Line[], {table: own}: Line) {
	const tables = new Set(section.map(({table}) => table).filter(table => table && table !== own));
	if (lines.some(line => tables.has(line.table) && !section.includes(line))) {
		throw new Error(
			'The section below this heading ends within a table, so it cannot be removed as a whole. Nothing was changed. Remove its paragraphs with edits of their own, or tell the user to remove the section by hand.'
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

/** Removes paragraphs, and each table in them as a whole. */
async function removeSection(section: Line[], {table: own}: Line) {
	const isWhole = ({table}: Line) => !!table && table !== own;
	const tables = new Map(section.filter(line => isWhole(line) && line.cell).map(line => [line.table, line]));
	const places = section.filter(line => !isWhole(line) || tables.get(line.table) === line);
	await Word.run(async context => {
		context.document.load('changeTrackingMode');
		const found = await findParagraphs(context, places);
		await context.sync();
		await tracked(context, () => found.forEach(({paragraph}, index) => (isWhole(places[index]!) ? paragraph.parentTable.delete() : paragraph.delete())));
	});
}

function shortRowNote(added: {text: string}[], columns: string[]) {
	const row = added.find(({text}) => /\|\s*$/.test(text))!;
	const missing = columns.filter((_, index) => !row.text.split('|')[index]?.trim());
	return `The row is in the table now, so do not add it again. Its cell for ${missing.join(' and ')} is empty. If the other rows show what belongs there, fill it in with one edit of the new row: its id, its whole text as old_text, and the same with the missing text as new_text. Otherwise tell the user that it is empty.`;
}

/** The row of the same table an edit means, when a model took the ID of another one. */
function rowFor(lines: Line[], line: Line, {old_text}: Edit) {
	const rows = [...new Set(lines.flatMap(({table, row}) => (row && table === line.table ? [row] : [])))];
	const wanted = (old_text ?? '').replace(/^\s*\|?|\|?\s*$/g, '').trim();
	const textOfRow = (row: Line[]) => row.map(({text}) => text.trim()).join(' | ');
	const found = rows.filter(row => wanted.includes('|') && textOfRow(row).includes(wanted));
	return textOfRow(line.row!).includes(wanted) || found.length !== 1 ? line.row! : found[0]!;
}

/** Refuses to write a table row as text in front of the table it belongs to. */
function checkTableBelow(lines: Line[], line: Line, {new_text}: Edit) {
	const table = lines.slice(lines.indexOf(line) + 1).find(({part, isEmpty}) => part === line.part && !isEmpty)?.table;
	const last = table && lines.findLast(({table: own, row}) => own === table && row)?.row;
	if (!last || line.table) return;
	const typed = (new_text ?? '').split('\n').find(text => /\S\s*\|\s*\S/.test(text) && !/^\s*\|/.test(text));
	if (!typed) return;
	const text = last.map(cell => cell.text.trim()).join(' | ');
	throw new Error(
		`This would write "${typed.trim()}" as text above the table. Nothing was changed. To add a row, edit the last row of the table: id ${shortId(last[0]!.uniqueId)}, old_text "${text}", and as new_text the same text, a line break and the new row.`
	);
}

/** Makes an edit in a table row, whose text has a `|` between the cells. New lines become rows. */
async function applyRowEdit(row: Line[], {id, old_text, new_text}: Edit, columns: string[]): Promise<Omit<Edited, 'uniqueId'>> {
	const texts = () => row.map(({text}) => text.trim());
	const now = texts();
	const wanted = (() => {
		try {
			return editRow(now, old_text ?? '', new_text ?? '', columns);
		} catch (error) {
			throw new Error(`${(error as Error).message} The row reads: ${now.join(' | ')}`);
		}
	})();
	if (wanted.isRemoved) {
		await removeRow(row[0]!);
		return {text: '', removed: now.join(' | ')};
	}
	const changed = row.filter((_, index) => !sameWords(wanted.cells[index]!, now[index]!));
	const rows = [...wanted.before, ...wanted.after];
	if (!changed.length && !rows.length) throw new Error(`Nothing to change, the row already reads: ${now.join(' | ')}`);
	const added = rows.length ? await addRows(row[0]!, wanted.before.length ? 'Before' : 'After', rows) : [];
	const problems: string[] = [];
	for (const cell of changed) {
		const index = row.indexOf(cell);
		try {
			const {text, problem} = await applyEdit(cell, {id, old_text: now[index]!, new_text: wanted.cells[index]!});
			cell.text = text;
			if (problem) problems.push(problem);
		} catch (error) {
			if (changed.length + rows.length === 1) throw error;
			problems.push(`The cell "${now[index]}" was not changed: ${(error as Error).message}`);
		}
	}
	return {
		text: texts().join(' | '),
		...(added.length ? {added} : {}),
		...(problems.length ? {problem: problems.join(' ')} : {}),
		...(wanted.isShort ? {note: shortRowNote(added, columns)} : {}),
	};
}

/** Makes the edits one after the other, each from the text as it then is, and returns the text or the error of each. */
export async function editDocument(args: any, isRunning: () => boolean) {
	const edits = editsOf(args);
	const lines = linesOf((await readParagraphs()).paragraphs);
	/** The edited paragraphs whose ID went to a paragraph added behind them. */
	const moved = new Map<string, string>();
	const idOf = (uniqueId: string) => moved.get(uniqueId) ?? uniqueId;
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
			if (line.row && (line.row[0] === line || /\|/.test(`${edit.old_text}${edit.new_text}`))) {
				const row = rowFor(lines, line, edit);
				const first = lines.find(({table, row: own}) => own && table === line.table)!.row!;
				const result = await applyRowEdit(
					row,
					edit,
					first.map(({text}) => text.trim())
				);
				if (!result.text)
					for (const {uniqueId} of lines.filter(({table, cell}) => table === line.table && cell?.row === row[0]!.cell!.row)) removed.add(uniqueId);
				results.push({id: row === line.row ? id : shortId(row[0]!.uniqueId), ...result});
				continue;
			}
			checkTableBelow(lines, line, edit);
			const section = sectionOf(lines, line, edit, edits).filter(({uniqueId}) => !removed.has(uniqueId));
			if (section.length) await checkSection(section, lines, line);
			const below = lastBelow(lines, line)?.uniqueId;
			const {uniqueId, lastBelow: belowNow, ...result} = await applyEdit({...line, uniqueId: idOf(before), lastBelow: below && idOf(below)}, edit);
			moved.set(before, uniqueId);
			if (below && belowNow) moved.set(below, belowNow);
			line.text = result.text;
			if (!result.text && !result.problem && !result.added) {
				removed.add(before);
				if (section.length) await removeSection(section, line);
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
