import {beforeAll, beforeEach, expect, test} from 'bun:test';
import {DOMParser} from 'linkedom';
import {fakeWord} from './fakeWord';
import {runWordTool} from './word';

const scope = globalThis as any;

beforeAll(() => {
	fakeWord(scope);
	Object.assign(scope, {DOMParser, Office: {context: {requirements: {isSetSupported: () => false}}}});
});

beforeEach(() => {
	scope.wordDocument.document.changeTrackingMode = 'Off';
});

const id = (number: number) => String(number).padStart(8, '0');
const open = (...texts: string[]) => scope.wordDocument.open(texts);
const call = (name: string, args = {}) => runWordTool(name, args, () => true) as Promise<any>;
const edit = async (...edits: [number | string, string, string][]) =>
	(
		await call('word_edit', {
			edits: edits.map(([paragraph, old_text, new_text]) => ({id: typeof paragraph === 'number' ? id(paragraph) : paragraph, old_text, new_text})),
		})
	).edits;
const written = () => scope.wordDocument.read();

const REVENUE = ['# Revenue', '| *Region* | *Q2* | *Q3* |', '| North | 410 | 492 |', '| West | 250 | 275 |', 'Unaudited.'];

test('a table reads row by row, and one cell can be changed', async () => {
	open(...REVENUE);
	expect((await call('word_read_document')).paragraphs).toEqual([
		{id: id(1), level: 1, text: 'Revenue'},
		{id: id(2), table: 1, text: 'Region | Q2 | Q3'},
		{id: id(5), table: 1, text: 'North | 410 | 492'},
		{id: id(8), table: 1, text: 'West | 250 | 275'},
		{id: id(11), text: 'Unaudited.'},
	]);
	expect(await edit([5, '410', '420'], [5, 'North | 420 | 492', '| North | 420 | 500 |'])).toEqual([
		{id: id(5), text: 'North | 420 | 492'},
		{id: id(5), text: 'North | 420 | 500'},
	]);
	expect(written()[2]).toBe('| North | [-410-]{+420+} | [-492-]{+500+} |');
});

test('rows are added and removed like paragraphs, and never as columns', async () => {
	open(...REVENUE);
	expect(await edit([8, '275', '275\nEast | 100 | 130'], [2, 'Region | Q2 | Q3', 'Region | Q2 | Q3\n| South | 380 | 399 |'], [5, 'North | 410 | 492', ''])).toEqual([
		{id: id(8), text: 'West | 250 | 275', added: [{id: id(12), text: 'East | 100 | 130'}]},
		{id: id(2), text: 'Region | Q2 | Q3', added: [{id: id(15), text: 'South | 380 | 399'}]},
		{id: id(5), text: '', removed: 'North | 410 | 492'},
	]);
	const now = [
		'# Revenue',
		'| *Region* | *Q2* | *Q3* |',
		'+ | {+South+} | {+380+} | {+399+} |',
		'- | [-North-] | [-410-] | [-492-] |',
		'| West | 250 | 275 |',
		'+ | {+East+} | {+100+} | {+130+} |',
		'Unaudited.',
	];
	expect(written()).toEqual(now);
	expect(await edit([8, 'West', 'West | new'], [8, '275', '275\nEast | 1 | 2 | 3'])).toMatchObject([
		{error: expect.stringContaining('has 3 cells, as named in the first row: Region | Q2 | Q3')},
		{error: expect.stringContaining('it has 4: East | 1 | 2 | 3')},
	]);
	expect(written()).toEqual(now);
	expect(await edit([8, '275', '275\nSum | 660'])).toMatchObject([
		{added: [{id: id(18), text: 'Sum | 660 | '}], note: expect.stringContaining('cell for Q3 is empty')},
	]);
	expect(await edit([18, 'Sum | 660', 'Sum | 660 | 767'])).toMatchObject([{text: 'Sum | 660 | 767'}]);
});

test('a line break written as a backslash and an n is one', async () => {
	open(...REVENUE, 'Stored in C:.');
	await edit([8, '275', '275\\nEast | 100 | 130'], [11, 'Unaudited.', 'Unaudited.\\nand late.'], [12, 'C:', 'C:\\new']);
	expect(written().slice(4)).toEqual(['+ | {+East+} | {+100+} | {+130+} |', 'Unaudited.', '+ {+and late.+}', 'Stored in C:{+\\new+}.']);
});

