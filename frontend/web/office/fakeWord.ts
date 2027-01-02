/**
 * A stand-in for the parts of Word the pane uses, for unit tests and for Playwright, which sends this function to the
 * browser as text, so it may not use anything from outside. Paragraphs are written as text in which `[-old-]` is
 * deleted, `{+new+}` inserted, `*bold*` bold and `<<sample>>` an empty form field. Like Word, it fills in values only
 * on `sync`, finds deleted words as well, and refuses long searches. A tracked paragraph added behind another one takes
 * over its ID, as the Enter key does in Word: the worst case, so nothing may rely on the ID there.
 */
export function fakeWord(scope: any) {
	interface Character {
		text: string;
		state: 'plain' | 'inserted' | 'deleted';
		bold: boolean;
		field?: boolean;
	}
	interface Line {
		id: string;
		style: string;
		characters: Character[];
		isDeleted?: boolean;
		isInserted?: boolean;
	}
	let lines: Line[] = [];
	let selection: {line: Line; characters: Character[]} | undefined;
	let queue: (() => void)[] = [];
	let count = 0;
	/** Each text box with its lines, and whether it is in a group. */
	let boxes: {lines: Line[]; isGrouped: boolean; anchor: number}[] = [];
	const document: any = {changeTrackingMode: 'Off'};

	const parse = (text: string): Character[] => {
		let state: Character['state'] = 'plain';
		let bold = false;
		const characters: Character[] = [];
		for (const [token] of text.matchAll(/<<.*?>>|\[-|-\]|\{\+|\+\}|\*|./gsu)) {
			if (token.startsWith('<<')) characters.push({text: token.slice(2, -2), state, bold, field: true});
			else if (token === '[-') state = 'deleted';
			else if (token === '{+') state = 'inserted';
			else if (token === '-]' || token === '+}') state = 'plain';
			else if (token === '*') bold = !bold;
			else characters.push({text: token, state, bold});
		}
		return characters;
	};
	const serialize = ({characters}: Line) => {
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
			text += character.field ? `<<${character.text}>>` : character.text;
		}
		return text;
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
		const result: any = {items: [], load: () => later(() => (result.items = items()), result)};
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
		const added = [...text].map(character => ({text: character, state: isTracked ? ('inserted' as const) : ('plain' as const), bold}));
		line.characters.splice(index, 0, ...added);
		line.characters = line.characters.filter(character => {
			if (!old.includes(character)) return true;
			if (isTracked && character.state === 'plain' && !character.field) character.state = 'deleted';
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
	const textOf = (line: Line) => [lines, ...boxes.map(box => box.lines)].find(text => text.includes(line))!;
	const neighbour = (line: Line, step: number) => {
		let found: Line | undefined;
		queue.push(() => {
			const text = textOf(line);
			found = text[text.indexOf(line) + step];
			if (!found) throw new Error('ItemNotFound');
		});
		const result: any = {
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
				queue.push(() => (line.style = style));
			},
			outlineLevel: 10,
			tableNestingLevel: 0,
			load: () => paragraph,
			getReviewedText: (version: string) => later(result => (result.value = `${reviewed(line.characters, version)}\r`)),
			getOoxml: () => later(result => (result.value = ooxml(line))),
			getRange: (place: string) => {
				if (place === 'End') return rangeOf(line, [], () => line.characters.length);
				if (place === 'Whole')
					return {line, expandTo: (other: {line: Line}) => ({getOoxml: () => later(result => (result.value = packaged(ooxmlOfBoxes(line, other.line))))})};
				return {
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
				const next = newLine(parse(''), line.style, document.changeTrackingMode !== 'Off');
				write(isTracked => {
					const around = textOf(line);
					around.splice(around.indexOf(line) + (place === 'After' ? 1 : 0), 0, next);
					change(isTracked, next, [], text, 0);
					if (isTracked && place === 'After') [line.id, next.id] = [next.id, line.id];
				});
				return paragraphOf(next);
			},
			getPrevious: () => neighbour(line, -1),
			getNext: () => neighbour(line, 1),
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
	const lineOf = (text: string) => {
		const [, marks, rest] = text.match(/^(#*) ?(.*)$/s)!;
		return newLine(parse(rest!), marks ? `Heading${marks.length}` : 'Normal');
	};
	const show = (line: Line) =>
		`${line.isInserted ? '+ ' : ''}${line.isDeleted ? '- ' : ''}${/^Heading/.test(line.style) ? `${'#'.repeat(Number(line.style.at(-1)))} ` : ''}${serialize(line)}`;

	Object.assign(document, {
		load: () => document,
		getSelection: () => (selection ? rangeOf(selection.line, selection.characters) : rangeOf(newLine([], 'Normal'), [])),
		getParagraphByUniqueLocalId: (id: string) => {
			const line = lines.find(other => other.id === id);
			if (!line)
				queue.push(() => {
					throw new Error('ItemNotFound');
				});
			return paragraphOf(line ?? newLine([], 'Normal'));
		},
		body: bodyOf(() => lines),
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
			boxes = [];
			lines = texts.map(lineOf);
			const line = lines.find(other => selected && reviewed(other.characters, 'Current').includes(selected));
			const from = line ? reviewed(line.characters, 'Current').indexOf(selected!) : 0;
			selection = line && {line, characters: line.characters.slice(from, from + selected!.length)};
		},
		/** Puts a text box on the page, whose lines Word does not list with those of the document. It is attached to the line with the index `anchor`. */
		addTextBox: (texts: string[], {isGrouped = false, anchor = 0} = {}) => boxes.push({lines: texts.map(lineOf), isGrouped, anchor}),
		/** The document in the same notation; `+` and `-` in front mark whole paragraphs as inserted and deleted. */
		read: () => lines.map(show),
		readTextBoxes: () => boxes.map(box => box.lines.map(show)),
	};
}
