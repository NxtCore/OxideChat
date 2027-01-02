import {wordPattern} from './paragraphs';

/** Characters that stand for an empty form field while texts are compared, since Word replaces a field as a whole. */
const FIRST_FIELD = 0xe000;
const FIELD = '\uE000-\uE0FF';
const WHOLE_TABLE = 4_000_000;

export interface Change {
	start: number;
	end: number;
	text: string;
}

/** Where a change goes in Word, which writes next to text or in its place but never into nothing. */
export interface Placed extends Change {
	at: 'Replace' | 'Start' | 'End';
}

export interface Found {
	start: number;
	end: number;
	/** How closely it matched: to the letter, apart from typed quotes and dashes, or also apart from upper and lower case. */
	match: 'exact' | 'similar' | 'any-case';
}

export function indexesOf(text: string, wanted: string) {
	const indexes: number[] = [];
	for (let index = text.indexOf(wanted); index >= 0; index = text.indexOf(wanted, index + wanted.length)) indexes.push(index);
	return indexes;
}

/** Finds the one place a model means, also when it typed quotes, dashes or spaces differently than the document. */
export function findText(text: string, wanted: string): Found {
	const pattern = wanted.replaceAll('\u00AD', '').split(/\s+/).filter(Boolean).map(wordPattern).join('\\s+');
	if (!pattern) throw new Error('Give the words to replace as old_text.');
	const similar = (flags: string) => [...text.matchAll(new RegExp(pattern, flags))].map(match => ({start: match.index, end: match.index + match[0].length}));
	const attempts: [Found['match'], () => {start: number; end: number}[]][] = [
		['exact', () => indexesOf(text, wanted).map(start => ({start, end: start + wanted.length}))],
		['similar', () => similar('gu')],
		['any-case', () => similar('giu')],
	];
	for (const [match, find] of attempts) {
		const found = find();
		if (found.length > 1) throw new Error(`old_text appears ${found.length} times in this paragraph. Repeat it with more of the words around it.`);
		if (found[0]) return {...found[0], match};
	}
	throw new Error('The paragraph does not contain this old_text. Copy it exactly from the current text.');
}

/** The text with each form field as one character, and the same for what it should become. */
export function maskFields(text: string, fields: string[]) {
	let from = 0;
	let masked = '';
	const found = fields.flatMap((sample, field) => {
		const index = sample ? text.indexOf(sample, from) : -1;
		if (index < 0) return [];
		const mark = String.fromCharCode(FIRST_FIELD + field);
		masked += text.slice(from, index) + mark;
		from = index + sample.length;
		return [{field, sample, mark}];
	});
	return {
		text: masked + text.slice(from),
		fieldAt: (character: string | undefined) => found.find(({mark}) => mark === character),
		mask(other: string) {
			let start = 0;
			return found.reduce((result, {sample, mark}) => {
				const index = result.indexOf(sample, start);
				if (index < 0) return result;
				start = index + 1;
				return result.slice(0, index) + mark + result.slice(index + sample.length);
			}, other);
		},
		unmask: (other: string) => found.reduce((result, {sample, mark}) => result.replaceAll(mark, () => sample), other),
	};
}

const isSpace = (token: string) => /^\s+$/.test(token);
/** A replacement never joins changes over these: Word cannot write a line break or several fields at once. */
const isFixed = (token: string) => new RegExp(`[\\n${FIELD}]`).test(token);

function comparable(token: string, match: Found['match']) {
	if (match === 'exact') return token;
	const typed = token
		.replace(/[‘’‚‛]/g, "'")
		.replace(/[“”„‟«»]/g, '"')
		.replace(/[‐‑–—]/g, '-')
		.replace(/[^\S\n]+/g, ' ');
	return match === 'any-case' ? typed.toLowerCase() : typed;
}

interface Span {
	old: [number, number];
	next: [number, number];
}

/** The parts that differ, found by keeping as many words as possible. */
function differences(old: string[], next: string[]): Span[] {
	if (old.length * next.length > WHOLE_TABLE) return [{old: [0, old.length], next: [0, next.length]}];
	const width = next.length + 1;
	const kept = new Uint32Array((old.length + 1) * width);
	for (let i = old.length - 1; i >= 0; i--) {
		for (let j = next.length - 1; j >= 0; j--) {
			kept[i * width + j] =
				old[i] === next[j] ? kept[(i + 1) * width + j + 1]! + (isSpace(old[i]!) ? 1 : 4) : Math.max(kept[(i + 1) * width + j]!, kept[i * width + j + 1]!);
		}
	}
	const spans: Span[] = [];
	let i = 0;
	let j = 0;
	while (i < old.length || j < next.length) {
		const start: [number, number] = [i, j];
		while ((i < old.length || j < next.length) && !(i < old.length && j < next.length && old[i] === next[j])) {
			if (j >= next.length || (i < old.length && kept[(i + 1) * width + j]! >= kept[i * width + j + 1]!)) i++;
			else j++;
		}
		if (i > start[0] || j > start[1]) spans.push({old: [start[0], i], next: [start[1], j]});
		while (i < old.length && j < next.length && old[i] === next[j]) {
			i++;
			j++;
		}
	}
	return spans;
}

