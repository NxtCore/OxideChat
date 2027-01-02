import {DOMParser} from 'linkedom';
import path from 'node:path';
import type {Change, Task} from './files.ts';

/** The XML files of a document by their path in it. */
export type Parts = Record<string, string>;

interface Revision {
	kind: 'inserted' | 'deleted';
	author: string;
}

interface Character {
	text: string;
	format: string;
	revision?: Revision;
}

interface Paragraph {
	/** Style, list level and whether it is in a table. */
	kind: string;
	characters: Character[];
	/** Set when the end of the paragraph itself is tracked. */
	revision?: Revision;
}

export interface Result {
	problems: string[];
	/** Every changed paragraph, with `[-deleted-]` and `{+inserted+}` words. */
	changed: string[];
}

const SKIPPED = new Set(['w:pPr', 'w:rPr', 'w:sdtPr', 'w:instrText', 'mc:Fallback']);
const SIGNS: Record<string, string> = {'w:tab': '\t', 'w:br': '\n', 'w:cr': '\n', 'w:noBreakHyphen': '-', 'w:footnoteReference': '¹', 'w:drawing': '▣'};
const FORMATS = ['w:b', 'w:i', 'w:u', 'w:strike', 'w:vertAlign', 'w:color', 'w:highlight', 'w:rStyle'];
const TEXT_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/;
const MAIN = 'word/document.xml';

const child = (node: Element | undefined, name: string) => [...(node?.children ?? [])].find(({nodeName}) => nodeName === name);
const value = (node: Element | undefined) => node?.getAttribute('w:val') ?? '';

function linksOf(parts: Parts, name: string) {
	const rels = parts[name.replace('word/', 'word/_rels/') + '.rels'] ?? '';
	return new Map([...rels.matchAll(/<Relationship [^>]*>/g)].map(([tag]) => [tag.match(/ Id="([^"]*)"/)?.[1], tag.match(/ Target="([^"]*)"/)?.[1] ?? '']));
}

/** The paragraphs of one part, character by character, so that it does not matter how Word cut the text into runs. */
function readPart(parts: Parts, name: string): Paragraph[] {
	const links = linksOf(parts, name);
	const lists: string[] = [];
	const paragraphs: Paragraph[] = [];
	const revisionOf = (node: Element): Revision | undefined => {
		const kind = {'w:ins': 'inserted', 'w:moveTo': 'inserted', 'w:del': 'deleted', 'w:moveFrom': 'deleted'}[node.nodeName] as Revision['kind'] | undefined;
		return kind && {kind, author: node.getAttribute('w:author') ?? ''};
	};

	const visit = (node: Element, at: {paragraph?: Paragraph; revision?: Revision; link: string; format: string; tables: number}) => {
		if (SKIPPED.has(node.nodeName)) return;
		const add = (text: string) => at.paragraph?.characters.push(...[...text].map(character => ({text: character, format: at.format, revision: at.revision})));
		if (node.nodeName === 'w:t' || node.nodeName === 'w:delText') return void add(node.textContent ?? '');
		if (SIGNS[node.nodeName]) add(SIGNS[node.nodeName]!);
		let next = {...at, revision: revisionOf(node) ?? at.revision};
		if (node.nodeName === 'w:tbl') next.tables++;
		if (node.nodeName === 'w:hyperlink') next.link = links.get(node.getAttribute('r:id') ?? '') ?? node.getAttribute('w:anchor') ?? '';
		if (node.nodeName === 'w:r') next.format = [formatOf(child(node, 'w:rPr')), next.link && `link to ${next.link}`].filter(Boolean).join(', ');
		if (node.nodeName === 'w:p') {
			const properties = child(node, 'w:pPr');
			const mark = [...(child(properties, 'w:rPr')?.children ?? [])].map(revisionOf).find(Boolean);
			next.paragraph = {kind: kindOf(properties, lists, at.tables), characters: [], revision: mark};
			paragraphs.push(next.paragraph);
		}
		for (const inner of node.children) visit(inner, next);
	};
	visit(new DOMParser().parseFromString(parts[name]!, 'text/xml').documentElement as unknown as Element, {link: '', format: '', tables: 0});
	return name === MAIN ? paragraphs : paragraphs.filter(({characters}) => characters.length);
}