test('a row is added although the model names the columns, another row or the paragraph above', async () => {
	open('# Open positions', '| Role | Pay (EUR) |', '| Cook | 10 |');
	expect(await edit([2, 'Cook | 10', 'Cook | 10\nRole: Driver | Pay 12'])).toMatchObject([{id: id(4), added: [{text: 'Driver | 12'}]}]);
	expect(await edit([1, 'Open positions', 'Open positions\n\nBaker | 11'])).toMatchObject([{error: expect.stringContaining(`id ${id(6)}, old_text "Driver | 12"`)}]);
	expect(written()).toEqual(['# Open positions', '| Role | Pay (EUR) |', '| Cook | 10 |', '+ | {+Driver+} | {+12+} |']);
});

test('cells with several paragraphs or a heading are read and edited one by one', async () => {
	open('| # Skills // Sales // Teamwork | Berlin |', '| One | Two |');
	expect((await call('word_read_document')).paragraphs).toEqual([
		{id: id(1), level: 1, table: 1, text: 'Skills'},
		{id: id(2), table: 1, text: 'Sales'},
		{id: id(3), table: 1, text: 'Teamwork'},
		{id: id(4), table: 1, text: 'Berlin'},
		{id: id(5), table: 1, text: 'One | Two'},
	]);
	expect(await edit([3, 'Teamwork', 'Team work'], [1, 'Skills', ''])).toMatchObject([{text: 'Team work'}, {text: ''}]);
	expect(written()).toEqual(['| - # [-Skills-] // Sales // [-Teamwork-]{+Team work+} | Berlin |', '| One | Two |']);
	expect(await edit([2, 'Sales', ''], [4, 'Berlin', ''], [5, 'Two', ''])).toMatchObject([{text: ''}, {text: ''}, {text: 'One | '}]);
	expect(written()[1]).toBe('| One | [-Two-] |');
});

test('a section is removed with a whole table in it, but not with half of one', async () => {
	open(...REVENUE, '# Hiring', 'Later.');
	expect(await edit([1, 'Revenue', ''])).toMatchObject([{text: '', note: expect.stringContaining('removed with it')}]);
	expect(written()).toEqual([
		'- # [-Revenue-]',
		'- | *[-Region-]* | *[-Q2-]* | *[-Q3-]* |',
		'- | [-North-] | [-410-] | [-492-] |',
		'- | [-West-] | [-250-] | [-275-] |',
		'- [-Unaudited.-]',
		'# Hiring',
		'Later.',
	]);
	const page = ['# Profile', 'Curious.', '| # Skills // Sales | # Education // College |'];
	open(...page);
	expect(await edit([1, 'Profile', ''])).toMatchObject([{text: ''}]);
	expect(written()).toEqual(['- # [-Profile-]', '- [-Curious.-]', page[2]]);
	open('# Profile', '| ## Skills // Sales | # Education // College |');
	expect(await edit([1, 'Profile', ''])).toMatchObject([{error: expect.stringContaining('ends within a table')}]);
	await edit([4, 'Education', '']);
	expect(written()).toEqual(['# Profile', '| ## Skills // Sales | - # [-Education-] // - [-College-] |']);
});

test('a new table and new headings and bullets do not show the marks of the chat', async () => {
	open('Prices follow.', 'End.');
	expect(await edit([1, 'Prices follow.', 'Prices follow.\n| Item | Price |\n|---|---|\n| Pen | 2 |\nAll in euros.\n## Terms\n- Cash\nThanks.'])).toMatchObject([
		{id: id(1), text: 'Prices follow.', added: [{text: 'Item | Price\nPen | 2'}, {text: 'All in euros.'}, {text: 'Terms'}, {text: 'Cash'}, {text: 'Thanks.'}]},
	]);
	expect(written()).toEqual([
		'Prices follow.',
		'+ | {+Item+} | {+Price+} |',
		'+ | {+Pen+} | {+2+} |',
		'+ {+All in euros.+}',
		'+ ## {+Terms+}',
		'+ - {+Cash+}',
		'+ {+Thanks.+}',
		'End.',
	]);
});

