import {beforeAll, beforeEach, expect, test} from 'bun:test';
import {DOMParser} from 'linkedom';
import {leftoverLines} from './edit';
import {fakeWord} from './fakeWord';
import {runWordTool} from './word';

const scope = globalThis as any;
let isRunning = true;
let supported: string[] = [];

beforeAll(() => {
	fakeWord(scope);
	Object.assign(scope, {DOMParser, Office: {context: {requirements: {isSetSupported: (name: string, version: string) => supported.includes(`${name} ${version}`)}}}});
});

beforeEach(() => {
	isRunning = true;
	supported = [];
	scope.wordDocument.document.changeTrackingMode = 'Off';
});

const id = (number: number) => String(number).padStart(8, '0');
const open = (...texts: string[]) => scope.wordDocument.open(texts);
const edit = async (...edits: [number | string, string, string][]) => {
	const list = edits.map(([paragraph, old_text, new_text]) => ({id: typeof paragraph === 'number' ? id(paragraph) : paragraph, old_text, new_text}));
	return ((await runWordTool('word_edit', {edits: list}, () => isRunning)) as any).edits;
};
const written = () => scope.wordDocument.read();

test('an edit tracks only the changed words and returns the new text', async () => {
	open('First.', 'Payment is due in *30 days* of receipt.', 'Last.');
	expect(await edit([2, 'due in 30 days', 'due in 14 days'])).toEqual([{id: id(2), text: 'Payment is due in 14 days of receipt.'}]);
	expect(written()).toEqual(['First.', 'Payment is due in *[-30-]{+14+} days* of receipt.', 'Last.']);
	expect(scope.wordDocument.document.changeTrackingMode).toBe('Off');
});

test('a paragraph with tracked changes can be edited again', async () => {
	open('Payment is due in [-30-]{+14+} days, 30 at most.');
	expect(await edit([1, '14 days', '10 days'], [1, '30 at most', '20 at most'])).toMatchObject([
		{text: 'Payment is due in 10 days, 30 at most.'},
		{text: 'Payment is due in 10 days, 20 at most.'},
	]);
	expect(written()).toEqual(['Payment is due in [-30-]{+10+} days, [-30-]{+20+} at most.']);
});

test('the right one of several equal words changes', async () => {
	open('The fee is 5 euros and the fine is 5 euros.');
	await edit([1, 'fine is 5 euros', 'fine is 9 euros']);
	expect(written()).toEqual(['The fee is 5 euros and the fine is [-5-]{+9+} euros.']);
});

test('a word with a deleted letter in it changes as a whole', async () => {
	open('Due in 3[-0-]5 days, not 35.');
	expect(await edit([1, '35 days', '40 days'])).toEqual([{id: id(1), text: 'Due in 40 days, not 35.'}]);
	expect(written()).toEqual(['Due in [-305 -]{+40 +}days, not 35.']);
});

test('words are added and taken out', async () => {
	open('The goods arrive very late.', 'goods');
	await edit([1, 'The goods', 'The ordered goods'], [1, ' very late', ''], [2, 'goods', 'The goods']);
	expect(written()).toEqual(['The{+ ordered+} goods arrive[- very late-].', '{+The +}goods']);
});

test('a passage too long for a search is replaced, up to the end of the paragraph', async () => {
	const long = `Start here. ${'The old words of this clause are long. '.repeat(9)}Done.`;
	open(long);
	expect(await edit([1, long, 'A short clause.'])).toEqual([{id: id(1), text: 'A short clause.'}]);
	expect(written()).toEqual([`[-${long}-]{+A short clause.+}`]);
});

test('an edit that does not fit is refused and changes nothing', async () => {
	const texts = ['The fee is 5 euros, the fine is 5 euros.', 'Second.'];
	open(...texts);
	const results = await edit([1, 'The price', 'The cost'], [1, '5 euros', '6 euros'], ['ffffffff', 'Second', 'Third'], [2, 'Second.', 'Second.'], [2, '', 'x']);
	expect(results.map(({error}: {error: string}) => error)).toEqual([
		expect.stringContaining('does not contain this old_text. Copy it exactly from the current text. The paragraph reads: The fee is 5 euros'),
		expect.stringContaining('appears 2 times'),
		expect.stringContaining('no paragraph ffffffff'),
		expect.stringContaining('Nothing to change'),
		expect.stringContaining('old_text'),
	]);
	expect(written()).toEqual(texts);
});

