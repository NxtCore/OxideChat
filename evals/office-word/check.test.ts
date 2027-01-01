import {expect, test} from 'bun:test';
import path from 'node:path';
import {check, type Parts} from './check.ts';

async function open(name: string): Promise<Parts> {
	const file = path.join(import.meta.dir, 'files', name);
	const parts = ['word/document.xml', 'word/_rels/document.xml.rels'];
	return Object.fromEntries(await Promise.all(parts.map(async part => [part, await Bun.$`unzip -p ${file} ${part}`.quiet().text()])));
}

const notice = await open('06-formatting-links.docx');
const edited = (...replacements: [string, string][]): Parts => {
	const xml = replacements.reduce((text, [from, to]) => {
		expect(text).toContain(from);
		return text.replace(from, () => to);
	}, notice['word/document.xml']!);
	return {...notice, 'word/document.xml': xml};
};
const run = (text: string, format = '', tag = 'w:t') => `<w:r>${format && `<w:rPr>${format}</w:rPr>`}<${tag} xml:space="preserve">${text}</${tag}></w:r>`;
const revised = (tag: string, content: string, author = 'Reader') => `<${tag} w:id="900" w:author="${author}" w:date="2026-12-01T09:00:00Z">${content}</${tag}>`;
const swap = (before: string, old: string, next: string, after: string, format = '', nextFormat = format) =>
	run(before, format) + revised('w:del', run(old, format, 'w:delText')) + revised('w:ins', run(next, nextFormat)) + run(after, format);

const task = {changes: [{from: ' before 1 June.', to: ' before 15 June.'}]};
const date = run(' before 1 June.');
const bold = '<w:b/><w:bCs/>';

test('a tracked edit of the right words passes', () => {
	expect(check(notice, edited([date, swap(' before ', '1', '15', ' June.')]), task)).toEqual({
		problems: [],
		changed: ['The Model A charger is recalled. Please stop using it immediately and register on our recall page before [-1-]{+15+} June.'],
	});
});

test('an unchanged or wrongly changed text is found', () => {
	expect(check(notice, notice, task).problems).toEqual([expect.stringContaining('should read')]);
	expect(check(notice, edited([date, swap(' before ', '1', '16', ' June.')]), task).problems).toEqual([expect.stringContaining('should read')]);
});

test('a change outside of the task is found', () => {
	const {problems} = check(notice, edited([date, swap(' before ', '1', '15', ' June.')], [run(' within ten days.'), swap(' within ', 'ten', 'two', ' days.')]), task);
	expect(problems).toEqual(['"Customers receive a free replacement within two days." should read "Customers receive a free replacement within ten days."']);
});

test('an edit without tracking is found', () => {
	expect(check(notice, edited([date, run(' before 15 June.')]), task).problems).toEqual([expect.stringMatching(/^After rejecting all changes, .* reads /)]);
});

test('lost formatting, links and lists are found', async () => {
	expect(check(notice, edited([run('Model A', bold), run('Model A')]), {}).problems).toEqual([expect.stringContaining('instead of "b" from "Model A')]);
	const links = notice['word/_rels/document.xml.rels']!.replace('https://example.com/recall', 'https://example.com/other');
	expect(check(notice, {...notice, 'word/_rels/document.xml.rels': links}, {}).problems).toEqual([expect.stringContaining('link to https://example.com/other')]);

	const rules = await open('03-nested-lists.docx');
	const level = {...rules, 'word/document.xml': rules['word/document.xml']!.replace('<w:ilvl w:val="1"/>', '<w:ilvl w:val="0"/>')};
	expect(check(rules, level, {}).problems).toEqual([expect.stringMatching(/level 0 instead of .*level 1/)]);
});

test('new words with another format than the text around them are found', () => {
	const replaced = (format: string) => edited([run('free replacement', bold), swap('', 'free replacement', 'full refund', '', bold, format)]);
	expect(check(notice, replaced(bold), {}).problems).toEqual([]);
	expect(check(notice, replaced('<w:i/>'), {}).problems).toEqual([expect.stringContaining('New text is formatted as "i"')]);
});

test('added paragraphs disappear when they are rejected', () => {
	const added = `<w:p><w:pPr><w:rPr>${revised('w:ins', '')}</w:rPr></w:pPr>${revised('w:ins', run('New.'))}</w:p>`;
	expect(check(notice, edited(['<w:body>', `<w:body>${added}`]), {})).toEqual({problems: [], changed: ['{+New.+}{+¶+}']});
});

test('the changes of other people stay', async () => {
	const contract = await open('01-contract-tracked-changes.docx');
	expect(check(contract, contract, {})).toEqual({problems: [], changed: []});
	const accepted = {...contract, 'word/document.xml': contract['word/document.xml']!.replace(/<w:ins [^>]*>(.*?)<\/w:ins>/, '$1')};
	expect(check(contract, accepted, {}).problems).toEqual([expect.stringContaining('inserted by')]);
});

test('text that must go is found', () => {
	expect(check(notice, notice, {never: ['Model A']}).problems).toEqual(['The document still contains "Model A"']);
});