const RULES = [
	'1. Access',
	'  1. Everyone gets a card.',
	'    1. Ask the desk.',
	'1. Visitors',
	'  1. Visitors sign in.',
	'  1. Visitors are accompanied.',
	'- Photo ID',
];

test('list items have their number, which also finds them', async () => {
	open(...RULES);
	expect((await call('word_read_document')).paragraphs.slice(1)).toEqual([
		{id: id(2), list: '1.1', list_level: 2, text: 'Everyone gets a card.'},
		{id: id(3), list: '1.1.1', list_level: 3, text: 'Ask the desk.'},
		{id: id(4), list: '2.', text: 'Visitors'},
		{id: id(5), list: '2.1', list_level: 2, text: 'Visitors sign in.'},
		{id: id(6), list: '2.2', list_level: 2, text: 'Visitors are accompanied.'},
		{id: id(7), list: '•', text: 'Photo ID'},
	]);
	expect((await call('word_search', {query: '2.1'})).matches).toMatchObject([{id: id(5), text: 'Visitors sign in.'}]);
	expect((await call('word_search', {query: '1.1.1 desk'})).matches).toMatchObject([{id: id(3)}]);
});

test('a new list item keeps the level, and its number is left to Word', async () => {
	open(...RULES);
	expect(await edit([5, '2.1 Visitors sign in.', '2.1 Visitors sign in.\n2.2 Visitors wear a badge.'])).toMatchObject([
		{list: '2.1', text: 'Visitors sign in.', added: [{list: '2.2', text: 'Visitors wear a badge.'}]},
	]);
	expect(await edit([6, 'Visitors are', '2.1: All visitors are'])).toMatchObject([{list: '2.3', text: 'All visitors are accompanied.'}]);
	await edit([7, 'Photo ID', 'Photo ID\n- Contract\n  - signed\n3.5 litres of water']);
	expect(written().slice(3)).toEqual([
		'2. Visitors',
		'  2.1. Visitors sign in.',
		'+   2.2. {+Visitors wear a badge.+}',
		'  2.3. [-Visitors-]{+All visitors+} are accompanied.',
		'- Photo ID',
		'+ - {+Contract+}',
		'+   - {+signed+}',
		'+ - {+3.5 litres of water+}',
	]);
});

test('a list item goes where its typed number belongs', async () => {
	open(...RULES);
	await edit([6, 'Visitors are accompanied.', 'Visitors are accompanied.\n2.2 Visitors wear a badge.']);
	expect(
		await edit([2, 'Everyone gets a card.', 'Everyone gets a card. **1.2: Nobody lends it.**'], [3, 'desk', 'front desk'], [2, 'Everyone', 'Everybody'])
	).toMatchObject([{added: [{text: 'Nobody lends it.'}]}, {text: 'Ask the front desk.'}, {text: 'Everybody gets a card.'}]);
	expect(written().slice(0, 7)).toEqual([
		'1. Access',
		'  1.1. [-Everyone-]{+Everybody+} gets a card.',
		'    1.1.1. Ask the{+ front+} desk.',
		'+   1.2. {+Nobody lends it.+}',
		'2. Visitors',
		'  2.1. Visitors sign in.',
		'+   2.2. {+Visitors wear a badge.+}',
	]);
	const [first] = await edit([5, 'Visitors sign in.', 'Visitors sign in. They also sign out.']);
	expect(first).toMatchObject({text: 'Visitors sign in. They also sign out.', note: expect.stringContaining('new item')});
	expect(await edit([5, ' They also sign out.', '\nThey also sign out.'])).toMatchObject([{text: 'Visitors sign in.', added: [{text: 'They also sign out.'}]}]);
});