test('a refused edit does not keep the others from being made', async () => {
	open('One.', 'Two.');
	expect(await edit([1, 'Zero', 'x'], [2, 'Two', 'Second'])).toMatchObject([{error: expect.any(String)}, {text: 'Second.'}]);
});

test('an edit that drops the sentence next to the one it changes is refused', async () => {
	const delivery = 'Delivery is in week 14. The work takes two days.';
	open(delivery, 'One is long. Two is very long. Three is short.');
	expect(await edit([1, delivery, 'Delivery is not possible before week 18.'])).toMatchObject([
		{error: expect.stringContaining('delete the sentence: The work takes two days. Nothing was changed')},
	]);
	expect(written()[0]).toBe(delivery);
	expect(await edit([1, ' The work takes two days.', ''], [2, 'One is long. Two is very long. Three is short.', 'All differ.'])).toMatchObject([
		{text: 'Delivery is in week 14.'},
		{text: 'All differ.'},
	]);
});

test('a sentence that stands next to the passage anyway is not written twice', async () => {
	open('We deliver. Delivery is in week 14. The work takes two days.');
	expect(await edit([1, 'Delivery is in week 14.', 'We deliver. Delivery is in week 18. The work takes two days.'])).toMatchObject([
		{text: 'We deliver. Delivery is in week 18. The work takes two days.'},
	]);
	expect(written()).toEqual(['We deliver. Delivery is in week [-14-]{+18+}. The work takes two days.']);
	open('Two days. Two days. Done.');
	expect(await edit([1, 'Two days. Two days.', 'Two days.'])).toMatchObject([{text: 'Two days. Done.'}]);
});

test('asterisks for bold text do not end up in the document', async () => {
	open('It costs 5 euros.');
	expect(await edit([1, '5 euros', '**6 euros**'])).toMatchObject([{text: 'It costs 6 euros.'}]);
});

test('new lines become paragraphs after or before the edited one', async () => {
	open('# Terms', 'We deliver.', 'We bill.');
	expect(await edit([2, 'We deliver.', 'We deliver fast.\n\nWe also collect.\nFor free.'])).toEqual([
		{
			id: id(4),
			text: 'We deliver fast.',
			added: [
				{id: expect.any(String), text: 'We also collect.'},
				{id: expect.any(String), text: 'For free.'},
			],
		},
	]);
	await edit([3, 'We bill.', 'We sign.\nWe bill.'], [1, 'Terms', 'Terms\nIntroduction.']);
	expect(written()).toEqual(['# Terms', '+ {+Introduction.+}', 'We deliver{+ fast+}.', '+ {+We also collect.+}', '+ {+For free.+}', '+ {+We sign.+}', 'We bill.']);
	expect(await edit([3, 'We', 'We\nand they'])).toMatchObject([{error: expect.stringContaining('several lines')}]);
});

test('an edited paragraph is still found when its ID went to the paragraph added behind it', async () => {
	open('# <<Philadelphia, PA>> | <<andree@example.com>> ', '', '# Objective');
	const contact = 'Philadelphia, PA | andree@example.com';
	const [first, second] = await edit([1, contact, `${contact}\nA data scientist.`], [1, 'Philadelphia, PA', 'Boston, MA']);
	expect(first).toEqual({id: id(4), text: contact, added: [{id: id(1), text: 'A data scientist.'}]});
	expect(second).toEqual({id: id(4), text: 'Boston, MA | andree@example.com'});
	expect(written()).toEqual(['# {+Boston, MA+} | <<andree@example.com>> ', '+ {+A data scientist.+}', '', '# Objective']);
});

test('a removed section takes its empty lines along', async () => {
	open('Experience.', '', '# Education', '', 'Jasper University', '', 'Bellows College', '', '# Skills');
	await edit([3, 'Education', ''], [5, 'Jasper University', ''], [7, 'Bellows College', '']);
	expect(written()).toEqual(['Experience.', '', '- # [-Education-]', '- ', '- [-Jasper University-]', '- ', '- [-Bellows College-]', '- ', '# Skills']);

	open('One.', '', 'Two.', '<<Sample>>', 'Three.', '', 'Four.');
	await edit([3, 'Two.', ''], [5, 'Three.', '']);
	expect(written()).toEqual(['One.', '', '- [-Two.-]', '<<Sample>>', '- [-Three.-]', '', 'Four.']);
});

