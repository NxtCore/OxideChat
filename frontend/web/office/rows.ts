import {findText} from './changes';

/** Models also write rows as in Markdown, with a `|` at both ends. */
const withoutFrame = (line: string) => (/^\s*\|/.test(line) ? line.replace(/^\s*\|(.*?)\|?\s*$/, '$1').trim() : line);
const cellsOf = (line: string) =>
	withoutFrame(line)
		.split('|')
		.map(cell => cell.trim());
const isRule = (line: string) => /^[\s|:-]*-[\s|:-]*$/.test(line) && line.includes('|');
const isSame = (one: string[], other: string[]) => one.length === other.length && one.every((cell, index) => cell === other[index]);

/** Leaves out the name of the column, which a model may repeat in front of a number: "Q2 100,000" below "Q2 (EUR)". */
function withoutName(cell: string, column: string | undefined) {
	const name = column?.replace(/\(.*?\)/g, '').trim();
	if (!name || !cell.startsWith(name)) return cell;
	const [, mark, rest] = cell.slice(name.length).match(/^\s*(:?)\s*(.*)$/s)!;
	return rest && (mark || /^[^\p{L}]*\d/u.test(rest)) ? rest : cell;
}

/** What an edit makes of a table row: its cells, and the rows added around it. Without cells in it, the row is removed. */
export interface RowEdit {
	cells: string[];
	before: string[][];
	after: string[][];
	isRemoved: boolean;
	/** An added row had fewer cells, so the last ones are empty. */
	isShort: boolean;
}

/** Reads an edit of a row, whose text has a `|` between the cells. `columns` is the first row of the table, which usually names them. */
export function editRow(cells: string[], old_text: string, new_text: string, columns: string[]): RowEdit {
	if (cells.every(cell => !cell)) throw new Error('This row has no text any more, as after removing it. Nothing was changed.');
	const text = cells.join(' | ');
	const {start, end} = findText(text, withoutFrame(old_text));
	const typed = new_text.split('\n').filter(line => line.trim() && !isRule(line));
	const wanted = `${text.slice(0, start)}${typed.map(withoutFrame).join('\n')}${text.slice(end)}`.split('\n').map(line => line.split('|').map(cell => cell.trim()));
	if (wanted.length === 1 && wanted[0]!.every(cell => !cell)) return {cells, before: [], after: [], isRemoved: true, isShort: false};
	const isBefore = wanted.length > 1 && start === 0 && isSame(wanted.at(-1)!, cells);
	const own = isBefore ? wanted.at(-1)! : wanted[0]!;
	while (own.length > cells.length && !own.at(-1)) own.pop();
	const wrong = wanted.find(row => (row === own ? row.length !== cells.length : row.length > cells.length || row.length < 2));
	if (wrong) {
		throw new Error(
			`This row has ${cells.length} cells, as named in the first row: ${columns.join(' | ')}. In new_text it has ${wrong.length}: ${wrong.join(' | ')}. Nothing was changed. To add a row, repeat this row unchanged in new_text and put the new one on a line of its own below it. Only the user can add or remove columns.`
		);
	}
	const added = (isBefore ? wanted.slice(0, -1) : wanted.slice(1)).map(row => [
		...row.map((cell, index) => withoutName(cell, columns[index])),
		...Array<string>(cells.length - row.length).fill(''),
	]);
	return {cells: own, before: isBefore ? added : [], after: isBefore ? [] : added, isRemoved: false, isShort: wanted.some(({length}) => length < cells.length)};
}

/** A text with new lines, in parts: lines of its own, and tables written as in Markdown. */
export function blocksOf(lines: string[]): (string | string[][])[] {
	const isRow = (line: string | undefined) => !!line && /^\s*\|.*\|\s*$/.test(line);
	const blocks: (string | string[][])[] = [];
	for (let start = 0; start < lines.length; start++) {
		let end = start;
		while (isRow(lines[end])) end++;
		const rows = lines
			.slice(start, end)
			.filter(line => !isRule(line))
			.map(cellsOf);
		const isTable = rows.length > 1 && rows[0]!.length > 1;
		if (!isTable) {
			blocks.push(lines[start]!);
			continue;
		}
		const width = Math.max(...rows.map(row => row.length));
		blocks.push(rows.map(row => [...row, ...Array<string>(width - row.length).fill('')]));
		start = end - 1;
	}
	return blocks;
}