/** Joins changes with only a space between them, and all of them in a rewritten text, where the few words both texts share would only cut it up. */
function joined(spans: Span[], old: string[], next: string[]): Span[] {
	if (spans.length < 2) return spans;
	const words = (tokens: string[]) => tokens.filter(token => !isSpace(token)).length;
	const changed = spans.reduce((total, span) => total + words(old.slice(...span.old)), 0);
	const all = Math.max(words(old), words(next));
	if (words(old) - changed < all / 3 && ![...old, ...next].some(isFixed)) return [{old: [0, old.length], next: [0, next.length]}];

	return spans.reduce<Span[]>((result, span) => {
		const last = result.at(-1);
		const between = last && old.slice(last.old[1], span.old[0]);
		const around = last && [...old.slice(...last.old), ...old.slice(...span.old)];
		if (!between?.every(token => isSpace(token) && !isFixed(token)) || around!.some(isFixed)) return [...result, span];
		return [...result.slice(0, -1), {old: [last!.old[0], span.old[1]], next: [last!.next[0], span.next[1]]}];
	}, []);
}

/** The smallest changes that turn one text into the other, in whole words, so that Word marks only those as changed. */
export function changes(before: string, after: string, match: Found['match'] = 'exact'): Change[] {
	const split = (text: string) => text.match(/\n|[^\S\n]+|[\p{L}\p{N}\p{M}]+|./gsu) ?? [];
	const [old, next] = [split(before), split(after)];
	const [oldKeys, nextKeys] = [old, next].map(tokens => tokens.map(token => comparable(token, match))) as [string[], string[]];
	let head = 0;
	while (head < old.length && head < next.length && oldKeys[head] === nextKeys[head]) head++;
	let tail = 0;
	while (tail < old.length - head && tail < next.length - head && oldKeys[old.length - 1 - tail] === nextKeys[next.length - 1 - tail]) tail++;

	const middle = [oldKeys.slice(head, old.length - tail), nextKeys.slice(head, next.length - tail)] as const;
	const lengthOf = (tokens: string[]) => tokens.reduce((total, token) => total + token.length, 0);
	return joined(differences(...middle), ...middle).map(span => {
		while (span.old[1] > span.old[0] && span.next[1] > span.next[0] && middle[0][span.old[1] - 1] === middle[1][span.next[1] - 1]) {
			span.old[1]--;
			span.next[1]--;
		}
		const start = lengthOf(old.slice(0, head + span.old[0]));
		return {
			start,
			end: start + lengthOf(old.slice(head + span.old[0], head + span.old[1])),
			text: next.slice(head + span.next[0], head + span.next[1]).join(''),
		};
	});
}

export function applyChanges(text: string, all: Change[]) {
	return all.toReversed().reduce((result, {start, end, text: replacement}) => result.slice(0, start) + replacement + result.slice(end), text);
}

/** The one sentence an edit drops, which small models do when they only meant to change the one next to it. Several are a shorter version on purpose. */
export function droppedSentence(before: string, after: string) {
	const sentences = (text: string) => text.split(/(?<=[.!?])\s+/).filter(sentence => sentence.trim());
	const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? [];
	const old = sentences(before);
	if (!after.trim() || sentences(after).length !== old.length - 1) return undefined;
	const kept = new Set(words(after));
	const dropped = old.filter(sentence => {
		const all = words(sentence);
		return all.length && all.filter(word => kept.has(word)).length * 2 < all.length;
	});
	return dropped.length === 1 ? dropped[0] : undefined;
}

/** Leaves out sentences of a new text that stand right before or behind the passage anyway. Models add them to show where it ends. */
export function withoutRepeated(next: string, {start, end}: Found, text: string) {
	const old = text.slice(start, end);
	const isRepeated = (sentences: string, isBeside: boolean) => isBeside && /[.!?]$/.test(sentences) && !old.includes(sentences);
	const breaks = [...next.matchAll(/(?<=[.!?])\s+/g)];
	const last = breaks.find(({0: space, index}) => {
		const tail = next.slice(index + space.length).trimEnd();
		return isRepeated(tail, text.slice(end).trimStart().startsWith(tail));
	});
	const first = breaks.findLast(({index}) => {
		const head = next.slice(0, index).trimStart();
		return isRepeated(head, text.slice(0, start).trimEnd().endsWith(head));
	});
	const from = first ? first.index + first[0].length : 0;
	const to = last?.index ?? next.length;
	return from < to ? next.slice(from, to) : next;
}

/** Added words go to the end of the word before them, or to the start of the next one, and take over its formatting. */
export function place(text: string, change: Change): Placed | undefined {
	if (change.end > change.start) return {...change, at: 'Replace'};
	let {start, text: added} = change;
	while (start > 0 && /[^\S\n]/.test(text[start - 1]!) && added.at(-1) === text[start - 1]) {
		added = added.at(-1) + added.slice(0, -1);
		start--;
	}
	const before = text.slice(0, start).match(new RegExp(`[^\\s${FIELD}]+[^\\S\\n]*$`))?.[0];
	if (before) return {start: start - before.length, end: start, text: added, at: 'End'};
	const after = text.slice(start).match(new RegExp(`^[^\\S\\n]*[^\\s${FIELD}]+`))?.[0];
	return after ? {start, end: start + after.length, text: added, at: 'Start'} : undefined;
}