function formatOf(properties: Element | undefined) {
	return FORMATS.flatMap(name => {
		const found = child(properties, name);
		const set = value(found);
		if (!found || ['0', 'false', 'none', 'auto', 'baseline'].includes(set)) return [];
		return [name.slice(2) + (set && !['1', 'true'].includes(set) ? ` ${set}` : '')];
	}).join(', ');
}

function kindOf(properties: Element | undefined, lists: string[], tables: number) {
	const list = child(properties, 'w:numPr');
	const number = value(child(list, 'w:numId'));
	if (number && !lists.includes(number)) lists.push(number);
	return [
		value(child(properties, 'w:pStyle')) || 'Normal',
		number && `list ${lists.indexOf(number) + 1} level ${value(child(list, 'w:ilvl')) || 0}`,
		tables && 'in a table',
	]
		.filter(Boolean)
		.join(', ');
}

/** The document after accepting (`deleted` goes) or rejecting (`inserted` goes) the revisions that are not in the original file. */
function without(kind: Revision['kind'], paragraphs: Paragraph[], others: Set<string>): Paragraph[] {
	const isNew = (revision: Revision | undefined) => revision && !others.has(revision.author);
	const result: Paragraph[] = [];
	let joined: Character[] = [];
	for (const paragraph of paragraphs) {
		const characters = paragraph.characters
			.filter(({revision}) => !(isNew(revision) && revision!.kind === kind))
			.map(({text, format, revision}) => ({text, format: revision && !isNew(revision) ? `${format} (${revision.kind} by ${revision.author})` : format}));
		joined.push(...characters);
		if (isNew(paragraph.revision) && paragraph.revision!.kind === kind) continue;
		result.push({kind: paragraph.kind, characters: joined});
		joined = [];
	}
	return result;
}

const textOf = ({characters}: Paragraph) => characters.map(({text}) => text).join('');
const authorsOf = (paragraphs: Paragraph[]) =>
	paragraphs
		.flatMap(({characters, revision}) => [...characters.map(character => character.revision), revision])
		.flatMap(revision => (revision ? [revision.author] : []));