test('empty lines are left over between removed paragraphs, or below them when there is one above', () => {
	const leftover = (text: string) => {
		const lines = [...text].map((kind, index) => ({uniqueId: String(index), isEmpty: kind === '_'}));
		return leftoverLines(lines, new Set(lines.filter((_, index) => text[index] === 'x').map(({uniqueId}) => uniqueId))).join('');
	};
	expect(leftover('a_x_x_b')).toBe('35');
	expect(leftover('ax__xb')).toBe('23');
	expect(leftover('ax_b')).toBe('');
	expect(leftover('a_xb_c')).toBe('');
	expect(leftover('x_b')).toBe('1');
	expect(leftover('a_b_c')).toBe('');
});

test('an emptied paragraph is removed', async () => {
	open('Keep.', 'Remove this.');
	expect(await edit([2, 'Remove this.', ''])).toEqual([{id: id(2), text: ''}]);
	expect(written()).toEqual(['Keep.', '- [-Remove this.-]']);
});

test('empty form fields are filled, and the text around them stays', async () => {
	open('<<Your name>> | <<Your city>>', 'Dear <<Recipient>>,');
	expect(await edit([1, 'Your name | Your city', 'Ada Lovelace | London'], [2, 'Recipient', 'Mr Babbage'])).toEqual([
		{id: id(1), text: 'Ada Lovelace | London'},
		{id: id(2), text: 'Dear Mr Babbage,'},
	]);
	expect(written()).toEqual(['{+Ada Lovelace+} | {+London+}', 'Dear {+Mr Babbage+},']);

	open('<<Your name>> | <<Your city>>');
	expect(await edit([1, 'Your city', 'London'])).toMatchObject([{text: 'Your name | London'}]);
	expect(await edit([1, 'Your name | London', 'London'])).toMatchObject([{error: expect.stringContaining('"Your name"')}]);
	expect(written()).toEqual(['<<Your name>> | {+London+}']);
});

test('tracking stays on when the user had it on', async () => {
	open('One.');
	scope.wordDocument.document.changeTrackingMode = 'TrackMineOnly';
	await edit([1, 'One', 'Two']);
	expect(scope.wordDocument.document.changeTrackingMode).toBe('TrackMineOnly');
});

test('no edit is made after the user stopped the reply', async () => {
	open('One.');
	isRunning = false;
	expect(await edit([1, 'One', 'Two'])).toMatchObject([{error: expect.stringContaining('stopped')}]);
	expect(written()).toEqual(['One.']);
});

test('a single edit without a list around it works, as small models send it', async () => {
	open('One.');
	const single = {id: id(1), old_text: 'One', new_text: 'Two'};
	await runWordTool('word_edit', single, () => true);
	await runWordTool('word_edit', {edits: JSON.stringify([{...single, old_text: 'Two', new_text: 'Three'}])}, () => true);
	expect(written()).toEqual(['[-One-]{+Three+}.']);
	expect(runWordTool('word_edit', {}, () => true)).rejects.toThrow('at least one edit');
});

test('the selection names the paragraphs to edit', async () => {
	scope.wordDocument.open(['Free returns.', 'Free returns.', 'Other.'], 'Other');
	expect(await runWordTool('word_read_selection', {}, () => true)).toEqual({text: 'Other', total_characters: 5, paragraph_ids: [id(3)]});
	open('Nothing selected.');
	expect(await runWordTool('word_read_selection', {}, () => true)).toEqual({
		text: '',
		total_characters: 0,
		note: expect.stringContaining('Nothing is selected'),
	});
});

test('the model reads text boxes where Word cannot list them', async () => {
	const call = (name: string, args = {}) => runWordTool(name, args, () => true) as Promise<any>;
	open('Peyton Davis', 'Sales manager');
	expect(await call('word_search', {query: 'education'})).toEqual({total: 0, matches: []});
	scope.wordDocument.addTextBox(['EDUCATION']);
	const boxes = {text_boxes: 'EDUCATION', note: expect.stringContaining('by hand')};
	expect(await call('word_read_outline')).toMatchObject({paragraphs: 2, ...boxes});
	expect(await call('word_read_document')).toMatchObject(boxes);
	expect(await call('word_search', {query: 'education'})).toMatchObject({total: 0, ...boxes});
	expect(await call('word_search', {query: 'sales'})).not.toHaveProperty('text_boxes');
	expect(await call('word_read_document', {from: id(2)})).not.toHaveProperty('text_boxes');
});

