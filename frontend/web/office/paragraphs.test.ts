import {expect, test} from 'bun:test';
import {outline, paragraphsOf, read, search} from './paragraphs';
import type {WordParagraph} from './paragraphs';

const BODY_TEXT = 10;
let count = 0;

function paragraph(text: string, own: Partial<WordParagraph> = {}): WordParagraph {
	const uniqueLocalId = `${(++count).toString(16).padStart(8, '0').toUpperCase()}-0000-4000-8000-000000000000`;
	return {uniqueLocalId, text, styleBuiltIn: 'Normal', outlineLevel: BODY_TEXT, tableNestingLevel: 0, ...own};
}

const heading = (text: string, level: number) => paragraph(text, {styleBuiltIn: `Heading${level}`, outlineLevel: level});

const contract = paragraphsOf([
	heading('Rental contract', 1),
	paragraph('Between the landlord and the tenant.'),
	heading('Term', 2),
	paragraph('The notice\u00A0period is ninety days.'),
	paragraph(''),
	heading('Exceptions', 3),
	paragraph('The landlord’s long-term guests.'),
	heading('Rent', 2),
	paragraph('900 euros\r', {tableNestingLevel: 1, table: 1}),
]);
const id = (text: string) => contract.find(item => item.text.startsWith(text))!.id;
const texts = (result: {paragraphs: {text: string}[]}) => result.paragraphs.map(({text}) => text);

test('the outline lists headings with short IDs and leaves empty paragraphs out', () => {
	const result = outline(contract, {});
	expect(result.paragraphs).toBe(8);
	expect(result.headings).toEqual([
		{id: id('Rental'), level: 1, text: 'Rental contract'},
		{id: id('Term'), level: 2, text: 'Term'},
		{id: id('Exceptions'), level: 3, text: 'Exceptions'},
		{id: contract[6]!.id, level: 2, text: 'Rent'},
	]);
	expect(id('Term')).toMatch(/^[0-9a-f]{8}$/);
});

test('a section holds its subsections and ends at the next heading of its level', () => {
	expect(texts(read(contract, {section: id('Term')}))).toEqual(['Term', 'The notice\u00A0period is ninety days.', 'Exceptions', 'The landlord’s long-term guests.']);
	expect(texts(read(contract, {section: id('Exceptions')}))).toEqual(['Exceptions', 'The landlord’s long-term guests.']);
	expect(read(contract, {section: contract[6]!.id}).paragraphs[1]).toEqual({id: contract[7]!.id, table: 1, text: '900 euros'});
	expect(texts(read(contract, {section: id('The notice')}))).toEqual(['The notice\u00A0period is ninety days.']);
	expect(read(contract, {}).paragraphs).toHaveLength(8);
});

test('an ID that no longer fits says what to do', () => {
	expect(() => read(contract, {from: 'ffffffff'})).toThrow('Read the outline or search again');
	expect(() => read(contract, {section: id('Exceptions'), from: id('Between')})).toThrow('not in section');
});

test('IDs that start the same stay whole, and case does not matter', () => {
	const twins = paragraphsOf(['A', 'B'].map(text => paragraph(text, {uniqueLocalId: `AAAAAAAA-0000-4000-8000-00000000000${text}`})));
	expect(twins[1]!.id).toBe('aaaaaaaa-0000-4000-8000-00000000000b');
	expect(texts(read(twins, {from: 'AAAAAAAA-0000-4000-8000-00000000000B'}))).toEqual(['B']);
});

test('a long document is read in parts without a gap', () => {
	const long = paragraphsOf(Array.from({length: 100}, (_, index) => paragraph(`${index} `.padEnd(900, 'x'))));
	const seen: string[] = [];
	let from: string | undefined;
	do {
		const result = read(long, {from});
		expect(JSON.stringify(result).length).toBeLessThan(22_000);
		seen.push(...result.paragraphs.map(item => item.id));
		from = result.next;
	} while (from);
	expect(seen).toEqual(long.map(item => item.id));
});

test('a paragraph longer than one result is cut and the next one still follows', () => {
	const long = paragraphsOf([paragraph('a'.repeat(19_999) + '😀'), paragraph('After')]);
	const result = read(long, {});
	expect(result.paragraphs).toEqual([{id: long[0]!.id, text: 'a'.repeat(19_999), cut: true}]);
	expect(texts(read(long, {from: result.next}))).toEqual(['After']);
});

test('outline levels count only when they tell paragraphs apart', () => {
	const custom = [paragraph('Chapter', {styleBuiltIn: 'Other', outlineLevel: 1}), paragraph('Text')];
	expect(outline(paragraphsOf(custom), {}).headings).toHaveLength(1);
	expect(outline(paragraphsOf(custom.map(item => ({...item, outlineLevel: 1}))), {}).headings).toHaveLength(0);
});

test('a search finds the phrase however Word typed it, with the heading above', () => {
	expect(search(contract, {query: 'NOTICE period'})).toEqual({
		total: 1,
		matches: [{id: id('The notice'), text: 'The notice\u00A0period is ninety days.', section: {id: id('Term'), text: 'Term'}}],
	});
	expect(search(contract, {query: "landlord's long‑term"}).total).toBe(1);
	expect(search(paragraphsOf([paragraph('Kün\u00ADdigung')]), {query: 'kündigung'}).total).toBe(1);
	expect(search(contract, {query: 'a (b'}).total).toBe(0);
	expect(() => search(contract, {query: ' '})).toThrow('Give the words');
});

test('without the phrase a search finds paragraphs with all of its words', () => {
	expect(search(contract, {query: 'tenant landlord'}).matches.map(({id}) => id)).toEqual([id('Between')]);
});

test('many matches are counted and come as excerpts', () => {
	const many = paragraphsOf(Array.from({length: 30}, () => paragraph(`${'a'.repeat(300)} needle ${'b'.repeat(300)}`)));
	const result = search(many, {query: 'needle'});
	expect(result.total).toBe(30);
	expect(result.matches).toHaveLength(20);
	expect(result.matches[0]!.text).toBe(`…${'a'.repeat(99)} needle ${'b'.repeat(99)}…`);
});