test('headers, footers and footnotes are read and edited, each where it belongs', async () => {
	open('# Method', 'We asked 240 people[^Employees in production were not asked.]. Most agreed.', '# End');
	scope.wordDocument.addHeader(['Project Lark']);
	scope.wordDocument.addHeader(['Version 0.3'], {isFooter: true});
	scope.wordDocument.addHeader(['Cover'], {type: 'FirstPage'});
	const {paragraphs} = await call('word_read_document');
	expect(paragraphs).toEqual([
		{id: id(4), in: 'header', text: 'Project Lark'},
		{id: id(5), in: 'footer', text: 'Version 0.3'},
		{id: id(6), in: 'first page header', text: 'Cover'},
		{id: id(1), level: 1, text: 'Method'},
		{id: id(2), text: 'We asked 240 people. Most agreed.'},
		{id: 'f0000001', in: 'footnote 1', text: 'Employees in production were not asked.'},
		{id: id(3), level: 1, text: 'End'},
	]);
	expect((await call('word_read_document', {section: id(1)})).paragraphs).toHaveLength(3);
	expect((await call('word_search', {query: 'production'})).matches[0]).toMatchObject({in: 'footnote 1', section: {text: 'Method'}});

	expect(await edit([4, 'Lark', 'Heron'], ['f0000001', 'production', 'the factory'], [2, '240', '250'])).toMatchObject([
		{text: 'Project Heron'},
		{text: 'Employees in the factory were not asked.'},
		{text: 'We asked 250 people. Most agreed.'},
	]);
	expect(scope.wordDocument.readHeaders()[0]).toEqual(['Project [-Lark-]{+Heron+}']);
	expect(written()[1]).toBe('We asked [-240-]{+250+} people[^Employees in [-production-]{+the factory+} were not asked.]. Most agreed.');
	await edit([1, 'Method', '']);
	expect(written()[0]).toBe('- # [-Method-]');
	expect(written()[2]).toBe('# End');
});

test('words are never replaced together with the footnote between them', async () => {
	const texts = ['We asked 240 people[^In March.]. Most agreed.'];
	open(...texts);
	expect(await edit([1, 'We asked 240 people. Most agreed.', 'Nobody was ever questioned about it.'])).toMatchObject([
		{error: expect.stringContaining('holds a footnote')},
	]);
	expect(written()).toEqual(texts);
	await edit([1, 'We asked 240 people. Most agreed.', 'We asked 240 employees. Most agreed.']);
	expect(written()).toEqual(['We asked 240 [-people-]{+employees+}[^In March.]. Most agreed.']);
});

test('an empty document and an empty paragraph can be written into', async () => {
	open('');
	const how = {empty_paragraph: id(1), note: expect.stringContaining('empty old_text')};
	expect(await call('word_read_outline')).toMatchObject({paragraphs: 0, ...how});
	expect(await call('word_read_document')).toMatchObject({paragraphs: [], ...how});
	expect(await call('word_search', {query: 'x'})).toMatchObject({total: 0, ...how});
	expect(await call('word_read_selection')).toMatchObject({cursor: {id: id(1), text: ''}, note: expect.stringContaining('empty paragraph')});
	expect(await edit([1, '', '# Report\n\nAll is **well**.\n- One\nBye.'])).toMatchObject([
		{text: 'Report', added: [{text: 'All is well.'}, {text: 'One'}, {text: 'Bye.'}]},
	]);
	expect(written()).toEqual(['# {+Report+}', '+ {+All is well.+}', '+ - {+One+}', '+ {+Bye.+}']);

	open('');
	await edit([1, '', '| A | B |\n| 1 | 2 |\nDone.']);
	expect(written()).toEqual(['', '+ | {+A+} | {+B+} |', '+ | {+1+} | {+2+} |', '+ {+Done.+}']);

	open('Dear team,', '', 'Regards');
	scope.wordDocument.putCursor(1);
	expect(await call('word_read_selection')).toMatchObject({cursor: {id: id(2), text: ''}});
	expect(await edit([2, 'x', 'Hello.'], [2, '', ''], [2, '', 'Hello.'])).toMatchObject([
		{error: expect.stringContaining('leave old_text empty')},
		{error: expect.stringContaining('empty already')},
		{text: 'Hello.'},
	]);
	expect(written()).toEqual(['Dear team,', '{+Hello.+}', 'Regards']);
});