test('text boxes are read and edited like the rest of the document', async () => {
	supported = ['WordApiDesktop 1.2'];
	const call = (name: string, args = {}) => runWordTool(name, args, () => true) as Promise<any>;
	open('# Peyton Davis', 'Sales manager');
	scope.wordDocument.addTextBox(['# Skills', 'Teamwork', '', 'Leadership']);
	scope.wordDocument.addTextBox(['# Education', '', 'Degree', '', 'College']);
	scope.wordDocument.addTextBox(['Call <<Phone>>'], {isGrouped: true});

	const {paragraphs, ...rest} = await call('word_read_document');
	expect(rest).toEqual({});
	expect(paragraphs).toHaveLength(9);
	expect(paragraphs.slice(1, 4)).toEqual([
		{id: id(2), text: 'Sales manager'},
		{id: id(3), text: 'Skills', level: 1, in: 'text box 1'},
		{id: id(4), text: 'Teamwork', in: 'text box 1'},
	]);
	expect(paragraphs.at(-1)).toEqual({id: id(12), text: 'Call Phone', placeholder: true, in: 'text box 3'});
	expect((await call('word_read_document', {section: id(1)})).paragraphs).toHaveLength(2);
	expect((await call('word_search', {query: 'phone'})).matches[0]).not.toHaveProperty('section');

	expect(
		await edit([4, 'Teamwork', 'Teamwork\nSales'], [4, 'Teamwork', 'Team work'], [12, 'Phone', '555'], [7, 'Education', ''], [9, 'Degree', ''], [11, 'College', ''])
	).toMatchObject([{text: 'Teamwork', added: [{id: id(4), text: 'Sales'}]}, {text: 'Team work'}, {text: 'Call 555'}, {text: ''}, {text: ''}, {text: ''}]);
	expect(scope.wordDocument.readTextBoxes()).toEqual([
		['# Skills', '[-Teamwork-]{+Team work+}', '+ {+Sales+}', '', 'Leadership'],
		['- # [-Education-]', '- ', '- [-Degree-]', '- ', '- [-College-]'],
		['Call {+555+}'],
	]);
	expect(written()).toEqual(['# Peyton Davis', 'Sales manager']);
});

test('a heading is removed with its section, unless another edit changes that', async () => {
	const document = ['# Skills', 'Teamwork', '', '# Education', '## School', '<<Degree>>', '', 'College', '', '# Hobbies'];
	const without = ['# Skills', 'Teamwork', '', '- # [-Education-]', '- ## [-School-]', '- ', '- ', '- [-College-]', '- ', '# Hobbies'];
	const note = expect.stringContaining('removed with it');

	open(...document);
	expect(await edit([4, 'Education', ''], [8, 'College', ''])).toEqual([
		{id: id(4), text: '', note},
		{id: id(8), text: ''},
	]);
	expect(written()).toEqual(without);

	open(...document);
	expect(await edit([8, 'College', ''], [4, 'Education', ''])).toEqual([
		{id: id(8), text: ''},
		{id: id(4), text: '', note},
	]);
	expect(written()).toEqual(without);

	open(...document);
	await edit([4, 'Education', ''], [8, 'College', 'University']);
	expect(written()).toEqual([...document.slice(0, 3), '- # [-Education-]', ...document.slice(4, 7), '[-College-]{+University+}', ...document.slice(8)]);

	open('# Contract', 'Between us.', '## Fees', 'Five euros.', '## Term');
	await edit([1, 'Contract', '']);
	expect(written()).toEqual(['- # [-Contract-]', 'Between us.', '## Fees', 'Five euros.', '## Term']);

	open(...document);
	scope.wordDocument.addTextBox(['Contact'], {anchor: 6});
	expect(await edit([4, 'Education', ''])).toMatchObject([{error: expect.stringContaining('Text boxes are attached')}]);
	expect(written()).toEqual(document);
	expect(await edit([4, 'Education', 'Training'])).toEqual([{id: id(4), text: 'Training'}]);
});
