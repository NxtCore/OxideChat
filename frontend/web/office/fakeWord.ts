/**
 * A stand-in for the parts of Word the pane uses, for unit tests and for Playwright, which sends this function to the
 * browser as text, so it may not use anything from outside. Paragraphs are written as text in which `[-old-]` is
 * deleted, `{+new+}` inserted, `*bold*` bold, `<<sample>>` an empty form field and `[^note]` a footnote. `# ` starts a
 * heading, `- ` a bullet and `1. ` a numbered item, whose number Word counts itself, both two spaces deeper for each
 * level. `| a | b |` is a table row, with ` // ` between several paragraphs in one cell. Like Word, it fills in values
 * only on `sync`, finds deleted words as well, and refuses long searches. A tracked paragraph added behind another one
 * takes over its ID, as the Enter key does in Word: the worst case, so nothing may rely on the ID there.
 */
export function fakeWord(scope: any) {
	interface Character {
		text: string;
		state: 'plain' | 'inserted' | 'deleted';
		bold: boolean;
		author?: string;
		field?: boolean;
		/** The text of the footnote this character refers to. */
		note?: Line[];
	}
	interface Row {
		table: object;
		isDeleted?: boolean;
		isInserted?: boolean;
	}
	interface Line {
		id: string;
		style: string;
		characters: Character[];
		isDeleted?: boolean;
		isInserted?: boolean;
		list?: {isNumbered: boolean; level: number};
		cell?: {row: Row; index: number};
	}
	interface Comment {
		id: string;
		author: string;
		text: string;
		isResolved: boolean;
		replies: {author: string; text: string}[];
		line: Line;
		characters: Character[];
	}
	const USER = 'User';
	const OTHER = 'Dana Fields';
	const DATE = '2026-11-02T09:00:00Z';
	let lines: Line[] = [];
	let comments: Comment[] = [];
	let headers: {type: string; isFooter: boolean; lines: Line[]}[] = [];
	let selection: {line: Line; characters: Character[]} | undefined;
	let queue: (() => void)[] = [];
	let count = 0;
	let noteCount = 0;
	/** Each text box with its lines, and whether it is in a group. */
	let boxes: {lines: Line[]; isGrouped: boolean; anchor: number}[] = [];
	const document: any = {changeTrackingMode: 'Off'};

	const parse = (text: string): Character[] => {
		let state: Character['state'] = 'plain';
		let bold = false;
		const characters: Character[] = [];
		for (const [token] of text.matchAll(/<<.*?>>|\[\^.*?\]|\[-|-\]|\{\+|\+\}|\*|./gsu)) {
			if (token.startsWith('<<')) characters.push({text: token.slice(2, -2), state, bold, field: true});
			else if (token.startsWith('[^')) characters.push({text: '\u0002', state, bold, note: [noteLine(token.slice(2, -1))]});
			else if (token === '[-') state = 'deleted';
			else if (token === '{+') state = 'inserted';
			else if (token === '-]' || token === '+}') state = 'plain';
			else if (token === '*') bold = !bold;
			else characters.push({text: token, state, bold, author: OTHER});
		}
		return characters;
	};
	const noteLine = (text: string): Line => ({
		id: `F${String(++noteCount).padStart(7, '0')}-0000-4000-8000-00000000000A`,
		style: 'FootnoteText',
		characters: [...'\u0002 '].map((character): Character => ({text: character, state: 'plain', bold: false})).concat(parse(text)),
	});
	const serialize = ({characters}: Line): string => {
		let text = '';
		let state: Character['state'] = 'plain';
		let bold = false;
		const end = {plain: '', inserted: '+}', deleted: '-]'};
		const start = {plain: '', inserted: '{+', deleted: '[-'};
		for (const character of [...characters, {text: '', state: 'plain', bold: false} as Character]) {
			if (character.state !== state) text += end[state];
			if (character.bold !== bold) text += '*';
			if (character.state !== state) text += start[character.state];
			({state, bold} = character);
			text += character.field ? `<<${character.text}>>` : character.note ? `[^${character.note.map(serialize).join(' // ')}]` : character.text;
		}
		return text.replace(/^\u0002 /, '');
	};
	const later = (set: (result: any) => void, result: any = {}) => {
		queue.push(() => set(result));
		return result;
	};
	const reviewed = (characters: Character[], version: string) =>
		characters
			.filter(({state, field}) => !field && state !== (version === 'Original' ? 'inserted' : 'deleted'))
			.map(({text}) => text)
			.join('');
	const collection = (items: () => any[]) => {
		const result: any = {items: [], load: () => later(() => (result.items = items()), result), getFirst: () => items()[0]};
		return result;
	};

	/** Word runs every request in order, so what counts is the tracking mode at the time of the request. */
	const write = (run: (isTracked: boolean) => void) => {
		const isTracked = document.changeTrackingMode !== 'Off';
		queue.push(() => run(isTracked));
	};
	const change = (isTracked: boolean, line: Line, old: Character[], text: string, index: number) => {
		if (/[\n\r]/.test(text)) throw new Error('This would split the paragraph');
		const bold = (old.find(({state}) => state !== 'deleted') ?? line.characters[index - 1])?.bold ?? false;
		const added = [...text].map(character => ({text: character, state: isTracked ? ('inserted' as const) : ('plain' as const), bold, author: USER}));
		line.characters.splice(index, 0, ...added);
		line.characters = line.characters.filter(character => {
			if (!old.includes(character)) return true;
			if (isTracked && character.state === 'plain' && !character.field) Object.assign(character, {state: 'deleted', author: USER});
			return isTracked && character.state === 'deleted';
		});
	};
	const rangeOf = (line: Line, characters: Character[], at?: () => number): any => {
		const end = () => at?.() ?? line.characters.indexOf(characters.at(-1)!) + 1;
		const start = () => at?.() ?? line.characters.indexOf(characters[0]!);
		return {
			line,
			start,
			end,
			paragraphs: collection(() => [paragraphOf(line)]),
			parentContentControlOrNullObject: {isNullObject: true, load: () => ({isNullObject: true})},
			getContentControls: () => collection(() => controls([line])),
			footnotes: collection(() => characters.filter(({note}) => note)),
			endnotes: collection(() => []),
			inlinePictures: collection(() => []),
			insertComment: (text: string) => {
				const comment: Comment = {id: nextCommentId(), author: USER, text, isResolved: false, replies: [], line, characters};
				queue.push(() => comments.push(comment));
				return commentOf(comment);
			},
			getOoxml: () => later(result => (result.value = ooxml(line))),
			getReviewedText: (version: string) =>
				later(result => (result.value = reviewed(characters, version) + (line.characters.at(-1) === characters.at(-1) ? '\r' : ''))),
			getRange: (place: string) => (place === 'Start' ? rangeOf(line, [], start) : rangeOf(line, [], end)),
			expandTo: (other: any) => rangeOf(line, line.characters.slice(start(), other.end())),
			insertText: (text: string, place: string) =>
				write(isTracked => {
					if (place === 'Start') change(isTracked, line, [], text, start());
					else change(isTracked, line, place === 'Replace' ? characters : [], text, end());
				}),
			delete: () => write(isTracked => change(isTracked, line, characters, '', end())),
		};
	};
	const runsOf = ({characters}: Line) =>
		characters
			.map(({text, state}) => {
				const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
				return state === 'deleted' ? `<w:del><w:r><w:delText>${escaped}</w:delText></w:r></w:del>` : `<w:r><w:t>${escaped}</w:t></w:r>`;
			})
			.join('');
	const packaged = (content: string) =>
		`<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage" xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p>${content}</w:p></w:body></pkg:package>`;
	const ooxml = (line: Line) => packaged(runsOf(line));
	const controls = (among: Line[]) =>
		among.flatMap(line =>
			line.characters
				.filter(({field}) => field)
				.map(field => ({
					text: '',
					placeholderText: field.text,
					getRange: () => ({paragraphs: collection(() => [paragraphOf(line)])}),
					insertText: (text: string) => write(isTracked => change(isTracked, line, [field], text, line.characters.indexOf(field) + 1)),
					delete: () => write(isTracked => change(isTracked, line, [field], '', line.characters.indexOf(field))),
				}))
		);
	const newLine = (characters: Character[], style: string, isInserted = false): Line => ({
		id: `${String(++count).padStart(8, '0')}-0000-4000-8000-00000000000A`,
		style,
		characters,
		isInserted,
	});
	const notesOf = (text: Line[]) => text.flatMap(line => line.characters.flatMap(({note}) => (note ? [{line, note}] : [])));
	const textOf = (line: Line) =>
		[lines, ...[...boxes, ...headers].map(other => other.lines), ...notesOf(lines).map(({note}) => note)].find(text => text.includes(line))!;
	const nextCommentId = () => `{C${String(comments.length + 1).padStart(7, '0')}-0000}`;
	const commentOf = (comment: Comment): any => {
		const result: any = {
			id: comment.id,
			authorName: comment.author,
			content: comment.text,
			creationDate: new Date(DATE),
			get resolved() {
				return comment.isResolved;
			},
			set resolved(isResolved: boolean) {
				queue.push(() => (comment.isResolved = isResolved));
			},
			replies: collection(() => comment.replies.map(({author, text}) => ({authorName: author, content: text}))),
			load: () => result,
			getRange: () => rangeOf(comment.line, comment.characters),
			reply: (text: string) => queue.push(() => comment.replies.push({author: USER, text})),
		};
		return result;
	};
	/** Words next to each other that the same person added or deleted are one change. */
	const changesIn = (text: Line[]) =>
		text.flatMap(line => {
			const runs: Character[][] = [];
			for (const character of line.characters) {
				const last = runs.at(-1)?.[0];
				if (last && last.state === character.state && last.author === character.author) runs.at(-1)!.push(character);
				else runs.push([character]);
			}
			return runs
				.filter(([first]) => first!.state !== 'plain')
				.map(run => ({
					author: run[0]!.author,
					date: new Date(DATE),
					type: run[0]!.state === 'inserted' ? 'Added' : 'Deleted',
					text: run.map(({text: character}) => character).join(''),
					getRange: () => rangeOf(line, run),
				}));
		});
	/** The numbers Word counts for list items, such as 2.1 for the first item below the second one. */
	const listString = (line: Line) => {
		if (!line.list!.isNumbered) return '\uF0B7';
		const numbers: number[] = [];
		for (const {list} of textOf(line).slice(0, textOf(line).indexOf(line) + 1)) {
			if (!list?.isNumbered) continue;
			numbers.length = Math.min(numbers.length, list.level + 1);
			while (numbers.length <= list.level) numbers.push(0);
			numbers[list.level]!++;
		}
		return numbers.length === 1 ? `${numbers[0]}.` : numbers.join('.');
	};

	const rowsOf = (table: object) => [...new Set(lines.flatMap(({cell}) => (cell?.row.table === table ? [cell.row] : [])))];
	const linesIn = (row: Row) => lines.filter(({cell}) => cell?.row === row);
	const cellsIn = (row: Row) => {
		const cells: Line[][] = [];
		for (const line of linesIn(row)) (cells[line.cell!.index] ??= []).push(line);
		return cells;
	};
	const removeRow = (row: Row, isTracked: boolean) => {
		for (const line of linesIn(row)) change(isTracked, line, line.characters, '', line.characters.length);
		if (isTracked) row.isDeleted = true;
		else lines = lines.filter(({cell}) => cell?.row !== row);
	};
	const newRow = (table: object, values: string[], isTracked: boolean, template?: Line[][]) => {
		const row: Row = {table, isInserted: isTracked};
		return values.map((text, index) => {
			const like = template?.[index]?.[0];
			const line: Line = {...newLine([], like?.style ?? 'Normal'), cell: {row, index}};
			change(isTracked, line, [], text, 0);
			for (const character of line.characters) character.bold = !!like?.characters[0]?.bold;
			return line;
		});
	};
	const valuesOf = (row: Row) => cellsIn(row).map(cell => cell.map(({characters}) => reviewed(characters, 'Current')).join('\n'));
	const rowObject = (find: () => Row | undefined): any => {
		const result: any = {load: () => later(() => fill(), result)};
		const fill = () => {
			const row = find();
			result.isNullObject = !row;
			if (!row) return;
			const rows = rowsOf(row.table);
			Object.assign(result, {cellCount: cellsIn(row).length, isHeader: rows[0] === row && rows.length > 1});
		};
		result.getNextOrNullObject = () => rowObject(() => rowsOf(find()!.table)[rowsOf(find()!.table).indexOf(find()!) + 1]);
		result.delete = () => write(isTracked => removeRow(find()!, isTracked));
		result.insertRows = (at: string, _count: number, values: string[][]) => {
			let added: Line[][] = [];
			write(isTracked => {
				const row = find()!;
				const own = linesIn(row);
				added = values.map(cells => newRow(row.table, cells, isTracked, cellsIn(row)));
				lines.splice(at === 'Before' ? lines.indexOf(own[0]!) : lines.indexOf(own.at(-1)!) + 1, 0, ...added.flat());
			});
			return collection(() => added.map(([first]) => ({values: [valuesOf(first!.cell!.row)], cells: {getFirst: () => ({body: bodyOf(() => [first!])})}})));
		};
		return result;
	};
	const tableObject = (table: object): any => {
		const own = () => lines.filter(({cell}) => cell?.row.table === table);
		const result: any = {
			addRows: () => {
				throw new Error('Not part of the stand-in');
			},
			load: () => later(() => (result.values = rowsOf(table).map(valuesOf)), result),
			delete: () => write(isTracked => rowsOf(table).forEach(row => removeRow(row, isTracked))),
			getParagraphBefore: () => neighbour(() => own()[0]!, -1),
			getParagraphAfter: () => neighbour(() => own().at(-1)!, 1),
			insertParagraph: (text: string, place: string) =>
				insertBeside(() => own().at(-1)!, newLine([], 'Normal', document.changeTrackingMode !== 'Off'), text, place),
			insertTable: (_rows: number, _columns: number, place: string, values: string[][]) => insertTable(() => own().at(-1)!, place, values),
		};
		return result;
	};
	const insertTable = (beside: () => Line, place: string, values: string[][]) => {
		const table = {};
		write(isTracked => {
			const added = values.flatMap(cells => newRow(table, cells, isTracked));
			lines.splice(lines.indexOf(beside()) + (place === 'After' ? 1 : 0), 0, ...added);
		});
		return tableObject(table);
	};
	const insertBeside = (beside: () => Line, next: Line, text: string, place: string) => {
		write(isTracked => {
			const around = textOf(beside());
			around.splice(around.indexOf(beside()) + (place === 'After' ? 1 : 0), 0, next);
			change(isTracked, next, [], text, 0);
		});
		return paragraphOf(next);
	};
	const neighbour = (from: () => Line, step: number) => {
		let found: Line | undefined;
		queue.push(() => {
			const line = from();
			const text = textOf(line);
			found = text[text.indexOf(line) + step];
			if (!found) throw new Error('ItemNotFound');
		});
		const result: any = {
			get listItemOrNullObject() {
				const item: any = {
					load: () => later(() => Object.assign(item, found!.list ? {isNullObject: false, listString: listString(found!)} : {isNullObject: true}), item),
				};
				return item;
			},
			load: () => result,
			get uniqueLocalId() {
				return found?.id;
			},
			getReviewedText: (version: string) => later(value => (value.value = `${reviewed(found!.characters, version)}\r`)),
			getOoxml: () => later(value => (value.value = ooxml(found!))),
		};
		return result;
	};
	const paragraphOf = (line: Line): any => {
		const paragraph: any = {
			get uniqueLocalId() {
				return line.id;
			},
			get text() {
				return line.characters.map(({text, field}) => (field ? '' : text)).join('');
			},
			get styleBuiltIn() {
				return line.style;
			},
			set styleBuiltIn(style: string) {
				queue.push(() => setStyle(line, style));
			},
			get style() {
				return line.style;
			},
			set style(style: string) {
				queue.push(() => setStyle(line, style));
			},
			outlineLevel: 10,
			get tableNestingLevel() {
				return line.cell ? 1 : 0;
			},
			get isLastParagraph() {
				return line.cell ? cellsIn(line.cell.row)[line.cell.index]!.at(-1) === line : textOf(line).at(-1) === line;
			},
			get isListItem() {
				return !!line.list;
			},
			get listItemOrNullObject() {
				const item: any = {
					load: () =>
						later(
							() => Object.assign(item, line.list ? {isNullObject: false, listString: listString(line), level: line.list.level} : {isNullObject: true}),
							item
						),
				};
				return item;
			},
			listItem: {
				set level(level: number) {
					queue.push(() => {
						if (!line.list) throw new Error('ItemNotFound');
						line.list.level = level;
					});
				},
			},
			get parentTableCellOrNullObject() {
				const cell: any = {
					load: () =>
						later(
							() =>
								Object.assign(
									cell,
									line.cell
										? {isNullObject: false, rowIndex: rowsOf(line.cell.row.table).indexOf(line.cell.row), cellIndex: line.cell.index}
										: {isNullObject: true}
								),
							cell
						),
				};
				return cell;
			},
			get parentTableCell() {
				return {parentRow: rowObject(() => line.cell!.row)};
			},
			get parentTable() {
				return tableObject(line.cell!.row.table);
			},
			load: () => paragraph,
			getReviewedText: (version: string) => later(result => (result.value = `${reviewed(line.characters, version)}\r`)),
			getOoxml: () => later(result => (result.value = ooxml(line))),
			getRange: (place: string) => {
				if (place === 'End') return rangeOf(line, [], () => line.characters.length);
				if (place === 'Whole')
					return {line, expandTo: (other: {line: Line}) => ({getOoxml: () => later(result => (result.value = packaged(ooxmlOfBoxes(line, other.line))))})};
				return {
					delete: () => write(isTracked => change(isTracked, line, line.characters, '', line.characters.length)),
					insertComment: (text: string) => rangeOf(line, line.characters).insertComment(text),
					getTextRanges: () =>
						collection(() => {
							const words: Character[][] = [[]];
							for (const character of line.characters) {
								words.at(-1)!.push(character);
								if (character.text === ' ') words.push([]);
							}
							return words.filter(word => word.length).map(word => rangeOf(line, word));
						}),
				};
			},
			insertText: (text: string) => write(isTracked => change(isTracked, line, [], text, 0)),
			insertTable: (_rows: number, _columns: number, place: string, values: string[][]) => insertTable(() => line, place, values),
			search: (wanted: string) => {
				if (wanted.length > 255)
					queue.push(() => {
						throw new Error('SearchStringInvalidOrTooLong');
					});
				return collection(() => {
					const text = line.characters.map(({text: character, field}) => (field ? '\0' : character)).join('');
					const found: unknown[] = [];
					for (let index = text.indexOf(wanted); index >= 0; index = text.indexOf(wanted, index + wanted.length))
						found.push(rangeOf(line, line.characters.slice(index, index + wanted.length)));
					return found;
				});
			},
			insertParagraph: (text: string, place: string) => {
				const next = newLine([], line.style, document.changeTrackingMode !== 'Off');
				next.cell = line.cell;
				queue.push(() => {
					next.style = line.style;
					next.list = line.list && {...line.list};
				});
				const added = insertBeside(() => line, next, text, place);
				write(isTracked => {
					if (isTracked && place === 'After') [line.id, next.id] = [next.id, line.id];
				});
				return added;
			},
			getPrevious: () => neighbour(() => line, -1),
			getNext: () => neighbour(() => line, 1),
			delete: () =>
				write(isTracked => {
					change(isTracked, line, line.characters, '', line.characters.length);
					if (isTracked) line.isDeleted = true;
					else textOf(line).splice(textOf(line).indexOf(line), 1);
				}),
		};
		return paragraph;
	};

	const ooxmlOfBoxes = (first = lines[0]!, last = lines.at(-1)!) =>
		boxes
			.filter(({anchor}) => anchor >= lines.indexOf(first) && anchor <= lines.indexOf(last))
			.map(box => `<w:txbxContent>${box.lines.map(line => `<w:p>${runsOf(line)}</w:p>`).join('')}</w:txbxContent>`)
			.join('');
	const bodyOf = (text: () => Line[]): any => ({
		get text() {
			return text()
				.map(({characters}) => characters.map(character => character.text).join(''))
				.join('\r');
		},
		load() {
			return this;
		},
		getComments: () => collection(() => comments.map(commentOf)),
		getTrackedChanges: () => collection(() => changesIn(text())),
		footnotes: collection(() =>
			notesOf(text()).map(({line, note}) => ({type: 'Footnote', body: bodyOf(() => note), reference: {paragraphs: collection(() => [paragraphOf(line)])}}))
		),
		endnotes: collection(() => []),
		getContentControls: () => collection(() => controls(text())),
		get paragraphs() {
			return collection(() => text().map(paragraphOf));
		},
		getReviewedText: (version: string) =>
			later(
				result =>
					(result.value = text()
						.map(line => reviewed(line.characters, version))
						.join('\r'))
			),
		getOoxml: () => later(result => (result.value = packaged(ooxmlOfBoxes()))),
		shapes: {getByTypes: () => collection(() => [...boxes.filter(box => !box.isGrouped).map(shapeOf), ...boxes.filter(box => box.isGrouped).map(groupOf)])},
	});
	const shapeOf = (box: {lines: Line[]}) => {
		const textFrame: any = {hasText: box.lines.length > 0, load: () => textFrame};
		return {type: 'TextBox', textFrame, body: bodyOf(() => box.lines)};
	};
	const groupOf = (box: {lines: Line[]}) => ({type: 'Group', shapeGroup: {shapes: {getByTypes: () => collection(() => [shapeOf(box)])}}});
	const setStyle = (line: Line, style: string) => {
		if (style === 'ListBullet') line.list = {isNumbered: false, level: 0};
		else if (line.style === 'ListBullet') line.list = undefined;
		line.style = style;
	};
	const lineOf = (text: string) => {
		const [, marks, rest] = text.match(/^(#*) ?(.*)$/s)!;
		const item = text.match(/^( *)(-|\d+\.) (.*)$/s);
		if (!item) return newLine(parse(rest!), marks ? `Heading${marks.length}` : 'Normal');
		return {...newLine(parse(item[3]!), 'ListParagraph'), list: {isNumbered: item[2] !== '-', level: item[1]!.length / 2}};
	};
	const linesOf = (texts: string[]) => {
		let table: object | undefined;
		return texts.flatMap(text => {
			if (!/^\|.*\|$/s.test(text)) {
				table = undefined;
				return [lineOf(text)];
			}
			const row: Row = {table: (table ??= {})};
			return text
				.slice(1, -1)
				.split('|')
				.flatMap((cell, index) =>
					cell
						.trim()
						.split(' // ')
						.map(paragraph => ({...lineOf(paragraph), cell: {row, index}}))
				);
		});
	};
	const markOf = ({isInserted, isDeleted}: {isInserted?: boolean; isDeleted?: boolean}) => `${isInserted ? '+ ' : ''}${isDeleted ? '- ' : ''}`;
	const show = (line: Line) => {
		const heading = /^Heading/.test(line.style) ? `${'#'.repeat(Number(line.style.at(-1)))} ` : '';
		const item = line.list ? `${'  '.repeat(line.list.level)}${line.list.isNumbered ? `${listString(line).replace(/\.$/, '')}.` : '-'} ` : '';
		return `${markOf(line)}${heading}${item}${serialize(line)}`;
	};
	const showAll = (text: Line[]) =>
		text.flatMap((line, index) => {
			if (!line.cell) return [show(line)];
			if (text[index - 1]?.cell?.row === line.cell.row) return [];
			return [
				`${markOf(line.cell.row)}| ${cellsIn(line.cell.row)
					.map(cell => cell.map(show).join(' // '))
					.join(' | ')} |`,
			];
		});

	Object.assign(document, {
		load: () => document,
		getSelection: () => (selection ? rangeOf(selection.line, selection.characters) : rangeOf(lines[0]!, [])),
		getParagraphByUniqueLocalId: (id: string) => {
			const line = lines.find(other => other.id === id);
			if (!line)
				queue.push(() => {
					throw new Error('ItemNotFound');
				});
			return paragraphOf(line ?? newLine([], 'Normal'));
		},
		body: bodyOf(() => lines),
		sections: collection(() => [
			Object.fromEntries(
				[false, true].map(isFooter => [
					isFooter ? 'getFooter' : 'getHeader',
					(type: string) => bodyOf(() => headers.find(header => header.type === type && header.isFooter === isFooter)?.lines ?? []),
				])
			),
		]),
	});
	const sync = async () => {
		const steps = queue;
		queue = [];
		for (const step of steps) step();
	};
	scope.Word = {run: (batch: (context: unknown) => Promise<unknown>) => batch({document, sync})};
	scope.wordDocument = {
		document,
		/** Opens a document; a heading is given as `# Title`. `selected` is the text the user has selected in it. */
		open(texts: string[], selected?: string) {
			count = 0;
			noteCount = 0;
			boxes = [];
			headers = [];
			comments = [];
			lines = linesOf(texts);
			const line = lines.find(other => selected && reviewed(other.characters, 'Current').includes(selected));
			const from = line ? reviewed(line.characters, 'Current').indexOf(selected!) : 0;
			selection = line && {line, characters: line.characters.slice(from, from + selected!.length)};
		},
		/** Adds a comment of another person on these words. */
		addComment(words: string, text: string, {author = 'Robin Vale', isResolved = false} = {}) {
			const line = lines.find(({characters}) => reviewed(characters, 'Current').includes(words))!;
			const from = line.characters
				.map(character => character.text)
				.join('')
				.indexOf(words);
			comments.push({id: nextCommentId(), author, text, isResolved, replies: [], line, characters: line.characters.slice(from, from + words.length)});
		},
		addHeader: (texts: string[], {type = 'Primary', isFooter = false} = {}) => headers.push({type, isFooter, lines: linesOf(texts)}),
		/** Puts the cursor into the line with this index. */
		putCursor: (index: number) => (selection = {line: lines[index]!, characters: []}),
		/** Puts a text box on the page, whose lines Word does not list with those of the document. It is attached to the line with the index `anchor`. */
		addTextBox: (texts: string[], {isGrouped = false, anchor = 0} = {}) => boxes.push({lines: texts.map(lineOf), isGrouped, anchor}),
		/** The document in the same notation; `+` and `-` in front mark whole paragraphs as inserted and deleted. */
		read: () => showAll(lines),
		readTextBoxes: () => boxes.map(box => box.lines.map(show)),
		readHeaders: () => headers.map(header => header.lines.map(show)),
		readComments: () =>
			comments.map(({author, text, isResolved, replies, characters}) => ({
				author,
				text,
				about: reviewed(characters, 'Current'),
				isResolved,
				replies: replies.map(reply => reply.text),
			})),
	};
}