test('comments and open changes are listed with their authors', async () => {
	open('Goods arrive within [-20-]{+10+} days.', 'The answers were very good. Thanks.', '{+Lost profit too.+}');
	scope.wordDocument.addComment('The answers were very good.', 'Too vague.');
	scope.wordDocument.addComment('Thanks', 'Done?', {isResolved: true});
	expect(await call('word_read_comments_and_changes')).toEqual({
		note: expect.stringContaining('To apply a comment'),
		comments: [
			{id: 'c0000001', author: 'Robin Vale', date: '2026-11-02', text: 'Too vague.', about: 'The answers were very good.', paragraph: id(2), resolved: false},
			{id: 'c0000002', author: 'Robin Vale', date: '2026-11-02', text: 'Done?', about: 'Thanks', paragraph: id(2), resolved: true},
		],
		tracked_changes: [
			{
				paragraph: id(1),
				text_now: 'Goods arrive within 10 days.',
				changes: [
					{author: 'Dana Fields', date: '2026-11-02', deleted: '20'},
					{author: 'Dana Fields', date: '2026-11-02', added: '10'},
				],
			},
			{paragraph: id(3), text_now: 'Lost profit too.', changes: [{author: 'Dana Fields', date: '2026-11-02', added: 'Lost profit too.'}]},
		],
	});
});

test('very many changes come in parts', async () => {
	open(...Array.from({length: 130}, (_, index) => `{+Line ${index}+}`));
	scope.wordDocument.addComment('Line 7', 'Why?');
	const first = await call('word_read_comments_and_changes');
	expect(first).toMatchObject({comments: [{text: 'Why?'}], next_offset: 100});
	expect(first.tracked_changes).toHaveLength(99);
	const second = await call('word_read_comments_and_changes', {offset: 100});
	expect(second.comments).toEqual([]);
	expect(second.tracked_changes[0].text_now).toBe('Line 99');
	expect(second.tracked_changes).toHaveLength(31);
	expect(second).not.toHaveProperty('next_offset');
});

test('comments are added, answered and resolved', async () => {
	open('The fee is 5 euros.', '| Pen | 2 |');
	scope.wordDocument.addHeader(['Draft']);
	scope.wordDocument.addComment('5 euros', 'Is this right?');
	expect(await call('word_comment', {id: 'c0000001', text: 'Yes.', resolve: true})).toMatchObject({comment: 'Is this right?', reply: 'Yes.', resolved: true});
	expect(await call('word_comment', {id: id(1), text: 'Per month?', passage: 'The fee'})).toMatchObject({about: 'The fee'});
	expect(await call('word_comment', {id: id(2), text: 'Too cheap.', passage: '2'})).toMatchObject({about: '2'});
	expect(scope.wordDocument.readComments()).toEqual([
		{author: 'Robin Vale', text: 'Is this right?', about: '5 euros', isResolved: true, replies: ['Yes.']},
		{author: 'User', text: 'Per month?', about: 'The fee', isResolved: false, replies: []},
		{author: 'User', text: 'Too cheap.', about: '2', isResolved: false, replies: []},
	]);
	await expect(call('word_comment', {id: id(4), text: 'x'})).rejects.toThrow('allows no comments in a header');
	await expect(call('word_comment', {id: 'c0000009', resolve: true})).rejects.toThrow('no comment');
	await expect(call('word_comment', {id: 'ffffffff', text: 'x'})).rejects.toThrow('no paragraph');
	expect(written()).toEqual(['The fee is 5 euros.', '| Pen | 2 |']);
});

test("another person's open changes stay as they are", async () => {
	open('Pay within [-20-]{+10+} days of receipt.', '{+Lost profit counts too.+}');
	await edit([1, 'receipt', 'delivery'], [2, 'counts', 'matters']);
	expect(written()).toEqual(['Pay within [-20-]{+10+} days of [-receipt-]{+delivery+}.', '{+Lost profit matters too.+}']);
	const {tracked_changes} = await call('word_read_comments_and_changes');
	expect(tracked_changes[0].changes.map(({author}: {author: string}) => author)).toEqual(['Dana Fields', 'Dana Fields', 'User', 'User']);
});