function marked(paragraph: Paragraph, others: Set<string>) {
	const isNew = (revision: Revision | undefined) => revision && !others.has(revision.author);
	const signs = {inserted: ['{+', '+}'], deleted: ['[-', '-]']};
	let text = '';
	let open: Revision['kind'] | undefined;
	for (const {text: character, revision} of [...paragraph.characters, {text: '', format: '', revision: undefined}]) {
		const kind = isNew(revision) ? revision!.kind : undefined;
		if (kind !== open) text += (open ? signs[open][1] : '') + (kind ? signs[kind][0] : '');
		open = kind;
		text += character;
	}
	const mark = isNew(paragraph.revision) ? paragraph.revision!.kind : undefined;
	return mark || /\{\+|\[-/.test(text) ? text + (mark ? signs[mark].join('¶') : '') : undefined;
}

/** Where two versions of the same part differ, in the order text, style and list, formatting. */
function differences(expected: Paragraph[], actual: Paragraph[], where: string): string[] {
	if (expected.length !== actual.length) return [`${where} there are ${actual.length} paragraphs instead of ${expected.length}`];
	return expected.flatMap((paragraph, index) => {
		const other = actual[index]!;
		const text = textOf(paragraph);
		if (text !== textOf(other)) return [`${where} "${text}" reads "${textOf(other)}"`];
		if (paragraph.kind !== other.kind) return [`${where} "${text}" is ${other.kind} instead of ${paragraph.kind}`];
		const at = paragraph.characters.findIndex(({format}, position) => format !== other.characters[position]!.format);
		return at < 0
			? []
			: [`${where} "${text}" is formatted as "${other.characters[at]!.format}" instead of "${paragraph.characters[at]!.format}" from "${text.slice(at, at + 20)}"`];
	});
}

function applyChange(texts: string[], {under, from, to}: Change) {
	const start = under ? texts.indexOf(under) + 1 : 0;
	const index = texts.findIndex((text, position) => position >= start && text.includes(from));
	return texts.map((text, position) => (position === index ? text.replace(from, () => to) : text));
}

/** New words must look like the words they replace, or like the ones next to them. */
function strayFormats({characters}: Paragraph, others: Set<string>) {
	const isNew = ({revision}: Character) => revision?.kind === 'inserted' && !others.has(revision.author);
	const kept = characters.filter(character => !isNew(character)).map(({format}) => format);
	if (!kept.length) return [];
	const stray = characters.find(character => isNew(character) && character.text.trim() && !kept.includes(character.format));
	return stray ? [`New text is formatted as "${stray.format}", unlike the rest of "${characters.map(({text}) => text).join('')}"`] : [];
}

/** Compares a saved document with the file it started from. */
export function check(original: Parts, saved: Parts, task: Pick<Task, 'changes' | 'never'>): Result {
	const names = Object.keys(original).filter(name => TEXT_PARTS.test(name));
	const sources = names.map(name => readPart(original, name));
	const others = new Set(sources.flatMap(authorsOf));
	const problems: string[] = [];
	const changed: string[] = [];
	names.forEach((name, index) => {
		const where = name === MAIN ? '' : `In ${path.basename(name, '.xml')},`;
		if (!saved[name]) return void problems.push(`${name} is missing`);
		const now = readPart(saved, name);
		const source = without('inserted', sources[index]!, others);
		problems.push(...differences(source, without('inserted', now, others), `${where} After rejecting all changes,`.trim()));
		problems.push(...now.flatMap(paragraph => strayFormats(paragraph, others)));
		changed.push(...now.flatMap(paragraph => marked(paragraph, others) ?? []).map(text => `${where} ${text}`.trim()));

		const accepted = without('deleted', now, others).map(textOf);
		for (const text of task.never ?? []) if (accepted.some(paragraph => paragraph.includes(text))) problems.push(`The document still contains "${text}"`);
		if (name !== MAIN || !task.changes) return;
		const expected = task.changes.reduce(applyChange, source.map(textOf));
		if (expected.length !== accepted.length) problems.push(`There are ${accepted.length} paragraphs instead of ${expected.length}`);
		else expected.forEach((text, position) => text !== accepted[position] && problems.push(`"${accepted[position]}" should read "${text}"`));
	});
	return {problems: [...new Set(problems)], changed};
}

async function readDocx(file: string): Promise<Parts> {
	const names = (await Bun.$`unzip -Z1 ${file}`.quiet().text()).split('\n').filter(name => TEXT_PARTS.test(name) || /^word\/_rels\//.test(name));
	return Object.fromEntries(await Promise.all(names.map(async name => [name, await Bun.$`unzip -p ${file} ${name}`.quiet().text()])));
}

if (import.meta.main) {
	const files: {file: string; tasks: Task[]}[] = await Bun.file(path.join(import.meta.dir, 'tasks.json')).json();
	const all = files.flatMap(({file, tasks}) => tasks.map(task => ({file, task})));
	let failed = 0;
	for (const saved of process.argv.slice(2)) {
		const name = path.basename(saved, '.docx');
		const found = all.filter(({task}) => name === task.id || name.startsWith(`${task.id}-`)).sort((a, b) => b.task.id.length - a.task.id.length)[0];
		if (!found) throw new Error(`${saved}: start the file name with the ID of its task`);
		const {problems, changed} = check(await readDocx(path.join(import.meta.dir, found.file)), await readDocx(saved), found.task);
		if (found.task.changes?.length && !changed.length) problems.unshift('Nothing was changed');
		if (problems.length) failed++;
		console.log(`${problems.length ? 'FAILED' : 'ok'}  ${name}`);
		for (const problem of problems) console.log(`  problem: ${problem}`);
		for (const text of changed) console.log(`  changed: ${text}`);
		if (found.task.review) console.log(`  by hand: ${found.task.review}`);
	}
	if (!process.argv[2]) console.log('Usage: bun run check <saved .docx files>, each named after its task, such as edit-item-nano-1.docx');
	process.exit(failed || !process.argv[2] ? 1 : 0);
}
